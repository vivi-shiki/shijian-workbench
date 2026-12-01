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
