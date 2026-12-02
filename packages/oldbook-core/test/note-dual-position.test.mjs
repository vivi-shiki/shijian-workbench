import assert from "node:assert/strict";
import test from "node:test";
import { attachLayoutPositions, emptyEbook, ebookPromptRules, mergeGenerated } from "../src/ebook-store.mjs";
import { evaluateCandidate } from "../src/dataset-metrics.mjs";

// Two couplet lines printed in one column, the note physically after the
// second line, its text glossing a word of the second line.
const bundles = [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6", regions: [
  { evidence_id: "p21:pp-ocrv6:a", role: "main", text: "月鐘霜瓦凍鴉啼夢裏楓橋却向西" },
  { evidence_id: "p21:pp-ocrv6:n", role: "note", text: "一統志楓橋在蘇州府西七里", after: "p21:pp-ocrv6:a", offset: 14 }
] }] }];
const payload = () => ({ entries: [{ action: "create", kind: "poem", title: "", form: "七絕",
  lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。", "暖語未終天忽曉，", "不堪空作翠鄉迷。"],
  notes: [{ position: { field: "lines", line: 2, offset: 4 }, text: "《一統志》：楓橋在蘇州府西七里。" }],
  source_pages: [21], evidence_refs: ["p21:pp-ocrv6:a"] }] });

test("dual position: the program records where the note sits on the page", () => {
  const output = attachLayoutPositions(payload(), bundles);
  const [note] = output.entries[0].notes;
  assert.deepEqual(note.layout_position, { field: "lines", line: 2, offset: 7 });
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 4 }, "the semantic position is the model's and is kept");
});

test("dual position: offsets count characters of the line, not stripped text", () => {
  const data = payload();
  data.entries[0].lines[1] = "夢裏，楓橋却向西。";
  bundles[0].results[0].regions[1].offset = 9;
  const [note] = attachLayoutPositions(data, bundles).entries[0].notes;
  bundles[0].results[0].regions[1].offset = 14;
  assert.deepEqual(note.layout_position, { field: "lines", line: 2, offset: 2 }, "after 夢裏, before the comma");
});

// Superseded by R5.6 (2026-12-02): such a note now gets a fallback page
// position, tagged so it is never mistaken for one the layout located.
test("dual position: notes without a matching layout note get only a tagged fallback layout_position", () => {
  const data = payload();
  data.entries[0].notes[0].text = "完全不同的注文內容";
  const note = attachLayoutPositions(data, bundles).entries[0].notes[0];
  assert.ok(["sentence_end", "poem_end"].includes(note.layout_fallback));
  assert.equal("candidate_position" in note, false);
});

test("dual position: layout_position survives merging and is shifted on continuation", () => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(payload(), bundles), 21, 21);
  assert.deepEqual(document.entries[0].notes[0].layout_position, { field: "lines", line: 2, offset: 7 });
});

test("dual position: the lines-mode rule asks the model for the glossed word, not the page position", () => {
  const rules = ebookPromptRules("[21]", { layout_mode: "lines", glossed_notes: true }).join("\n");
  assert.match(rules, /layout_position/);
  assert.match(rules, /被注/);
});

test("dual position: evaluation scores the semantic and the page position separately", () => {
  const gold = { entries: [{ kind: "poem", lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。"], prose: "", title: "",
    notes: [{ position: { field: "lines", line: 2, offset: 4 }, layout_position: { field: "lines", line: 2, offset: 7 },
      text: "楓橋在蘇州府西七里" }], source_pages: [21] }] };
  const candidate = structuredClone(gold);
  candidate.entries[0].notes[0].position = { field: "lines", line: 1, offset: 7 };
  const report = evaluateCandidate(candidate, gold);
  assert.equal(report.note_lines.exact_line, 0);
  assert.equal(report.layout_note_lines.exact_line, 1);
  assert.equal(report.layout_note_lines.gold, 1);
});

test("display rule: a note without a glossed word sits at the end of its sentence, before the punctuation", async () => {
  const { sentenceEndOffset } = await import("../src/ebook-store.mjs");
  assert.equal(sentenceEndOffset("三山新沐翠琉璃，"), 7);
  assert.equal(sentenceEndOffset("夢裏，楓橋却向西。"), 8);
  assert.equal(sentenceEndOffset("無標點"), 3);
});

test("display rule: a missing or invalid semantic position falls back to the end of the page line, not line 1", () => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  const data = payload();
  data.entries[0].notes[0].position = { field: "lines", line: 9, offset: 3 };
  mergeGenerated(document, attachLayoutPositions(data, bundles), 21, 21);
  assert.deepEqual(document.entries[0].notes[0].position, { field: "lines", line: 2, offset: 7 });
});

test("display rule: both rule sets tell the model to use the sentence end when no glossed word is found", () => {
  for (const options of [{ glossed_notes: true }, { layout_mode: "lines", glossed_notes: true }]) {
    assert.match(ebookPromptRules("[21]", options).join("\n"), /找不到[^。]*被注词语[^。]*句末/);
  }
});
