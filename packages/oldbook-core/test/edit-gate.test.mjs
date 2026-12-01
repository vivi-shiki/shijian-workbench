import assert from "node:assert/strict";
import test from "node:test";
import { alignLocal, gateEntries, gateLines, learnScriptMap } from "../src/edit-gate.mjs";

test("local alignment finds the line inside a longer OCR stream", () => {
  const { mapping, aligned } = alignLocal("春風吹", "某某春風吹某");
  assert.deepEqual(mapping, [2, 3, 4]);
  assert.equal(aligned, 3);
});

test("an edit the other OCR supports is kept", () => {
  const result = gateLines(["春風吹又生，"], { primary: "春風欢又生", secondary: "春風吹又生" });
  assert.deepEqual(result.lines, ["春風吹又生，"]);
  assert.equal(result.reverts.length, 0);
});

test("an edit no source supports is reverted to the line-level OCR", () => {
  const result = gateLines(["春雨吹又生，"], { primary: "春風吹又生", secondary: "春風吹又生" });
  assert.deepEqual(result.lines, ["春風吹又生，"]);
  assert.deepEqual(result.reverts.map(({ from, to, line }) => [from, to, line]), [["雨", "風", 1]]);
});

test("the reference edition supports an edit through the learned script map", () => {
  const scriptMap = learnScriptMap([["风吹", "風吹"]]);
  const result = gateLines(["春風吹又生"], { primary: "春鳳吹又生", reference: "春风吹又生", scriptMap });
  assert.equal(result.reverts.length, 0);
});

test("report mode warns without changing the text; revert mode restores it", () => {
  const entries = () => [{ lines: ["春雨吹又生"], source_pages: [3] }];
  const options = { primaryFor: () => "春風吹又生", secondaryFor: () => "" };
  const reported = entries();
  assert.equal(gateEntries(reported, options)[0].code, "unsupported_edit");
  assert.deepEqual(reported[0].lines, ["春雨吹又生"]);
  const reverted = entries();
  gateEntries(reverted, { ...options, mode: "revert" });
  assert.deepEqual(reverted[0].lines, ["春風吹又生"]);
});
