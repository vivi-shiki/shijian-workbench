import assert from "node:assert/strict";
import test from "node:test";
import { findMissingNoteText, layoutNoteTexts } from "../src/completeness.mjs";
import { buildClassicRetryPrompt, pickBetterAttempt, retryableDiagnostics } from "../src/ebook-store.mjs";

// R7.3 (Vivi, 2026-12-02 09:03): small-character notes the OCR found must
// appear in the generated notes, like main-text columns do. A whole title note
// (p29–30〈京口寓興〉, 113 characters) went missing without a warning.
const notes = new Map([[29, [
  { note_id: "p029:n01", text: "元和郡縣志建安十四年孫權自吳移治丹徒號曰京城十六年遷都建業於此為京口鎮" },
  { note_id: "p029:n02", text: "韓偓詩" },
  { note_id: "p029:n03", text: "李商隱詩只應不憚牽牛妬" }
]]]);

test("note completeness: a note the OCR found but no generated note holds is reported with its text", () => {
  const [diagnostic] = findMissingNoteText({ pages: [29], notesByPage: notes, outputText: "李商隱詩：只應不憚牽牛妬。" });
  assert.equal(diagnostic.code, "note_text_missing");
  assert.deepEqual(diagnostic.missing.map(item => item.note_id), ["p029:n01"]);
  assert.match(diagnostic.message, /元和郡縣志/);
});

test("note completeness: OCR misreads and added punctuation still count as present; very short notes are not checked", () => {
  const out = findMissingNoteText({ pages: [29], notesByPage: notes,
    outputText: "《元和郡縣志》：建安十四年，孫權自呉移治丹徒，號曰京城。十六年遷都建業，於此為京口鎮。|李商隱詩：只應不憚牽牛妒。" });
  assert.equal(out.length, 0);
});

test("note completeness: the notes of a layout page are read in order with their text", () => {
  const layout = { notes: [{ note_id: "p029:n01", text: "元和郡縣志", line_ids: ["l1"] }, { note_id: "p029:n02", text: "", line_ids: ["l2"] }] };
  assert.deepEqual(layoutNoteTexts(layout).map(note => note.note_id), ["p029:n01"]);
});

test("note completeness: a missing note makes the chunk retry, and fewer missing notes is a better attempt", () => {
  const warning = { code: "note_text_missing", source_pages: [29], missing: [{ note_id: "a", text: "元和郡縣志" }, { note_id: "b", text: "列朝詩集小傳" }], message: "m" };
  assert.equal(retryableDiagnostics([warning]).length, 1);
  assert.match(buildClassicRetryPrompt([warning]), /note_text_missing/);
  const worse = { validation: { warnings: [warning] } };
  const better = { validation: { warnings: [{ ...warning, missing: warning.missing.slice(0, 1) }] } };
  assert.equal(pickBetterAttempt(worse, better), better);
});

test("note completeness: notes with a line the OCR read badly (a seal under the text) are not checked", () => {
  const layout = { lines: [{ line_id: "l1", text: "创务贸全创品居局贸", conf: 0.4 }, { line_id: "l2", text: "李商隱詩只應不憚牽牛妬", conf: 0.98 }],
    notes: [{ note_id: "n1", text: "创务贸全创品居局贸", line_ids: ["l1"] }, { note_id: "n2", text: "李商隱詩只應不憚牽牛妬", line_ids: ["l2"] }] };
  assert.deepEqual(layoutNoteTexts(layout).map(note => note.note_id), ["n2"]);
});
