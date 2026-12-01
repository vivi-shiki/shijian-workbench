import assert from "node:assert/strict";
import test from "node:test";
import { checkLinesAgainstLayout, vetoNoteTextInLines } from "../src/ebook-store.mjs";

// R4.4 (plan 2.3): poem lines that come from a 夹注 are caught even when the
// model changed a character, and are taken out of lines if the retry did not
// fix them.
const bundles = [{ page_number: 22, context_only: false, results: [
  { result_id: "pp-ocrv6", regions: [
    { evidence_id: "p22:pp-ocrv6:a", role: "main", text: "一二三四五六七" },
    { evidence_id: "p22:pp-ocrv6:b", role: "main", text: "八九十百千萬億" },
    { evidence_id: "p22:pp-ocrv6:n", role: "note", text: "蘇軾詩飛離歌唱徹萬行啼", after: "p22:pp-ocrv6:a", offset: 7 }
  ] },
  { result_id: "paddleocr-vl", regions: [
    { evidence_id: "p22:paddleocr-vl:1", kind: "text", text: "一二三四五六七蘇軾詩飛離歌唱徹萬行啼八九十百千萬億" }
  ] }
] }];
const payload = () => ({ entries: [{ kind: "poem", form: "", source_pages: [22],
  lines: ["一二三四五六七，", "飛離歌唱澈萬行啼。", "八九十百千萬億。"],
  notes: [
    { text: "蘇軾詩：飛離歌唱徹萬行啼。", position: { field: "lines", line: 1, offset: 7 },
      layout_position: { field: "lines", line: 1, offset: 7 } },
    { text: "億，數也。", position: { field: "lines", line: 3, offset: 7 },
      layout_position: { field: "lines", line: 3, offset: 7 }, program_position: { field: "lines", line: 3, offset: 7 } }
  ] }] });

test("veto: a poem line matching a layout note is flagged even with one character changed", () => {
  const warnings = checkLinesAgainstLayout(payload(), bundles);
  assert.deepEqual(warnings.map(item => [item.code, item.entry_index, item.lines]), [["note_text_in_lines", 0, [2]]]);
});

test("veto: real poem lines are not flagged", () => {
  const data = payload();
  data.entries[0].lines.splice(1, 1);
  assert.deepEqual(checkLinesAgainstLayout(data, bundles), []);
});

test("veto: flagged lines are removed and later note positions move up", () => {
  const data = payload();
  const { payload: output, warnings } = vetoNoteTextInLines(data, checkLinesAgainstLayout(data, bundles));
  const [entry] = output.entries;
  assert.deepEqual(entry.lines, ["一二三四五六七，", "八九十百千萬億。"]);
  assert.deepEqual(entry.notes[1].position, { field: "lines", line: 2, offset: 7 });
  assert.deepEqual(entry.notes[1].layout_position, { field: "lines", line: 2, offset: 7 });
  assert.deepEqual(entry.notes[1].program_position, { field: "lines", line: 2, offset: 7 });
  assert.deepEqual(warnings.map(item => [item.code, item.entry_index, item.lines]), [["note_text_removed_from_lines", 0, [2]]]);
  assert.equal(JSON.stringify(warnings).includes("飛離"), false, "diagnostics carry positions, not text");
});

test("veto: a note sitting on a removed line moves to the end of the line before it", () => {
  const data = payload();
  data.entries[0].notes[0].position = { field: "lines", line: 2, offset: 3 };
  const { payload: output } = vetoNoteTextInLines(data, checkLinesAgainstLayout(data, bundles));
  assert.deepEqual(output.entries[0].notes[0].position, { field: "lines", line: 1, offset: 7 });
});

test("veto: nothing flagged leaves the payload unchanged", () => {
  const data = payload();
  const { payload: output, warnings } = vetoNoteTextInLines(data, []);
  assert.deepEqual(output, data);
  assert.deepEqual(warnings, []);
});
