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

// R6 (Vivi, 2026-12-02 08:42): scoring compares like with like.
const poem = (id, pages, lines, notes, extra = {}) => ({ id, kind: "poem", title: "", lines, prose: "", notes, source_pages: pages, ...extra });
const at = (line, offset) => ({ field: "lines", line, offset });
const both = (line, offset, text) => ({ position: at(line, offset), layout_position: at(line, offset), text });

test("eval scope: notes printed at one place are compared as one block, however they are split", () => {
  const goldDoc = { entries: [poem("e1", [39], ["花時春愁劇鷓鴣，", "紅雨一庭蕪。"], [
    both(1, 7, "白居易詩：花時同醉破春愁。"), both(1, 7, "唐《本草》：鷓鴣生於江南，形如母雞。")])] };
  const candidate = { entries: [poem("c1", [39], ["花時春愁劇鷓鴣，", "紅雨一庭蕪。"], [
    both(1, 7, "白居易詩：花時同醉破春愁。唐《本草》：鷓鴣生於江南，形如母雞。")])] };
  const report = evaluateCandidate(candidate, goldDoc);
  assert.equal(report.layout_note_lines.gold, 1);
  assert.equal(report.layout_note_lines.matched, 1);
  assert.equal(report.layout_note_lines.aligned_position, 1);
});

test("eval scope: a note is only paired with a note of the same poem and page", () => {
  const goldDoc = { entries: [
    poem("e1", [37], ["春空淡白照銀紗，", "一徑幽尋避月華。"], [both(1, 5, "一作似。")]),
    poem("e2", [27], ["衣香暗接水光浮，", "殘陽沒後寒燈小。"], [both(1, 6, "一作煙。")])] };
  const candidate = structuredClone(goldDoc);
  const report = evaluateCandidate(candidate, goldDoc);
  assert.equal(report.layout_note_lines.aligned_position, 1);
  candidate.entries[1].notes = [];
  const missing = evaluateCandidate(candidate, goldDoc);
  assert.equal(missing.layout_note_lines.matched, 1, "一作煙 is not paired with 一作似 of another poem");
});

test("eval scope: two identical notes in one poem are paired one to one", () => {
  const goldDoc = { entries: [poem("e1", [41], ["千蝶帳深縈午夢，", "九雛釵重因春笄。"], [both(1, 7, "注見前。"), both(2, 7, "注見前。")])] };
  const report = evaluateCandidate(structuredClone(goldDoc), goldDoc);
  assert.equal(report.layout_note_lines.aligned_position, 1);
});

test("eval scope: a series title repeated on every poem of the series counts once", () => {
  const series = index => ({ series: { title: "催粧詩六首", index, total: 2 } });
  const goldDoc = { entries: [poem("e1", [19], ["嬌羞不肯下粧臺，"], [], series(1)), poem("e2", [19], ["十步笙歌響碧霄，"], [], series(2))] };
  const candidate = { entries: [poem("c1", [19], ["嬌羞不肯下粧臺，"], [], series(1)), poem("c2", [19], ["十步笙歌響碧霄，"], [])] };
  assert.equal(evaluateCandidate(candidate, goldDoc).strict_cer.main, 0);
});
