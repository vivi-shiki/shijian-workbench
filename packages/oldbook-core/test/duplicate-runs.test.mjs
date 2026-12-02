import assert from "node:assert/strict";
import test from "node:test";
import { RETRYABLE_DIAGNOSTIC_CODES } from "../src/ebook-store.mjs";
import { dropUnprintedRepeats } from "../src/duplicate-runs.mjs";

// R11 (paid run lines-v5, 2026-12-02): the p15 biography was written out twice
// in one entry. The repeat was reported but never retried or removed.

const page = lines => lines.map((text, index) => ({ line_id: `l${index}`, text }));

test("R11.1 a repeated run of lines triggers a retry", () => {
  assert.ok(RETRYABLE_DIAGNOSTIC_CODES.includes("duplicate_line_run"));
});

test("R11.2 a run printed once but written twice is cut back to one copy, notes on the copy go, later notes shift", () => {
  const payload = { entries: [{ id: "e1", source_pages: [15], lines: ["甲乙丙丁，", "戊己庚辛。", "壬癸子丑，", "甲乙丙丁，", "戊己庚辛。", "寅卯辰巳。"],
    notes: [
      { text: "a", position: { field: "lines", line: 2, offset: 1 } },
      { text: "a", position: { field: "lines", line: 5, offset: 1 }, layout_position: { field: "lines", line: 5, offset: 1 } },
      { text: "b", position: { field: "lines", line: 6, offset: 2 }, program_position: { field: "lines", line: 6, offset: 2 } },
      { text: "t", position: { field: "title", line: 1, offset: 0 } }
    ] }] };
  const source = new Map([[15, page(["甲乙丙丁戊己", "庚辛壬癸子丑", "寅卯辰巳"])]]);
  const { payload: out, warnings } = dropUnprintedRepeats(payload, source);
  const entry = out.entries[0];
  assert.deepEqual(entry.lines, ["甲乙丙丁，", "戊己庚辛。", "壬癸子丑，", "寅卯辰巳。"]);
  assert.deepEqual(entry.notes.map(note => [note.text, note.position.line]), [["a", 2], ["b", 4], ["t", 1]]);
  assert.equal(entry.notes[1].program_position.line, 4);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].code, "duplicate_line_run_removed");
  assert.deepEqual(warnings[0].removed_lines, [4, 5]);
  assert.equal(payload.entries[0].lines.length, 6, "input is not mutated");
});

test("R11.3 a run the book itself prints twice is kept", () => {
  const payload = { entries: [{ id: "e1", source_pages: [3], lines: ["春風又綠，", "江南岸邊。", "春風又綠，", "江南岸邊。"], notes: [] }] };
  const source = new Map([[3, page(["春風又綠江南岸邊", "春風又綠江南岸邊"])]]);
  const { payload: out, warnings } = dropUnprintedRepeats(payload, source);
  assert.equal(out.entries[0].lines.length, 4);
  assert.equal(warnings.length, 0);
});

test("R11.4 when the run cannot be found on the page at all, nothing is removed", () => {
  const payload = { entries: [{ id: "e1", source_pages: [3], lines: ["春風又綠，", "江南岸邊。", "春風又綠，", "江南岸邊。"], notes: [] }] };
  const { payload: out, warnings } = dropUnprintedRepeats(payload, new Map([[3, page(["完全不同的文字"])]]));
  assert.equal(out.entries[0].lines.length, 4);
  assert.equal(warnings.length, 0);
});
