import assert from "node:assert/strict";
import test from "node:test";
import { findBoundaryGaps } from "../src/completeness.mjs";
import { buildClassicRetryPrompt, retryableDiagnostics, stitchPageNotes } from "../src/ebook-store.mjs";

// R7.4 (Vivi, 2026-12-02 09:03): a note the page break cuts in two reaches the
// model as one note; the half on the next page is no longer a separate note.
const bundle = (page, regions, contextOnly = false) => ({ page_number: page, context_only: contextOnly,
  results: [{ result_id: "pp-ocrv6", regions }] });

test("cross-page notes: the half on the next page is joined to the note it continues", () => {
  const bundles = [
    bundle(35, [
      { evidence_id: "p35:a", role: "main", text: "粉跡著書新指暈" },
      { evidence_id: "p35:n", role: "note", text: "妝樓記張尚書妓女多涉獵人有借其書者", after: "p35:a", offset: 7 }
    ]),
    bundle(36, [
      { evidence_id: "p36:c", role: "note", text: "往粉脂痕印於青編", after: null, offset: null, continues_from_previous_page: true },
      { evidence_id: "p36:b", role: "main", text: "翠痕沾袖舊眉圖" }
    ])
  ];
  stitchPageNotes(bundles);
  const [, note] = bundles[0].results[0].regions;
  assert.equal(note.text, "妝樓記張尚書妓女多涉獵人有借其書者往粉脂痕印於青編");
  assert.deepEqual(note.continued_on, ["p36:c"]);
  const half = bundles[1].results[0].regions[0];
  assert.equal(half.role, "note_continued");
  assert.equal(half.text, "");
  assert.equal(half.continues, "p35:n");
});

test("cross-page notes: when the previous page ends with main text, the note follows its last character", () => {
  const bundles = [
    bundle(24, [{ evidence_id: "p24:a", role: "main", text: "滿院簾櫳颺曉風" }]),
    bundle(25, [{ evidence_id: "p25:c", role: "note", text: "韓偓詩王昌只在此墻東", after: null, offset: null, continues_from_previous_page: true }])
  ];
  stitchPageNotes(bundles);
  const note = bundles[1].results[0].regions[0];
  assert.equal(note.role, "note");
  assert.equal(note.after, "p24:a");
  assert.equal(note.offset, 7);
  assert.equal(note.continues_from_previous_page, undefined);
});

test("cross-page notes: without the previous page in the chunk the half is left as it is", () => {
  const bundles = [bundle(25, [{ evidence_id: "p25:c", role: "note", text: "韓偓詩", after: null, offset: null, continues_from_previous_page: true }])];
  stitchPageNotes(bundles);
  assert.equal(bundles[0].results[0].regions[0].role, "note");
  assert.equal(bundles[0].results[0].regions[0].continues_from_previous_page, true);
});

// R7.5: after a chunk is merged, the main text of the page it shares with the
// previous chunk is checked again; a line lost in the hand-over (p40→41
// 「最是鏡前歡喜處，斷紅蛾綠越分明」) is reported and the chunk retried.
test("cross-page notes: main text of the overlap page missing after the merge is reported", () => {
  const mainLinesByPage = new Map([[40, [{ line_id: "a", text: "最是鏡前歡喜處", conf: 0.99 }, { line_id: "b", text: "憶得雙文縞素晶", conf: 0.99 }]]]);
  const [gap] = findBoundaryGaps({ page: 40, mainLinesByPage, outputText: "憶得雙文縞素晶，香絲壓枕落玫瑰。" });
  assert.equal(gap.code, "chunk_boundary_text_missing");
  assert.deepEqual(gap.missing.map(item => item.line_id), ["a"]);
  assert.equal(retryableDiagnostics([gap]).length, 1);
  assert.match(buildClassicRetryPrompt([gap]), /chunk_boundary_text_missing/);
  assert.equal(findBoundaryGaps({ page: 40, mainLinesByPage, outputText: "最是鏡前歡喜處，憶得雙文縞素晶" }).length, 0);
});
