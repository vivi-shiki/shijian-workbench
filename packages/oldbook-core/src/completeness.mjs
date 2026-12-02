// Main-text completeness: every main-text column the layout layer found on a
// target page must appear somewhere in the generated output. A column whose
// characters cannot be aligned into the output is reported as missing.

import { alignLocal, hanOnly } from "./edit-gate.mjs";
import { GARBLED_CONFIDENCE, SIMPLIFIED_ONLY } from "./ocr-repair.mjs";

export const MIN_COLUMN_CHARS = 3;
export const MIN_COVERAGE = 0.6;
// Library stamps and seals come out of OCR with low confidence; runs of 口 are
// placeholders for unreadable characters. Neither is expected in the output.
export const MIN_CONFIDENCE = 0.6;
// A column repaired from the second OCR (text_source "reference") is checked by
// its repaired text; an unreadable one is reported separately.
const isNoiseColumn = line => line.unreadable ||
  (line.text_source !== "reference" && Number.isFinite(line.conf) && line.conf < MIN_CONFIDENCE) ||
  /口{3,}/u.test(line.text || "");

// Main-zone lines of a layout page, in reading order.
export function layoutMainLines(layout) {
  if (!layout) return [];
  const byId = new Map(layout.lines.map(line => [line.line_id, line]));
  return layout.reading_order.map(id => byId.get(id))
    .filter(line => line && (line.zone === "MainZone" || line.zone === "UnclassifiedZone"));
}

export function entryMainText(entry) {
  return [entry?.title, entry?.subtitle, entry?.series?.title, ...(entry?.lines || []), entry?.prose]
    .map(hanOnly).join("");
}

// mainLinesByPage: Map(page -> [{ line_id, text }]). outputText: Han text of
// every entry that may hold those pages' text. Returns one diagnostic per page
// with its missing columns.
export function findMissingMainText({ pages, mainLinesByPage, outputText }) {
  const diagnostics = [];
  const output = hanOnly(outputText);
  for (const page of pages) {
    const missing = [];
    for (const line of mainLinesByPage.get(page) || []) {
      const text = hanOnly(line.text);
      if (text.length < MIN_COLUMN_CHARS || isNoiseColumn(line)) continue;
      if (output.includes(text)) continue;
      const { aligned } = output.length ? alignLocal(text, output) : { aligned: 0 };
      if (aligned / text.length < MIN_COVERAGE) missing.push({ line_id: line.line_id, text: line.text });
    }
    if (missing.length) {
      diagnostics.push({ code: "main_text_missing", source_pages: [page], missing,
        message: `第 ${page} 页有 ${missing.length} 列大字正文没有出现在结果中：${missing.map(item => item.text).join(" / ")}` });
    }
  }
  return diagnostics;
}

// R10.3: a target page whose layout has main text but which no generated
// entry names in source_pages lost all its text. This is an error, not a hint.
export function findEmptyTargetPages({ pages, entries, mainLinesByPage }) {
  const covered = new Set((entries || []).flatMap(entry => entry?.source_pages || []).map(Number));
  return pages.filter(page => !covered.has(page) &&
    (mainLinesByPage.get(page) || []).some(line => hanOnly(line.text).length >= MIN_COLUMN_CHARS && !isNoiseColumn(line)))
    .map(page => ({ code: "target_page_empty", severity: "error", source_pages: [page],
      message: `第 ${page} 页有大字正文，但生成结果中没有任何条目来自这一页` }));
}

// Main-text columns neither OCR could read (see ocr-repair.mjs). They cannot be
// checked against the output, so each page with one is reported for review.
export function findUnreadableColumns({ pages, mainLinesByPage }) {
  const diagnostics = [];
  for (const page of pages) {
    const lines = (mainLinesByPage.get(page) || []).filter(line => line.unreadable);
    if (lines.length) {
      diagnostics.push({ code: "ocr_unreadable_column", source_pages: [page],
        columns: lines.map(line => ({ line_id: line.line_id, bbox: line.bbox, ocr_text: line.text })),
        message: `第 ${page} 页有 ${lines.length} 列大字两套 OCR 都无法辨认，请对照原图补录` });
    }
  }
  return diagnostics;
}

// Note completeness (R7.3): small-character notes the layout layer found must
// appear in the generated notes. Short pieces (a half column carried over from
// the previous page, a three-character attribution) are not checked.
export const MIN_NOTE_CHARS = 6;

// A note with a line OCR could not read well (a seal under the small
// characters comes out as low-confidence simplified-looking text) is not
// checked: its text is not evidence of what the book prints.
export function layoutNoteTexts(layout) {
  const byId = new Map((layout?.lines || []).map(line => [line.line_id, line]));
  const garbled = note => (note.line_ids || []).map(id => byId.get(id)).some(line => line &&
    ((Number.isFinite(line.conf) && line.conf < GARBLED_CONFIDENCE) || SIMPLIFIED_ONLY.test(line.text || "")));
  return (layout?.notes || []).filter(note => hanOnly(note.text) && !garbled(note))
    .map(note => ({ note_id: note.note_id, text: note.text }));
}

// notesByPage: Map(page -> [{ note_id, text }]). outputText: text of every
// generated note that may hold those pages' notes.
export function findMissingNoteText({ pages, notesByPage, outputText }) {
  const diagnostics = [];
  const output = hanOnly(outputText);
  for (const page of pages) {
    const missing = [];
    for (const note of notesByPage.get(page) || []) {
      const text = hanOnly(note.text);
      if (text.length < MIN_NOTE_CHARS || /口{3,}/u.test(text) || output.includes(text)) continue;
      const { aligned } = output.length ? alignLocal(text, output) : { aligned: 0 };
      if (aligned / text.length < MIN_COVERAGE) missing.push({ note_id: note.note_id, text: note.text });
    }
    if (missing.length) {
      diagnostics.push({ code: "note_text_missing", source_pages: [page], missing,
        message: `第 ${page} 页有 ${missing.length} 段小字注没有出现在结果的 notes 中：${missing.map(item => item.text).join(" / ")}` });
    }
  }
  return diagnostics;
}

// R7.5: after a chunk is merged, the page it shares with the previous chunk is
// checked again; main text lost in the hand-over is reported for a retry.
export function findBoundaryGaps({ page, mainLinesByPage, outputText }) {
  return findMissingMainText({ pages: [page], mainLinesByPage, outputText }).map(item => ({ ...item,
    code: "chunk_boundary_text_missing",
    message: `第 ${page} 页（与上一块交接的页）有 ${item.missing.length} 列大字正文在合并后缺失：${item.missing.map(entry => entry.text).join(" / ")}` }));
}
