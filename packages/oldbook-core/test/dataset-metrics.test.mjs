import assert from "node:assert/strict";
import test from "node:test";
import { characterErrorRate, evaluateCandidate, evaluateLayout } from "../src/dataset-metrics.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const gold = { entries: [
  { kind: "poem", title: "題", lines: ["一二三四五六七，", "八九十。"], prose: "",
    notes: [{ position: { field: "lines", line: 1, offset: 7 }, text: "甲甲甲甲乙乙乙乙丙丙丙丙丁丁丁丁。" }], source_pages: [30] }
] };

test("eval: strict CER is edit distance over the reference length, punctuation ignored", () => {
  assert.equal(characterErrorRate("天地元黃", "天地玄黃"), 0.25);
  assert.equal(characterErrorRate("天地，玄黃。", "天地玄黃"), 0);
  assert.equal(characterErrorRate("", ""), 0);
  assert.equal(characterErrorRate("甲", ""), 1);
  assert.equal(characterErrorRate("裏", "裡"), 1, "strict: no variant normalisation");
});

test("eval: the approved document scores perfectly against itself", () => {
  const report = evaluateCandidate(gold, gold);
  assert.equal(report.strict_cer.all, 0);
  assert.equal(report.main_note_confusion.note_chars_in_main, 0);
  assert.equal(report.main_note_confusion.main_chars_in_notes, 0);
  assert.equal(report.note_lines.exact_line, 1);
});

test("eval: a note copied into the poem lines is counted as main/note confusion", () => {
  const candidate = structuredClone(gold);
  candidate.entries[0].lines.push("甲甲甲甲乙乙乙乙。");
  candidate.entries[0].notes = [];
  const report = evaluateCandidate(candidate, gold);
  assert.ok(report.main_note_confusion.note_chars_in_main >= 8);
  assert.ok(report.strict_cer.main > 0);
  assert.equal(report.note_lines.matched, 0);
});

test("eval: layout metrics need no model and report size accuracy and note anchoring", () => {
  const report = evaluateLayout({ ppPages: [syntheticPage()], gold });
  assert.equal(report.size.accuracy, 1);
  assert.ok(report.size.checked >= 2);
  assert.equal(report.notes.gold, 1);
  assert.equal(report.notes.matched, 1);
  assert.equal(report.notes.same_line, 1);
});
