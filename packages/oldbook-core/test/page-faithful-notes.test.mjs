import assert from "node:assert/strict";
import test from "node:test";
import { attachLayoutPositions, ebookPromptRules, ebookPromptVersion, emptyEbook, glossedNotesEnabled, mergeGenerated } from "../src/ebook-store.mjs";

// R5.2 (Vivi, 2026-12-02): converting the old layout to a modern one keeps each
// note where it is printed. Finding the glossed word is an optional extra and
// is off by default, so the model is not asked to place notes at all.
test("page-faithful: by default the lines-mode rule does not ask for the glossed word", () => {
  const rules = ebookPromptRules("[21]", { layout_mode: "lines" }).join("\n");
  assert.doesNotMatch(rules, /anchor/);
  assert.match(rules, /纸面位置/);
});

test("page-faithful: the glossed-word option is read from the environment and off unless set", () => {
  assert.equal(glossedNotesEnabled({}), false);
  assert.equal(glossedNotesEnabled({ OLDBOOK_GLOSSED_NOTES: "0" }), false);
  assert.equal(glossedNotesEnabled({ OLDBOOK_GLOSSED_NOTES: "1" }), true);
});

test("page-faithful: the option changes the prompt version", () => {
  assert.notEqual(ebookPromptVersion({ layout_mode: "lines" }), ebookPromptVersion({ layout_mode: "lines", glossed_notes: true }));
});

// R5.4: the base rule set (every layout mode) also defaults to the page
// sentence end; the glossed-word wording only appears with the option.
test("page-faithful: the base rules place notes at the end of the printed sentence by default", () => {
  for (const options of [{}, { layout_mode: "lines" }]) {
    const rules = ebookPromptRules("[21]", options).join("\n");
    assert.match(rules, /原书怎么插就怎么插/);
    assert.match(rules, /诗末/);
    assert.doesNotMatch(rules, /不得为省事统一挂在诗句末尾/);
  }
});

test("page-faithful: the glossed-word option restores the glossed-word wording in the base rules", () => {
  const rules = ebookPromptRules("[21]", { glossed_notes: true }).join("\n");
  assert.match(rules, /找不到[^。]*被注词语[^。]*句末/);
});

// R5.5 (Vivi, 2026-12-02 01:19): the mark goes exactly where the book prints
// it, even inside a sentence; unknown position -> sentence end; unknown
// sentence -> end of the poem.
const bundles = () => [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6", regions: [
  { evidence_id: "p21:pp-ocrv6:a", role: "main", text: "月鐘霜瓦凍鴉啼夢裏楓橋却向西" },
  { evidence_id: "p21:pp-ocrv6:n", role: "note", text: "一統志楓橋在蘇州府西七里", after: "p21:pp-ocrv6:a", offset: 11 }
] }] }];
const payload = note => ({ entries: [{ action: "create", kind: "poem", title: "", form: "七絕",
  lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。", "暖語未終天忽曉，", "不堪空作翠鄉迷。"],
  notes: [{ text: "《一統志》：楓橋在蘇州府西七里。", ...note }], source_pages: [21], evidence_refs: ["p21:pp-ocrv6:a"] }] });
const merge = (data, pageBundles = bundles()) => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(data, pageBundles), 21, 21);
  return document.entries[0].notes[0];
};

test("page-faithful: a note printed inside a sentence keeps that exact position", () => {
  assert.deepEqual(merge(payload({ position: { field: "lines", line: 2, offset: 7 } })).position, { field: "lines", line: 2, offset: 4 });
});

test("page-faithful: without any page position the note goes to the end of the poem", () => {
  const note = merge(payload({ text: "完全不同的注文內容" }));
  assert.deepEqual(note.position, { field: "lines", line: 4, offset: 7 });
});

// R5.6 (Vivi, 2026-12-02 08:42): a note the layout cannot place still gets a
// page position, so the modern layout always shows its mark: the end of the
// sentence it is printed after when that can be told, else the poem end. The
// fallback is recorded both as the display position and as layout_position,
// tagged with how it was found.
const fourNotes = () => ({ entries: [{ action: "create", kind: "poem", title: "", form: "七絕",
  lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。", "暖語未終天忽曉，", "不堪空作翠鄉迷。"],
  notes: [
    { text: "《一統志》：楓橋在蘇州府西七里。" },
    { text: "張繼詩：夜半鐘聲到客船。暖語一作軟語。" },
    { text: "李白詩：翠鄉迷不返。" }
  ], source_pages: [21], evidence_refs: ["p21:pp-ocrv6:a"] }] });
const placedBundles = () => [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6", regions: [
  { evidence_id: "p21:pp-ocrv6:a", role: "main", text: "月鐘霜瓦凍鴉啼夢裏楓橋却向西暖語未終天忽曉不堪空作翠鄉迷" },
  { evidence_id: "p21:pp-ocrv6:n1", role: "note", text: "一統志楓橋在蘇州府西七里", after: "p21:pp-ocrv6:a", offset: 11 },
  { evidence_id: "p21:pp-ocrv6:n3", role: "note", text: "李白詩翠鄉迷不返", after: "p21:pp-ocrv6:a", offset: 28 }
] }] }];
const mergeAll = (data, pageBundles) => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(data, pageBundles), 21, 21);
  return document.entries[0].notes;
};

test("page-faithful fallback: an unplaced note between placed ones goes to the end of the sentence it quotes", () => {
  const notes = mergeAll(fourNotes(), placedBundles());
  assert.deepEqual(notes[0].layout_position, { field: "lines", line: 2, offset: 4 });
  assert.deepEqual(notes[1].position, { field: "lines", line: 3, offset: 7 }, "quotes 暖語, between line 2 and line 4");
  assert.deepEqual(notes[1].layout_position, notes[1].position);
  assert.equal(notes[1].layout_fallback, "sentence_end");
  assert.equal(notes[0].layout_fallback, undefined, "a located note is not a fallback");
});

test("page-faithful fallback: a weak layout match still tells the sentence, so the mark goes to its end", () => {
  const data = fourNotes();
  data.entries[0].notes = [{ text: "《一統志》：楓橋在蘇州府城西七里，今名楓關，唐張繼泊此。" }];
  const notes = mergeAll(data, placedBundles());
  assert.deepEqual(notes[0].position, { field: "lines", line: 2, offset: 7 });
  assert.equal(notes[0].layout_fallback, "sentence_end");
});

test("page-faithful fallback: with no clue at all the mark goes to the poem end and says so", () => {
  const note = merge(payload({ text: "完全不同的注文內容" }));
  assert.deepEqual(note.layout_position, { field: "lines", line: 4, offset: 7 });
  assert.equal(note.layout_fallback, "poem_end");
});

test("page-faithful fallback: a title note the model placed is left where the model put it", () => {
  const data = payload({ text: "題下注：作於某年。", position: { field: "title", offset: 0 } });
  data.entries[0].title = "楓橋";
  data.entries[0].notes[0].position = { field: "title", offset: 2 };
  const note = mergeAll(data, bundles())[0];
  assert.deepEqual(note.position, { field: "title", offset: 2 });
  assert.equal(note.layout_fallback, undefined);
});

test("page-faithful fallback: without layout evidence (legacy mode) nothing is invented", () => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, payload({ position: { field: "lines", line: 2, offset: 4 } }), 21, 21);
  const note = document.entries[0].notes[0];
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 4 });
  assert.equal(note.layout_position, undefined);
  assert.equal(note.layout_fallback, undefined);
});
