import assert from "node:assert/strict";
import test from "node:test";
import { gateEntries, restoreScript } from "../src/edit-gate.mjs";

// R17 (Vivi, 2026-12-03 22:39, "帮我做这一步"): in Gemini run 1 the notes of
// one chunk (p25-30) came back in simplified characters (詩→诗, 蘇軾→苏轼,
// 羅→罗; about 210 characters). The gate only reverted an isolated change
// inside agreeing text, and a wholly simplified note did not even align, so
// it passed. A character the model wrote as the simplified form of what an
// OCR reads at that place goes back to the OCR's character, whatever its
// neighbours; this is a program fix, not a reason to ask the model again.

const PAGE_OCR = "京口寓興次叔聞韻其二白居易詩襟上杭州舊酒痕蘇軾赤壁賦釃酒臨江橫槊賦詩陸游詩路近城南已怕行唐羅虬比紅兒詩";

test("R17 a note the model wrote wholly in simplified characters goes back to the OCR's traditional text", () => {
  const result = restoreScript("苏轼《赤壁赋》：酾酒临江，横槊赋诗。", { primary: PAGE_OCR });
  // 横 stays: the book prints 横 (a variant of 橫), not a simplification.
  assert.equal(result.text, "蘇軾《赤壁賦》：釃酒臨江，横槊賦詩。");
  assert.equal(result.restored.length, 7);
  assert.deepEqual(result.restored[0], { index: 0, model: "苏", ocr: "蘇" });
});

test("R17 one simplified character inside traditional text is restored even if a neighbour differs too", () => {
  const result = restoreScript("陸游诗：路近城南已怕行。", { primary: PAGE_OCR });
  assert.equal(result.text, "陸游詩：路近城南已怕行。");
});

test("R17 either OCR is enough: the second OCR reads the note the first one missed", () => {
  const result = restoreScript("唐罗虬《比红儿诗》", { primary: "全然無關的正文文字一二三四五", secondary: PAGE_OCR });
  assert.equal(result.text, "唐羅虬《比紅兒詩》");
});

test("R17 a form the book prints as a variant (户/戶, 卧/臥) is not taken for simplification", () => {
  const result = restoreScript("户外高卧", { primary: "戶外高臥" });
  assert.equal(result.text, "户外高卧");
  assert.deepEqual(result.restored, []);
});

test("R17 a real correction (a different character, not a simplified form) is left to the other gate rules", () => {
  const result = restoreScript("蘇軾赤壁賦釃酒臨河", { primary: PAGE_OCR });
  assert.equal(result.text, "蘇軾赤壁賦釃酒臨河");
  assert.deepEqual(result.restored, []);
});

test("R17 text the OCR does not have is left alone", () => {
  const result = restoreScript("这里说的话", { primary: PAGE_OCR });
  assert.equal(result.text, "这里说的话");
  assert.deepEqual(result.restored, []);
});

test("R17 the gate restores simplified notes and lines of an entry and reports it", () => {
  const entries = [{
    source_pages: [30],
    lines: ["襟上杭州旧酒痕"],
    notes: [{ text: "苏轼《赤壁赋》：酾酒临江。" }, { text: "唐罗虬《比红儿诗》。" }]
  }];
  const warnings = gateEntries(entries, { primaryFor: () => PAGE_OCR, secondaryFor: () => "", notePrimaryFor: () => PAGE_OCR, mode: "revert" });
  assert.equal(entries[0].lines[0], "襟上杭州舊酒痕");
  assert.equal(entries[0].notes[0].text, "蘇軾《赤壁賦》：釃酒臨江。");
  assert.equal(entries[0].notes[1].text, "唐羅虬《比紅兒詩》。");
  const warning = warnings.find(item => item.code === "simplified_script");
  assert.ok(warning, "the restore is reported");
  assert.equal(warning.restored, 1 + 5 + 4);
});

test("R17 report mode only warns and leaves the text as the model wrote it", () => {
  const entries = [{ source_pages: [30], lines: [], notes: [{ text: "苏轼《赤壁赋》" }] }];
  const warnings = gateEntries(entries, { primaryFor: () => PAGE_OCR, secondaryFor: () => "", notePrimaryFor: () => PAGE_OCR, mode: "report" });
  assert.equal(entries[0].notes[0].text, "苏轼《赤壁赋》");
  assert.ok(warnings.some(item => item.code === "simplified_script"));
});
