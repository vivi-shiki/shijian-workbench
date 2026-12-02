// Repairs line-level OCR where it is known to fail: a faint library seal under
// a main-text column makes PP-OCR return confident-looking garbage (low
// confidence, simplified characters the traditional print never uses). The
// second OCR (a block-level reader such as PaddleOCR-VL) usually reads those
// columns correctly, so its text between the neighbouring, well-aligned lines
// replaces the garbage. Text only the second OCR read is kept as "unplaced".

import { bestSubstringMatch } from "./ocr-alignment.mjs";

export const GARBLED_CONFIDENCE = 0.6;
// Simplified-only forms that cannot occur in a traditional-character print.
export const SIMPLIFIED_ONLY = /[务钢贸员门东车们说时国见长为发对这样还进过动问让认应开关给从实现边点该经级杂热亲质际协谁书买卖读写话语计认识议论设许试诗词请谢贝负财货贵贺资赏赐赠轮转软连运迟远违选递遗边达过还迁铁银铜锁镜长门闭问间闲闻阅阔队阳阴阵际陆陈随隐难须顺顾领频题颜风飞饭饮馆马驰驱驻验骑鱼鸟鸡鸣麦齐龙]/u;
const MAIN_ZONES = new Set(["MainZone", "UnclassifiedZone"]);
const TEXT_ZONES = new Set(["MainZone", "UnclassifiedZone", "InterlinearNoteZone"]);
const ALIGN_WINDOW = 400;
const MAX_UNPLACED = 12;

const han = value => [...String(value ?? "")].filter(char => /\p{Script=Han}/u.test(char)).join("");

export function isGarbledLine(line) {
  if (!line || !MAIN_ZONES.has(line.zone) || !line.text) return false;
  return (Number.isFinite(line.conf) && line.conf < GARBLED_CONFIDENCE) || SIMPLIFIED_ONLY.test(line.text);
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Characters a column of this height holds, from the page's reliable main lines.
function characterPitch(lines) {
  return median(lines.filter(line => MAIN_ZONES.has(line.zone) && !isGarbledLine(line) && han(line.text).length >= 3)
    .map(line => line.bbox[3] / han(line.text).length));
}

function clampOffset(offset, oldLength, newLength) {
  if (!Number.isFinite(offset)) return offset;
  if (offset >= oldLength) return newLength;
  return Math.max(0, Math.min(newLength, Math.round(offset * newLength / Math.max(1, oldLength))));
}

// R8.2: the block-level OCR reads a big seal as two or so characters per
// column spread over a tall block (p3 「罡罡/三雨/羅羅/山王」). Such a reading
// is not text of the book and is never used to repair a column.
export function isSealReading(region, page) {
  const columns = String(region?.edited_text ?? region?.raw_text ?? "").split(/[\n/]/u).map(han).filter(Boolean);
  const height = region?.bbox?.[3];
  if (columns.length < 2 || !height || !page?.height) return false;
  const longest = Math.max(...columns.map(column => column.length));
  return longest <= 2 && height / longest > page.height / 6;
}

export function repairPageLayout(layout, referencePage) {
  const lines = layout.lines.map(line => ({ ...line }));
  const byId = new Map(lines.map(line => [line.line_id, line]));
  const stream = han((referencePage?.regions || []).filter(region => !isSealReading(region, referencePage))
    .map(region => region.edited_text ?? region.raw_text ?? "").join(""));
  const repairs = [];
  const unplaced = [];
  const order = layout.reading_order.map(id => byId.get(id)).filter(line => line && TEXT_ZONES.has(line.zone) && line.text);
  if (!stream || !order.some(isGarbledLine)) {
    return { layout: { ...layout, lines, unplaced }, repairs };
  }

  // Monotone alignment of the reliable lines onto the second OCR's stream.
  const span = new Map();
  let cursor = 0;
  for (const line of order) {
    const text = han(line.text);
    if (isGarbledLine(line) || text.length < 2) continue;
    const window = stream.slice(cursor, cursor + ALIGN_WINDOW);
    const match = bestSubstringMatch(text, window);
    if (match.distance <= Math.max(1, Math.floor(text.length * 0.4))) {
      span.set(line.line_id, [cursor + match.start, cursor + match.end]);
      cursor += match.end;
    }
  }

  const pitch = characterPitch(lines) || 1;
  for (let index = 0; index < order.length; index += 1) {
    if (!isGarbledLine(order[index])) continue;
    let end = index;
    while (end + 1 < order.length && isGarbledLine(order[end + 1])) end += 1;
    const run = order.slice(index, end + 1);
    const previous = order.slice(0, index).reverse().find(line => span.has(line.line_id));
    const next = order.slice(end + 1).find(line => span.has(line.line_id));
    const from = previous ? span.get(previous.line_id)[1] : 0;
    const to = next ? span.get(next.line_id)[0] : stream.length;
    let gap = stream.slice(from, Math.max(from, to));
    const expected = run.map(line => Math.max(1, Math.round(line.bbox[3] / pitch)));
    const total = expected.reduce((sum, value) => sum + value, 0);
    if (gap.length > total * 1.5) {
      // Other lines that did not align (often a note) also read into the gap.
      // Take the head or tail window that those lines claim least.
      const claimed = order.filter(line => !span.has(line.line_id) && !isGarbledLine(line) && han(line.text).length >= 2);
      const claim = window => claimed.reduce((sum, line) => {
        const match = bestSubstringMatch(han(line.text), window);
        return sum + Math.max(0, han(line.text).length - match.distance * 2);
      }, 0);
      const head = gap.slice(0, total);
      const tail = gap.slice(-total);
      // On a tie, a note just before the run usually lost its other half, whose
      // text then opens the gap: the run's own text is the tail.
      const afterNote = order[index - 1]?.zone === "InterlinearNoteZone";
      const tailClaim = claim(tail);
      const headClaim = claim(head);
      gap = tailClaim < headClaim || (tailClaim === headClaim && afterNote) ? tail : head;
    }
    if (gap.length < total * 0.6) {
      for (const line of run) {
        line.unreadable = true;
        repairs.push({ line_id: line.line_id, status: "unreadable", ocr_text: line.text, text: null });
      }
    } else {
      let taken = 0;
      run.forEach((line, position) => {
        const share = position === run.length - 1 ? gap.length - taken : Math.round(gap.length * expected[position] / total);
        const text = gap.slice(taken, taken + share);
        taken += share;
        line.ocr_text = line.text;
        line.text = text;
        line.text_source = "reference";
        repairs.push({ line_id: line.line_id, status: "replaced", ocr_text: line.ocr_text, text });
      });
    }
    index = end;
  }

  // Second-OCR text between two placed lines that no line-level OCR line covers.
  const placed = order.filter(line => span.has(line.line_id));
  for (let index = 0; index + 1 < placed.length; index += 1) {
    const left = placed[index];
    const right = placed[index + 1];
    const between = order.slice(order.indexOf(left) + 1, order.indexOf(right));
    if (between.length) continue;
    const text = stream.slice(span.get(left.line_id)[1], span.get(right.line_id)[0]);
    // A long stretch means the two readers ordered the page differently, not
    // that a short phrase was missed; only short gaps are kept.
    if (text.length >= 2 && text.length <= MAX_UNPLACED) unplaced.push({ after_line_id: left.line_id, text });
  }

  const repairedText = new Map(repairs.filter(item => item.status === "replaced")
    .map(item => [item.line_id, { from: han(item.ocr_text).length, to: han(item.text).length }]));
  const notes = layout.notes.map(note => {
    const change = note.anchor_line_id && repairedText.get(note.anchor_line_id);
    return change ? { ...note, anchor_offset: clampOffset(note.anchor_offset, change.from, change.to) } : note;
  });
  return { layout: { ...layout, lines, notes, unplaced }, repairs };
}

// referencePages: Map(page_number -> page of the second OCR result).
export function repairBookLayouts(layouts, referencePages) {
  return layouts.map(layout => repairPageLayout(layout, referencePages?.get(layout.page_number)).layout);
}
