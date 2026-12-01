// Main-text completeness: every main-text column the layout layer found on a
// target page must appear somewhere in the generated output. A column whose
// characters cannot be aligned into the output is reported as missing.

import { alignLocal, hanOnly } from "./edit-gate.mjs";

export const MIN_COLUMN_CHARS = 3;
export const MIN_COVERAGE = 0.6;
// Library stamps and seals come out of OCR with low confidence; runs of 口 are
// placeholders for unreadable characters. Neither is expected in the output.
export const MIN_CONFIDENCE = 0.6;
const isNoiseColumn = line => (Number.isFinite(line.conf) && line.conf < MIN_CONFIDENCE) || /口{3,}/u.test(line.text || "");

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
