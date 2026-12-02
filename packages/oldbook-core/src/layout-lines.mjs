import { parseVariantNote } from "./philology-rules.mjs";
// Algorithmic page layout for vertical classical Chinese pages.
// Geometry is decided here; the language model only ever sees the resulting
// roles (main text, interlinear note, 版心), never raw coordinates.

export const LAYOUT_VERSION = "layout-lines-v1";

const CJK = /[\p{Script=Han}]/u;

// R9.1: every geometric threshold of the layout layer, in one place. The
// defaults are the values tuned on 疑雨集注 pages 1–42; a book profile may
// override any of them (see resolveLayoutProfile).
export const DEFAULT_LAYOUT_PROFILE = Object.freeze({
  banxin_edge_ratio: 0.05,      // 版心 within this share of the page width from either edge
  noise_confidence: 0.3,        // short lines below this OCR confidence are noise
  stamp_aspect: 0.8,            // a line lower than this × its width is a horizontal stamp
  min_size_ratio: 1.25,         // main/note width ratio needed to trust a page's own size split
  mixed_width_ratio: 2.2,       // wider than this × the median width = a block, not a line
  grid_merge: 0.5,              // × main width: line centers this close share a column
  pitch_spread: 1.5,            // × smallest column gap: gaps counted in the column pitch
  default_pitch: 1.1,           // × main width when a page has a single column
  column_reach: 0.6,            // × pitch: a line this close to a column belongs to it
  default_main_width: 100,      // px, when no main width can be measured
  band_overlap: 0.5,            // vertical overlap that puts two lines side by side
  title_max_chars: 12,          // R12: a title column holds at most this many characters
  title_min_indent: 1,          //      and starts this many character cells below the top of the text block
  title_max_indent: 4.5,        //      but no further down
  last_cell_overlap: 0.75,      // R8.3: a note starting in the last character cell follows the column
  min_term_length: 2,           // shortest candidate glossed word
  half_max_width: 0.92,         // × main width: narrower "large" lines may be a note half
  half_top_tolerance: 0.05,     // × height: note halves start at the same top
  half_height_tolerance: 0.15,  // × height: note halves have the same height
  half_max_gap: 0.5,            // × note width: largest gap between note halves
  half_max_overlap: 0.6         // × narrower width: largest overlap between note halves
});

export function resolveLayoutProfile(profile = {}) {
  const resolved = { ...DEFAULT_LAYOUT_PROFILE };
  for (const [key, value] of Object.entries(profile || {})) {
    if (!(key in DEFAULT_LAYOUT_PROFILE)) throw new Error(`未知的版面配置项：${key}`);
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`版面配置项 ${key} 必须是数字`);
    resolved[key] = value;
  }
  return resolved;
}

function median(values) {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!ordered.length) return 0;
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function regionText(region) {
  return String(region.edited_text ?? region.raw_text ?? region.text ?? "").trim();
}

function geometry(region, index) {
  const [x = 0, y = 0, w = 0, h = 0] = Array.isArray(region.bbox) ? region.bbox.map(Number) : [];
  const confidence = Number(region.confidence);
  return {
    region, index, x, y, w, h, cx: x + w / 2,
    text: regionText(region),
    conf: Number.isFinite(confidence) && confidence > 0 ? round2(confidence) : null
  };
}

function isNoise(item, profile) {
  const han = [...item.text].filter(char => CJK.test(char)).length;
  if (!item.text) return true;
  if (han === 0) return true;
  if (han >= 2 && item.h > 0 && item.h < item.w * profile.stamp_aspect) return true; // horizontal stamp or watermark on a vertical page
  return item.conf !== null && item.conf < profile.noise_confidence && item.text.length <= 2;
}

function isBanxin(item, pageWidth, profile) {
  if (!pageWidth) return false;
  return item.cx < pageWidth * profile.banxin_edge_ratio || item.cx > pageWidth * (1 - profile.banxin_edge_ratio);
}

// One-dimensional two-means split (Otsu on widths). Returns the threshold
// between the narrow and wide groups and the two group means.
export function splitWidths(widths) {
  const ordered = widths.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (ordered.length < 2) return null;
  let best = null;
  for (let cut = 1; cut < ordered.length; cut += 1) {
    const low = ordered.slice(0, cut);
    const high = ordered.slice(cut);
    const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
    const lowMean = mean(low);
    const highMean = mean(high);
    const spread = low.reduce((sum, value) => sum + (value - lowMean) ** 2, 0) +
      high.reduce((sum, value) => sum + (value - highMean) ** 2, 0);
    if (!best || spread < best.spread) {
      best = { spread, threshold: (ordered[cut - 1] + ordered[cut]) / 2, small_mean: lowMean, large_mean: highMean };
    }
  }
  return best;
}


// Splits one page's text lines into large (main) and small (note) by width.
// A page whose widths do not form two clearly separated groups is marked
// uncertain; with a book-level reference its lines are matched to the nearer
// reference width, otherwise their size stays null.
export function classifySizes(items, options = {}) {
  const profile = resolveLayoutProfile(options.profile);
  const sizes = new Map();
  const typical = median(items.map(item => item.w));
  if (options.blockLevel) {
    for (const item of items) sizes.set(item, "mixed");
    return { threshold: null, main_width: typical, note_width: null, uncertain: false, source: "block", sizes };
  }
  const lineItems = [];
  for (const item of items) {
    if (typical && item.w > typical * profile.mixed_width_ratio) sizes.set(item, "mixed");
    else lineItems.push(item);
  }
  const split = splitWidths(lineItems.map(item => item.w));
  if (split && split.large_mean / split.small_mean >= profile.min_size_ratio) {
    for (const item of lineItems) sizes.set(item, item.w >= split.threshold ? "large" : "small");
    return { threshold: round2(split.threshold), main_width: split.large_mean, note_width: split.small_mean,
      uncertain: false, source: "page", sizes };
  }
  const reference = options.reference;
  if (reference?.main_width && reference?.note_width) {
    const threshold = (reference.main_width + reference.note_width) / 2;
    for (const item of lineItems) sizes.set(item, item.w >= threshold ? "large" : "small");
    return { threshold: round2(threshold), main_width: reference.main_width, note_width: reference.note_width,
      uncertain: true, source: "book", sizes };
  }
  for (const item of lineItems) sizes.set(item, null);
  return { threshold: null, main_width: median(lineItems.map(item => item.w)) || typical, note_width: null,
    uncertain: true, source: null, sizes };
}

function buildGrid(items, sizes, mainWidth, profile) {
  const centers = [];
  const anchors = items.filter(item => sizes.get(item) === "large");
  const gridItems = anchors.length ? anchors : items.filter(item => sizes.get(item) !== "small");
  for (const item of [...gridItems].sort((a, b) => b.cx - a.cx)) {
    const near = centers.find(center => Math.abs(center.cx - item.cx) <= mainWidth * profile.grid_merge);
    if (near) { near.sum += item.cx; near.count += 1; near.cx = near.sum / near.count; }
    else centers.push({ cx: item.cx, sum: item.cx, count: 1 });
  }
  let grid = centers.map(center => center.cx).sort((a, b) => b - a);
  const diffs = grid.slice(1).map((cx, index) => grid[index] - cx);
  const smallest = Math.min(...diffs);
  const pitch = diffs.length ? median(diffs.filter(diff => diff < smallest * profile.pitch_spread)) : mainWidth * profile.default_pitch;
  const filled = [];
  for (let index = 0; index < grid.length; index += 1) {
    filled.push(grid[index]);
    if (index + 1 < grid.length) {
      const gap = grid[index] - grid[index + 1];
      const steps = Math.round(gap / pitch);
      for (let step = 1; step < steps; step += 1) filled.push(grid[index] - gap * step / steps);
    }
  }
  grid = filled;
  const reach = pitch * profile.column_reach;
  for (let guard = 0; guard < 40 && items.length; guard += 1) {
    const stray = items.find(item => !grid.some(cx => Math.abs(cx - item.cx) <= reach));
    if (!stray) break;
    if (!grid.length) { grid.push(stray.cx); continue; }
    if (stray.cx > grid[0]) grid.unshift(grid[0] + pitch);
    else if (stray.cx < grid.at(-1)) grid.push(grid.at(-1) - pitch);
    else { grid.push(stray.cx); grid.sort((a, b) => b - a); }
  }
  return { grid, pitch };
}

function nearestColumn(grid, cx) {
  let best = -1;
  for (let index = 0; index < grid.length; index += 1) {
    if (best < 0 || Math.abs(grid[index] - cx) < Math.abs(grid[best] - cx)) best = index;
  }
  return best;
}

function verticalOverlap(a, b) {
  const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return overlap / Math.max(1, Math.min(a.h, b.h));
}

// Orders the items of one column top to bottom; items that sit side by side
// (double-line notes) are read right column first.
export function orderColumn(columnItems, sizeOf = () => null, bandOverlap = DEFAULT_LAYOUT_PROFILE.band_overlap) {
  const sorted = [...columnItems].sort((a, b) => a.y - b.y || b.cx - a.cx);
  const bands = [];
  for (const item of sorted) {
    const band = bands.find(candidate => candidate.items.some(other =>
      sizeOf(other) === sizeOf(item) && verticalOverlap(other, item) >= bandOverlap));
    if (band) band.items.push(item);
    else bands.push({ y: item.y, items: [item] });
  }
  return bands.sort((a, b) => a.y - b.y).map(band => band.items.sort((a, b) => b.cx - a.cx));
}

// Characters of the anchor line that stand above the note, estimated from the
// anchor's height per character. Notes that start in a later column follow
// the whole anchor line.
function anchorOffset(anchor, noteItem, noteLine, anchorLine, profile) {
  const length = [...anchor.text].length;
  if (!length) return 0;
  if (noteLine.col !== anchorLine.col) return length;
  const perChar = anchor.h / length;
  // R8.3: the OCR box reaches a little below the last character; a note that
  // starts inside the last character cell follows the whole column.
  if (noteItem.y >= anchor.y + anchor.h - perChar * profile.last_cell_overlap) return length;
  const raw = Math.round((noteItem.y - anchor.y) / Math.max(1, perChar));
  return Math.max(0, Math.min(length, raw));
}

function groupNotes(sequence, pageNumber, profile) {
  const notes = [];
  let anchor = null;
  let open = null;
  for (const { line, item } of sequence) {
    if (line.zone === "InterlinearNoteZone") {
      if (open) {
        if (line.col !== open.cols.at(-1)) open.cols.push(line.col);
        open.line_ids.push(line.line_id);
        open.parts.push(line.text);
        continue;
      }
      open = {
        note_id: `p${pad(pageNumber)}:n${String(notes.length + 1).padStart(2, "0")}`,
        line_ids: [line.line_id], parts: [line.text], cols: [line.col],
        anchor_line_id: anchor ? anchor.line.line_id : null,
        anchor_offset: anchor ? anchorOffset(anchor.item, item, line, anchor.line, profile) : null,
        continues_from_previous_page: !anchor
      };
      notes.push(open);
      continue;
    }
    if (line.zone === "MainZone" || line.zone === "UnclassifiedZone") {
      anchor = { line, item };
      open = null;
    }
  }
  return attachCandidateTerms(profile,
    notes.map(({ parts, cols, ...note }) => ({ ...note, text: parts.join(""), cross_column: cols.length > 1 })),
    sequence);
}


// Proposes the word each note glosses: a stretch of at least two characters
// the note shares with nearby main text (between the previous and the next
// note, before or after it). When a note names several words, the one it
// names first wins. The model confirms or corrects this hint.
function attachCandidateTerms(profile, notes, sequence) {
  const stream = [];
  const lineStart = new Map();
  for (const { line } of sequence) {
    if (line.zone !== "MainZone" && line.zone !== "UnclassifiedZone") continue;
    lineStart.set(line.line_id, stream.length);
    Array.from(line.text).forEach((char, offset) => stream.push({ char, line_id: line.line_id, offset }));
  }
  const pointOf = note => (note.anchor_line_id && lineStart.has(note.anchor_line_id)
    ? lineStart.get(note.anchor_line_id) + (note.anchor_offset || 0) : 0);
  const points = notes.map(pointOf);
  return notes.map((note, index) => {
    const from = index > 0 ? points[index - 1] : 0;
    const to = index + 1 < notes.length ? points[index + 1] : stream.length;
    const window = stream.slice(from, to);
    const variant = parseVariantNote(note.text).variants[0];
    if (variant) {
      // 一作 notes collate one reading: anchor on the lemma itself, even a
      // single character; an implicit lemma ends where the note is printed.
      if (!variant.explicit) {
        return { ...note, candidate_term: note.anchor_line_id
          ? { line_id: note.anchor_line_id, term: null, offset: note.anchor_offset, basis: "variant" } : null };
      }
      const lemma = Array.from(variant.lemma);
      let best = null;
      for (let at = 0; at + lemma.length <= window.length; at += 1) {
        if (!lemma.every((char, k) => window[at + k].char === char && window[at + k].line_id === window[at].line_id)) continue;
        const distance = Math.abs(from + at - points[index]);
        if (!best || distance < best.distance) best = { at, distance };
      }
      if (best) {
        const last = window[best.at + lemma.length - 1];
        return { ...note, candidate_term: { line_id: last.line_id, term: variant.lemma, offset: last.offset + 1, basis: "variant" } };
      }
    }
    const text = Array.from(note.text);
    for (let start = 0; start + profile.min_term_length <= text.length; start += 1) {
      let best = null;
      for (let at = 0; at < window.length; at += 1) {
        let length = 0;
        while (start + length < text.length && at + length < window.length &&
          window[at + length].char === text[start + length] && window[at + length].line_id === window[at].line_id) length += 1;
        if (length < profile.min_term_length) continue;
        const distance = Math.abs(from + at - points[index]);
        if (!best || length > best.length || (length === best.length && distance < best.distance)) best = { at, length, distance };
      }
      if (best) {
        const last = window[best.at + best.length - 1];
        return { ...note, candidate_term: { line_id: last.line_id, term: text.slice(start, start + best.length).join(""), offset: last.offset + 1 } };
      }
    }
    return { ...note, candidate_term: null };
  });
}

function pad(number) {
  return String(number).padStart(3, "0");
}

// The two halves of a double-line note are printed side by side with the same
// top and height. When one half came out a little wider and landed on the
// main side of the width split, a narrower-than-main block flush against a
// small block of the same top and height is that note's other half.
function pairNoteHalves(items, sizing, profile) {
  if (!sizing.main_width || !sizing.note_width) return;
  const small = items.filter(item => sizing.sizes.get(item) === "small");
  for (const item of items) {
    if (sizing.sizes.get(item) !== "large" || item.w >= sizing.main_width * profile.half_max_width) continue;
    const partner = small.find(other => {
      const tall = Math.max(item.h, other.h);
      const gap = Math.max(other.x - (item.x + item.w), item.x - (other.x + other.w));
      return Math.abs(other.y - item.y) <= tall * profile.half_top_tolerance &&
        Math.abs(other.h - item.h) <= tall * profile.half_height_tolerance &&
        gap <= sizing.note_width * profile.half_max_gap && gap >= -Math.min(item.w, other.w) * profile.half_max_overlap;
    });
    if (partner) sizing.sizes.set(item, "small");
  }
}

export function buildPageLayout(page, options = {}) {
  const profile = resolveLayoutProfile(options.profile);
  const pageNumber = Number(page?.page_number) || 0;
  const pageWidth = Number(page?.width) || 0;
  const items = (Array.isArray(page?.regions) ? page.regions : []).map(geometry);
  const zones = new Map();
  for (const item of items) {
    if (isNoise(item, profile)) zones.set(item, "NoiseZone");
    else if (isBanxin(item, pageWidth, profile)) zones.set(item, "BanxinZone");
  }
  const textItems = items.filter(item => !zones.has(item));
  const sizing = classifySizes(textItems, options);
  pairNoteHalves(textItems, sizing, profile);
  const { grid, pitch } = buildGrid(textItems, sizing.sizes, sizing.main_width || profile.default_main_width, profile);
  const columnIndex = new Map(textItems.map(item => [item, nearestColumn(grid, item.cx)]));
  const occupied = [...new Set(columnIndex.values())].filter(index => index >= 0).sort((a, b) => a - b);
  const colNumber = new Map(occupied.map((gridIndex, rank) => [gridIndex, rank + 1]));
  for (const item of textItems) {
    const size = sizing.sizes.get(item);
    zones.set(item, size === "small" ? "InterlinearNoteZone" : size === null ? "UnclassifiedZone" : "MainZone");
  }

  const lineFor = new Map();
  const lines = items.map(item => {
    const line = {
      line_id: `p${pad(pageNumber)}:${item.region.id ?? `r${item.index}`}`,
      source_region_id: item.region.id ?? null,
      bbox: [item.x, item.y, item.w, item.h],
      col: columnIndex.has(item) ? colNumber.get(columnIndex.get(item)) ?? null : null,
      size: sizing.sizes.get(item) ?? null,
      zone: zones.get(item),
      text: item.text,
      conf: item.conf
    };
    lineFor.set(item, line);
    return line;
  });

  markTitleLines(lines, profile);

  const readingOrder = [];
  for (const gridIndex of occupied) {
    const columnItems = textItems.filter(item => columnIndex.get(item) === gridIndex);
    for (const band of orderColumn(columnItems, item => sizing.sizes.get(item), profile.band_overlap)) {
      for (const item of band) readingOrder.push(lineFor.get(item).line_id);
    }
  }

  const itemFor = new Map([...lineFor].map(([item, line]) => [line.line_id, item]));
  const notes = groupNotes(readingOrder.map(id => ({ line: lines.find(line => line.line_id === id), item: itemFor.get(id) })), pageNumber, profile);

  return {
    layout_version: LAYOUT_VERSION,
    page_number: pageNumber,
    width: pageWidth,
    height: Number(page?.height) || 0,
    size_threshold: sizing.threshold,
    size_uncertain: sizing.uncertain,
    size_source: sizing.source,
    note_width: sizing.note_width ? round2(sizing.note_width) : null,
    main_width: round2(sizing.main_width || 0),
    column_pitch: round2(pitch || 0),
    lines,
    reading_order: readingOrder,
    notes
  };
}

// R12: title columns (poem and series titles, year headings, signatures) are
// short main columns set a little down from the top of the text block, with
// nothing above them in their column.
function markTitleLines(lines, profile) {
  const main = lines.filter(line => line.zone === "MainZone" && line.text);
  const hanLength = line => [...line.text].filter(char => /\p{Script=Han}/u.test(char)).length;
  const pitches = main.filter(line => hanLength(line) >= 3).map(line => line.bbox[3] / hanLength(line)).sort((a, b) => a - b);
  if (!pitches.length) return;
  const pitch = pitches[Math.floor(pitches.length / 2)];
  const top = Math.min(...main.map(line => line.bbox[1]));
  const occupied = lines.filter(line => line.text && (line.zone === "MainZone" || line.zone === "InterlinearNoteZone" || line.zone === "UnclassifiedZone"));
  for (const line of main) {
    const length = hanLength(line);
    const indent = (line.bbox[1] - top) / pitch;
    if (length < 2 || length > profile.title_max_chars || indent < profile.title_min_indent || indent > profile.title_max_indent) continue;
    const [x, y, w] = line.bbox;
    const above = occupied.some(other => other !== line && other.bbox[1] + other.bbox[3] <= y + pitch * 0.25 &&
      other.bbox[0] < x + w * 0.8 && other.bbox[0] + other.bbox[2] > x + w * 0.2);
    if (!above) line.role = "title";
  }
}

// Lays out a run of pages; pages whose own widths are ambiguous borrow the
// median main and note widths of the confidently split pages.
export function buildBookLayout(pages, options = {}) {
  const first = pages.map(page => buildPageLayout(page, options));
  const confident = first.filter(layout => layout.size_source === "page");
  const reference = confident.length ? {
    main_width: median(confident.map(layout => layout.main_width)),
    note_width: median(confident.map(layout => layout.note_width))
  } : null;
  return first.map((layout, index) => layout.size_uncertain && reference
    ? buildPageLayout(pages[index], { ...options, reference })
    : layout);
}
