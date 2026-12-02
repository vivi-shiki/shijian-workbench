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

// R7.2: when the two OCRs give two forms of one character and the block-level
// OCR's form is one this book prints (checked on the page images, passed in as
// printForms), the model's standard form is put back to it. The block-level
// OCR is not right every time (p33 prints 回, it reads 囘), so without the
// list nothing is changed.
test("notes gate: a standard form is put back to a printed variant the second OCR reads", () => {
  const lines = gateLines(["王次回出所著疑雨集，"], { primary: "王次回出所著疑雨集", secondary: "王次囘出所著疑雨集", printForms: "囘擕" });
  assert.deepEqual(lines.lines, ["王次囘出所著疑雨集，"]);
  assert.equal(lines.reverts[0].kind, "variant");
  const note = gateNote("李陵詩：攜手上河梁。", { primary: "李陵詩攜手上河梁", secondary: "李陵詩擕手上河梁", printForms: "囘擕" });
  assert.equal(note.text, "李陵詩：擕手上河梁。");
  const unlisted = gateNote("李陵詩：攜手上河梁。", { primary: "李陵詩攜手上河梁", secondary: "李陵詩擕手上河梁" });
  assert.equal(unlisted.text, "李陵詩：攜手上河梁。");
});

// Found on lines-v3 against v4: one OCR alone misreads small characters often,
// and both OCRs read 日 as 曰 in this print.
test("notes gate: a character only one OCR reads otherwise is left as the model wrote it", () => {
  const result = gateNote("張謂詩：紅粉青蛾映楚雲。", { primary: "張謂詩紅粉青蛾映楚雲", secondary: "張謂詩紅粉青蛾映筵雲" });
  assert.equal(result.text, "張謂詩：紅粉青蛾映楚雲。");
});

test("notes gate: 日 and 曰 are never changed, whatever the OCRs read", () => {
  const ocr = "杜陽雜編蓋恐風曰所侵故也";
  assert.equal(gateNote("《杜陽雜編》：蓋恐風日所侵故也。", { primary: ocr, secondary: ocr }).text, "《杜陽雜編》：蓋恐風日所侵故也。");
  assert.deepEqual(gateLines(["還愁日炙銷。"], { primary: "還愁曰炙銷", secondary: "還愁曰炙銷" }).lines, ["還愁日炙銷。"]);
});

test("notes gate: added characters outside 《》 may be text the OCR missed and are kept", () => {
  const ocr = "司空圖詩品畫橋碧陰綠楊陰下玉驄嘶";
  const result = gateNote("司空圖《詩品》：畫橋碧陰。孫蕡詩：綠楊陰下玉驄嘶。", { primary: ocr, secondary: ocr });
  assert.equal(result.text, "司空圖《詩品》：畫橋碧陰。孫蕡詩：綠楊陰下玉驄嘶。");
  assert.deepEqual(result.edits.map(({ model, kept }) => [model, kept]), [["孫蕡詩", true]]);
});

test("notes gate: a changed character in a run of differences is not evidence of an edit", () => {
  const ocr = "粉傅雙鬟本傳敬宏所居舍亭";
  const result = gateNote("《南史·王裕之傳》：敬宏所居舍亭。", { primary: ocr, secondary: ocr });
  assert.match(result.text, /^《南史/);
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

test("notes gate: in lines too, with a second OCR both must read the other character", () => {
  const result = gateLines(["猧兒閒取練香薰。"], { primary: "猖兒閒取練香薰", secondary: "猧兒閒取練香薰" });
  assert.deepEqual(result.lines, ["猧兒閒取練香薰。"]);
  const unread = gateLines(["猧兒閒取練香薰。"], { primary: "猖兒閒取練香薰", secondary: "某某某某" });
  assert.deepEqual(unread.lines, ["猧兒閒取練香薰。"]);
});

// R8.1 (Vivi, 2026-12-02 09:15): the book's printed forms, checked on the page
// images, include pairs the general variant table does not hold (略/畧,
// 膽/胆, 闊/濶, 已/巳). A pair listed for the project is a variant too.
test("print forms: a listed pair puts the model's form back to what the OCR reads and the book prints", () => {
  const printPairs = { "略": "畧", "膽": "胆", "已": "巳" };
  const lines = gateLines(["層層珠箔略聞鶯。"], { primary: "層層珠箔略聞鶯", secondary: "層層珠箔畧聞鶯", printPairs });
  assert.deepEqual(lines.lines, ["層層珠箔畧聞鶯。"]);
  const note = gateNote("《後漢書·竇融傳》：口陳肝膽。", { primary: "後漢書竇融傳口陳肝胆", secondary: "後漢書竇融傳口陳肝胆", printPairs });
  assert.equal(note.text, "《後漢書·竇融傳》：口陳肝胆。");
});

test("print forms: an unlisted pair, or an OCR reading that is not the printed form, changes nothing", () => {
  const lines = gateLines(["層層珠箔略聞鶯。"], { primary: "層層珠箔略聞鶯", secondary: "層層珠箔畧聞鶯" });
  assert.deepEqual(lines.lines, ["層層珠箔略聞鶯。"]);
  const other = gateLines(["層層珠箔略聞鶯。"], { primary: "層層珠箔略聞鶯", secondary: "層層珠箔略聞鶯", printPairs: { "略": "畧" } });
  assert.deepEqual(other.lines, ["層層珠箔略聞鶯。"]);
});
