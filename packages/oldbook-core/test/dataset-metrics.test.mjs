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

// R4.1: note positions are compared after aligning the candidate entry to the
// gold entry, counting Han characters only, so an OCR error or a different
// comma on the line no longer counts as a misplaced note.
test("eval: aligned note agreement is perfect for the gold document itself", () => {
  const report = evaluateCandidate(gold, gold);
  assert.equal(report.note_lines.aligned_line, 1);
  assert.equal(report.note_lines.aligned_position, 1);
});

test("eval: one wrong character on the line does not move the note off its line", () => {
  const candidate = structuredClone(gold);
  candidate.entries[0].lines[0] = "一二王四五六七，";
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.exact_line, 0, "strict metric kept for reference");
  assert.equal(report.note_lines.aligned_line, 1);
  assert.equal(report.note_lines.aligned_position, 1);
});

test("eval: different punctuation before the anchor does not change the aligned position", () => {
  const candidate = structuredClone(gold);
  candidate.entries[0].lines[0] = "一二三，四五六七，";
  candidate.entries[0].notes[0].position = { field: "lines", line: 1, offset: 8 };
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.exact_position, 0);
  assert.equal(report.note_lines.aligned_position, 1);
});

test("eval: a note on the right line but after the wrong word is a line hit and a position miss", () => {
  const candidate = structuredClone(gold);
  candidate.entries[0].notes[0].position = { field: "lines", line: 1, offset: 3 };
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.aligned_line, 1);
  assert.equal(report.note_lines.aligned_position, 0);
});

test("eval: a note on the wrong line is an aligned line miss", () => {
  const candidate = structuredClone(gold);
  candidate.entries[0].notes[0].position = { field: "lines", line: 2, offset: 4 };
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.aligned_line, 0);
  assert.equal(report.note_lines.aligned_position, 0);
});

test("normalized CER folds orthographic variants but keeps distinct characters apart", async () => {
  const { evaluateCandidate } = await import("../src/dataset-metrics.mjs");
  const gold = { entries: [{ lines: ["囘首歷歷已"], notes: [] }] };
  const cand = { entries: [{ lines: ["回首歴歷巳"], notes: [] }] };
  const result = evaluateCandidate(cand, gold);
  assert.equal(result.strict_cer.main, 0.6);
  assert.equal(result.normalized_cer.main, 0.2, "only 巳/已 remains an error");
});
