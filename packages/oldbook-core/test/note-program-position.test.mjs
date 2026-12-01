import assert from "node:assert/strict";
import test from "node:test";
import { attachLayoutPositions, emptyEbook, mergeGenerated } from "../src/ebook-store.mjs";
import { evaluateCandidate } from "../src/dataset-metrics.mjs";

// R4.2: the position the program alone would choose (candidate word, else the
// end of the page sentence) is recorded as program_position and scored on its
// own, as the baseline the model has to beat.
const bundles = () => [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6", regions: [
  { evidence_id: "p21:pp-ocrv6:a", role: "main", text: "月鐘霜瓦凍鴉啼夢裏楓橋却向西" },
  { evidence_id: "p21:pp-ocrv6:n", role: "note", text: "一統志楓橋在蘇州府西七里", after: "p21:pp-ocrv6:a", offset: 14,
    term: "楓橋", term_after: "p21:pp-ocrv6:a", term_offset: 11 },
  { evidence_id: "p21:pp-ocrv6:m", role: "note", text: "曉鐘聲也", after: "p21:pp-ocrv6:a", offset: 7 }
] }] }];
const payload = notes => ({ entries: [{ action: "create", kind: "poem", title: "", form: "七絕",
  lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。", "暖語未終天忽曉，", "不堪空作翠鄉迷。"],
  notes, source_pages: [21], evidence_refs: ["p21:pp-ocrv6:a"] }] });
const merge = data => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(data, bundles()), 21, 21);
  return document.entries[0].notes;
};

test("program position: the candidate word is recorded as the program's position", () => {
  const [note] = merge(payload([{ position: { field: "lines", line: 2, offset: 1 }, text: "《一統志》：楓橋在蘇州府西七里。" }]));
  assert.deepEqual(note.program_position, { field: "lines", line: 2, offset: 4 });
});

test("program position: without a candidate word it is the end of the page sentence", () => {
  const [, note] = merge(payload([
    { position: { field: "lines", line: 2, offset: 4 }, text: "《一統志》：楓橋在蘇州府西七里。" },
    { position: { field: "lines", line: 1, offset: 2 }, text: "曉鐘聲也。" }
  ]));
  assert.deepEqual(note.program_position, { field: "lines", line: 1, offset: 7 });
});

test("program position: evaluation scores it separately as the program baseline", () => {
  const gold = { entries: [{ kind: "poem", title: "", prose: "", lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。"],
    notes: [{ position: { field: "lines", line: 2, offset: 4 }, text: "楓橋在蘇州府西七里" }], source_pages: [21] }] };
  const candidate = structuredClone(gold);
  candidate.entries[0].notes[0].position = { field: "lines", line: 2, offset: 1 };
  candidate.entries[0].notes[0].program_position = { field: "lines", line: 2, offset: 4 };
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.aligned_position, 0);
  assert.equal(report.program_note_lines.aligned_position, 1);
});
