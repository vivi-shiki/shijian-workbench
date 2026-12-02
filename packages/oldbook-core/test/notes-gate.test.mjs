import assert from "node:assert/strict";
import test from "node:test";
import { editGateMode, gateEntries, gateLines, gateNote, hanOnly } from "../src/edit-gate.mjs";

// R7.1 (Vivi, 2026-12-02 09:03): the edit gate also covers notes and, by
// default, puts back what the book prints. OLDBOOK_EDIT_GATE=report|off stay.
test("notes gate: the default mode restores the OCR reading; report and off are kept", () => {
  assert.equal(editGateMode({}), "revert");
  assert.equal(editGateMode({ OLDBOOK_EDIT_GATE: "report" }), "report");
  assert.equal(editGateMode({ OLDBOOK_EDIT_GATE: "off" }), "off");
  assert.equal(editGateMode({ OLDBOOK_EDIT_GATE: "nonsense" }), "revert");
});

const page = "李商隱詩心鐵巳從干鏌利莊子干將鏌鋣";
test("notes gate: a character changed in a note that neither OCR supports is put back", () => {
  const result = gateNote("李商隱詩：心鐵已從干鏌利。", { primary: page, secondary: page });
  assert.equal(result.text, "李商隱詩：心鐵巳從干鏌利。");
  assert.deepEqual(result.edits.map(({ kind, model, ocr }) => [kind, model, ocr]), [["substitution", "已", "巳"]]);
});

test("notes gate: a change the other OCR supports is kept", () => {
  const result = gateNote("李商隱詩：心鐵已從干鏌利。", { primary: page, secondary: page.replace("巳", "已") });
  assert.equal(result.text, "李商隱詩：心鐵已從干鏌利。");
  assert.equal(result.edits.length, 0);
});

test("notes gate: a book or chapter title the model added is removed", () => {
  const ocr = "戎昱詩看妝墮玉簪白居易詩把君詩卷燈前讀";
  const result = gateNote("白居易《讀李杜詩集因題卷後》：把君詩卷燈前讀。", { primary: ocr, secondary: ocr });
  assert.equal(hanOnly(result.text), "白居易詩把君詩卷燈前讀");
  assert.doesNotMatch(result.text, /《》|《·|·》/);
  assert.ok(result.edits.every(edit => edit.kind === "insertion"));
  assert.deepEqual(result.edits.map(edit => edit.model), ["讀李杜", "集因題卷後"]);
});

test("notes gate: a single added character is reported but kept", () => {
  const ocr = "爾雅嫁往注方言自家而出謂之嫁";
  const result = gateNote("《爾雅》：嫁，往也。注：《方言》：自家而出，謂之嫁。", { primary: ocr, secondary: ocr });
  assert.equal(result.text, "《爾雅》：嫁，往也。注：《方言》：自家而出，謂之嫁。");
  assert.deepEqual(result.edits.map(({ kind, model, kept }) => [kind, model, kept]), [["insertion", "也", true]]);
});

test("notes gate: a note that does not align with the page OCR is left alone", () => {
  const result = gateNote("完全不同的注文內容在此", { primary: page, secondary: page });
  assert.equal(result.text, "完全不同的注文內容在此");
  assert.equal(result.edits.length, 0);
});

// R7.2: when the two OCRs give two forms of one character, the book's form is
// the one the block-level OCR keeps (囘 曽 擕 増 内 户 絶 …); the model's
// standard form is put back to it.
test("notes gate: a standard form is put back to the variant the second OCR reads", () => {
  const lines = gateLines(["王次回出所著疑雨集，"], { primary: "王次回出所著疑雨集", secondary: "王次囘出所著疑雨集" });
  assert.deepEqual(lines.lines, ["王次囘出所著疑雨集，"]);
  assert.equal(lines.reverts[0].kind, "variant");
  const note = gateNote("李陵詩：攜手上河梁。", { primary: "李陵詩攜手上河梁", secondary: "李陵詩擕手上河梁" });
  assert.equal(note.text, "李陵詩：擕手上河梁。");
});

test("notes gate: gateEntries reverts notes too and reports each change", () => {
  const entries = [{ lines: ["心期如水較清深，"], notes: [{ text: "李商隱詩：心鐵已從干鏌利。" }], source_pages: [38] }];
  const warnings = gateEntries(entries, { primaryFor: () => "心期如水較清深", secondaryFor: () => "",
    notePrimaryFor: () => page, noteSecondaryFor: () => page, mode: "revert" });
  assert.equal(entries[0].notes[0].text, "李商隱詩：心鐵巳從干鏌利。");
  assert.equal(warnings.find(item => item.code === "unsupported_note_edit").notes[0].note, 1);
});

test("notes gate: report mode leaves the note as the model wrote it", () => {
  const entries = [{ lines: [], notes: [{ text: "李商隱詩：心鐵已從干鏌利。" }], source_pages: [38] }];
  const warnings = gateEntries(entries, { primaryFor: () => "", secondaryFor: () => "",
    notePrimaryFor: () => page, noteSecondaryFor: () => page, mode: "report" });
  assert.equal(entries[0].notes[0].text, "李商隱詩：心鐵已從干鏌利。");
  assert.equal(warnings[0].code, "unsupported_note_edit");
});
