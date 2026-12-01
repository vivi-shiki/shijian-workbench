import assert from "node:assert/strict";
import test from "node:test";
import { alignChars, alignPageOcr, bestSubstringMatch } from "../src/ocr-alignment.mjs";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

test("R2.4 character alignment marks matches, substitutions, insertions and deletions", () => {
  assert.deepEqual(alignChars("天地玄黃", "天地元黃").map(op => op.op), ["match", "match", "sub", "match"]);
  assert.deepEqual(alignChars("天地黃", "天地玄黃").map(op => op.op), ["match", "match", "ins", "match"]);
  assert.deepEqual(alignChars("天地玄黃", "天玄黃").map(op => op.op), ["match", "del", "match", "match"]);
  assert.deepEqual(alignChars("", "").map(op => op.op), []);
});

test("R2.4 a short OCR line is located inside a longer reference block", () => {
  assert.deepEqual(bestSubstringMatch("玄黃宇", "天地玄黃宇宙洪荒"), { start: 2, end: 5, distance: 0 });
  const fuzzy = bestSubstringMatch("玄黄宇", "天地玄黃宇宙洪荒");
  assert.equal(fuzzy.start, 2);
  assert.equal(fuzzy.distance, 1);
});

function referencePage() {
  return {
    page_number: 30, width: 1364, height: 2060,
    regions: [
      { id: "vl-1", bbox: [940, 250, 260, 1750], edited_text: "一二三四五六七甲甲甲甲乙乙乙乙丙丙丙丙丁丁丁丁八九拾" },
      { id: "vl-2", bbox: [830, 250, 120, 1720], edited_text: "天地玄黃宇宙洪荒" }
    ]
  };
}

test("R2.4 each layout line is aligned with the reference text that overlaps it", () => {
  const result = alignPageOcr(buildPageLayout(syntheticPage()), referencePage());
  const lineA = result.lines.find(line => line.source_region_id === "r-A");
  assert.equal(lineA.reference_region_id, "vl-1");
  assert.ok(lineA.chars.every(char => char.agree));
  const lineB = result.lines.find(line => line.source_region_id === "r-B");
  assert.deepEqual(lineB.chars.map(char => [char.pp, char.vl, char.agree]), [["八", "八", true], ["九", "九", true], ["十", "拾", false]]);
  assert.deepEqual(lineB.chars[2].variants, ["十", "拾"]);
});

test("R2.4 disagreements carry context for adjudication, agreements do not", () => {
  const result = alignPageOcr(buildPageLayout(syntheticPage()), referencePage());
  const aligned = result.lines.filter(line => line.status === "aligned");
  assert.equal(result.disagreements.length, aligned.flatMap(line => line.chars).filter(char => !char.agree).length);
  const item = result.disagreements.find(entry => entry.pp === "十");
  assert.equal(item.vl, "拾");
  assert.equal(item.line_id, "p030:r-B");
  assert.equal(item.index, 2);
  assert.ok(item.context.includes("八九"));
});

test("R2.4 lines without any overlapping reference are pp_only and never count as agreement", () => {
  const result = alignPageOcr(buildPageLayout(syntheticPage()), referencePage());
  const lineD = result.lines.find(line => line.source_region_id === "r-D");
  assert.equal(lineD.status, "pp_only");
  assert.ok(lineD.chars.every(char => char.agree === false && char.vl === null));
  assert.equal(result.summary.pp_only_chars >= 2, true);
  assert.equal(result.summary.agree + result.summary.disagree + result.summary.pp_only_chars, result.summary.chars);
});
