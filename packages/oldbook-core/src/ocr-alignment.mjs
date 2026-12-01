// Character-level alignment of two OCR results on the same page.
// Line-level OCR (PP-OCRv6) gives the layout lines; block-level OCR
// (PaddleOCR-VL) is cut to each line by position and edit distance.
// Agreeing characters are taken as they are; only disagreements go on to
// adjudication.

const chars = value => Array.from(String(value ?? ""));

// Global Levenshtein alignment with a backtrace. op is relative to `a`:
// "ins" means `b` has an extra character, "del" means `b` misses one.
export function alignChars(a, b) {
  const left = chars(a);
  const right = chars(b);
  const rows = left.length + 1;
  const cols = right.length + 1;
  const cost = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      cost[i][j] = Math.min(
        cost[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
        cost[i - 1][j] + 1,
        cost[i][j - 1] + 1
      );
    }
  }
  const ops = [];
  let i = left.length;
  let j = right.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1)) {
      ops.push({ op: left[i - 1] === right[j - 1] ? "match" : "sub", a: left[i - 1], b: right[j - 1] });
      i -= 1; j -= 1;
    } else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) {
      ops.push({ op: "del", a: left[i - 1], b: null });
      i -= 1;
    } else {
      ops.push({ op: "ins", a: null, b: right[j - 1] });
      j -= 1;
    }
  }
  return ops.reverse();
}

// Semi-global alignment: the whole needle against the best substring of the
// haystack. Returns character offsets [start, end) in the haystack.
export function bestSubstringMatch(needle, haystack) {
  const left = chars(needle);
  const right = chars(haystack);
  const rows = left.length + 1;
  const cols = right.length + 1;
  const cost = Array.from({ length: rows }, (_, i) => new Array(cols).fill(i));
  const start = Array.from({ length: rows }, () => Array.from({ length: cols }, (_, j) => j));
  for (let i = 1; i < rows; i += 1) {
    start[i][0] = 0;
    for (let j = 1; j < cols; j += 1) {
      const diagonal = cost[i - 1][j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1);
      const up = cost[i - 1][j] + 1;
      const leftCost = cost[i][j - 1] + 1;
      if (diagonal <= up && diagonal <= leftCost) { cost[i][j] = diagonal; start[i][j] = start[i - 1][j - 1]; }
      else if (up <= leftCost) { cost[i][j] = up; start[i][j] = start[i - 1][j]; }
      else { cost[i][j] = leftCost; start[i][j] = start[i][j - 1]; }
    }
  }
  // Among equally good ends prefer the span whose length is closest to the
  // needle, so a substituted last character is not dropped as a deletion.
  let end = 0;
  const lengthGap = j => Math.abs((j - start[rows - 1][j]) - left.length);
  for (let j = 1; j < cols; j += 1) {
    const better = cost[rows - 1][j] < cost[rows - 1][end] ||
      (cost[rows - 1][j] === cost[rows - 1][end] && lengthGap(j) < lengthGap(end));
    if (better) end = j;
  }
  return { start: start[rows - 1][end], end, distance: cost[rows - 1][end] };
}

function overlapShare(lineBox, refBox) {
  const [lx, ly, lw, lh] = lineBox;
  const [rx, ry, rw, rh] = refBox;
  const xOverlap = Math.min(lx + lw, rx + rw) - Math.max(lx, rx);
  const yOverlap = Math.min(ly + lh, ry + rh) - Math.max(ly, ry);
  if (xOverlap <= 0 || yOverlap <= 0) return 0;
  return (xOverlap / Math.max(1, lw)) * (yOverlap / Math.max(1, lh));
}

const CONTEXT = 4;
const TEXT_ZONES = new Set(["MainZone", "InterlinearNoteZone", "UnclassifiedZone"]);

export function alignPageOcr(layout, referencePage, options = {}) {
  const references = (referencePage?.regions || []).map(region => ({
    id: region.id ?? null,
    bbox: Array.isArray(region.bbox) ? region.bbox.map(Number) : [0, 0, 0, 0],
    text: String(options.referenceText ? options.referenceText(region) : region.edited_text ?? region.raw_text ?? "")
  }));
  const lines = [];
  const disagreements = [];
  const summary = { chars: 0, agree: 0, disagree: 0, pp_only_chars: 0 };
  for (const line of layout.lines.filter(item => TEXT_ZONES.has(item.zone) && item.text)) {
    const ppChars = chars(line.text);
    let best = null;
    for (const reference of references) {
      const share = overlapShare(line.bbox, reference.bbox);
      if (share >= 0.5 && (!best || share > best.share)) best = { reference, share };
    }
    const base = { line_id: line.line_id, source_region_id: line.source_region_id, zone: line.zone, conf: line.conf };
    if (!best || !best.reference.text) {
      const lineChars = ppChars.map(pp => ({ pp, vl: null, agree: false, conf: line.conf }));
      summary.chars += lineChars.length;
      summary.pp_only_chars += lineChars.length;
      lines.push({ ...base, status: "pp_only", reference_region_id: null, chars: lineChars });
      continue;
    }
    const match = bestSubstringMatch(line.text, best.reference.text);
    const span = chars(best.reference.text).slice(match.start, match.end).join("");
    const lineChars = alignChars(line.text, span).map(op => ({
      pp: op.a, vl: op.b, agree: op.op === "match", conf: line.conf,
      ...(op.op === "match" ? {} : { variants: [op.a, op.b].filter(value => value !== null) })
    }));
    lineChars.forEach((char, index) => {
      summary.chars += 1;
      if (char.agree) { summary.agree += 1; return; }
      summary.disagree += 1;
      const ppIndex = lineChars.slice(0, index).filter(item => item.pp !== null).length;
      disagreements.push({
        line_id: line.line_id, zone: line.zone, index, pp: char.pp, vl: char.vl, conf: line.conf,
        context: ppChars.slice(Math.max(0, ppIndex - CONTEXT), ppIndex + CONTEXT + 1).join("")
      });
    });
    lines.push({ ...base, status: "aligned", reference_region_id: best.reference.id,
      reference_span: [match.start, match.end], distance: match.distance, chars: lineChars });
  }
  return { page_number: layout.page_number, lines, disagreements, summary };
}
