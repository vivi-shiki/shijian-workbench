import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { RETRYABLE_DIAGNOSTIC_CODES, buildEbookPrompt, checkLinesAgainstLayout, isLineLevelResult,
  layoutPageEvidence, normalizeLayoutMode } from "../src/ebook-store.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const evidence = () => {
  const page = syntheticPage();
  return layoutPageEvidence(buildPageLayout(page), page, "pp-ocrv6");
};

test("R2.6 only line-level OCR results go through the layout layer", () => {
  assert.equal(isLineLevelResult({ provider: "pp-ocrv6" }), true);
  assert.equal(isLineLevelResult({ provider: "paddleocr-vl" }), false);
  assert.equal(isLineLevelResult({ provider: "openai-vl", model: "PP-OCRv6_medium" }), true);
});

test("R2.6 layout mode defaults to legacy and rejects unknown values", () => {
  assert.equal(normalizeLayoutMode(undefined, {}), "legacy");
  assert.equal(normalizeLayoutMode(undefined, { OLDBOOK_LAYOUT_MODE: "lines" }), "lines");
  assert.equal(normalizeLayoutMode("lines", {}), "lines");
  assert.throws(() => normalizeLayoutMode("boxes", {}), error => error.status === 400);
});

test("R1.3 the model sees roles decided by the layout layer, never coordinates", () => {
  const result = evidence();
  assert.equal(result.page_number, 30);
  for (const region of result.regions) {
    assert.ok(["main", "note", "banxin"].includes(region.role), region.role);
    for (const key of ["bbox", "col", "size", "conf", "x", "y", "width"]) assert.equal(key in region, false, key);
  }
  assert.ok(!result.regions.some(region => region.text === "S"), "noise is dropped");
});

test("R1.3 notes arrive already paired and point at the main text they follow", () => {
  const regions = evidence().regions;
  const main = regions.filter(region => region.role === "main").map(region => region.text);
  assert.deepEqual(main, ["一二三四五六七", "八九十", "天地玄黃宇宙洪荒", "子丑", "寅卯辰巳午未"]);
  const first = regions.find(region => region.role === "note");
  assert.equal(first.text, "甲甲甲甲乙乙乙乙丙丙丙丙丁丁丁丁");
  assert.equal(first.after, "p30:pp-ocrv6:r-A");
  assert.equal(first.offset, 7);
  assert.match(first.evidence_id, /^p30:pp-ocrv6:/);
  const order = regions.map(region => region.text);
  assert.ok(order.indexOf("一二三四五六七") < order.indexOf(first.text));
  assert.ok(order.indexOf(first.text) < order.indexOf("八九十"));
});

test("R1.3 the prompt explains layout roles only in lines mode", () => {
  const bundles = [{ page_number: 30, context_only: false, results: [{ result_id: "pp-ocrv6", ...evidence() }] }];
  assert.match(buildEbookPrompt("Book", bundles, [], "", { layout_mode: "lines" }), /role=note/);
  assert.doesNotMatch(buildEbookPrompt("Book", bundles, [], "", {}), /role=note/);
});

test("R2.6 note text placed in lines is flagged and retryable", () => {
  const bundles = [{ page_number: 30, context_only: false, results: [{ result_id: "pp-ocrv6", ...evidence() }] }];
  const warnings = checkLinesAgainstLayout({ entries: [
    { kind: "poem", lines: ["一二三四五六七，", "甲甲甲甲乙乙乙乙。"], notes: [], source_pages: [30] },
    { kind: "poem", lines: ["天地玄黃宇宙洪荒。"], notes: [{ text: "戊戊己己" }], source_pages: [30] }
  ] }, bundles);
  assert.deepEqual(warnings.map(item => [item.code, item.entry_index, item.lines]), [["note_text_in_lines", 0, [2]]]);
  assert.ok(RETRYABLE_DIAGNOSTIC_CODES.includes("note_text_in_lines"));
  assert.equal(JSON.stringify(warnings).includes("甲甲"), false, "diagnostics carry positions, not text");
});

test("R2.6 the retry prompt explains note_text_in_lines", async () => {
  const { buildClassicRetryPrompt } = await import("../src/ebook-store.mjs");
  const prompt = buildClassicRetryPrompt([{ code: "note_text_in_lines", entry_index: 0, lines: [2] }]);
  assert.match(prompt, /note_text_in_lines 表示/);
  assert.match(prompt, /"lines":\[2\]/);
});

test("a ProjectStore view of a PP-OCR result counts as line-level", () => {
  const view = { active_result_id: "pp-ocrv6", workflow: { ocr_provider: "pp-ocrv6" },
    results: [{ id: "paddleocr-vl", provider: "paddleocr-vl" }, { id: "pp-ocrv6", provider: "pp-ocrv6", model: "PP-OCRv6_medium" }], pages: [] };
  assert.equal(isLineLevelResult(view), true);
  assert.equal(isLineLevelResult({ ...view, active_result_id: "paddleocr-vl", workflow: { ocr_provider: "paddleocr-vl" } }), false);
});
