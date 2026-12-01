import assert from "node:assert/strict";
import test from "node:test";

// Glossed-word placement is an opt-in extra since 2026-12-02.
process.env.OLDBOOK_GLOSSED_NOTES = "1";
import { attachLayoutPositions, ebookPromptRules, emptyEbook, mergeGenerated } from "../src/ebook-store.mjs";

// R4.3: in lines mode the model names the glossed word (notes[].anchor) and
// the program places the mark; the model's own offsets are not used, because
// models miscount characters.
const bundles = () => [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6", regions: [
  { evidence_id: "p21:pp-ocrv6:a", role: "main", text: "月鐘霜瓦凍鴉啼夢裏楓橋却向西" },
  { evidence_id: "p21:pp-ocrv6:n", role: "note", text: "一統志楓橋在蘇州府西七里", after: "p21:pp-ocrv6:a", offset: 14,
    term: "楓橋", term_after: "p21:pp-ocrv6:a", term_offset: 11 }
] }] }];
const payload = note => ({ entries: [{ action: "create", kind: "poem", title: "", form: "七絕",
  lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。", "暖語未終天忽曉，", "不堪空作翠鄉迷。"],
  notes: [{ text: "《一統志》：楓橋在蘇州府西七里。", ...note }], source_pages: [21], evidence_refs: ["p21:pp-ocrv6:a"] }] });
const merge = (data, pageBundles = bundles()) => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(data, pageBundles), 21, 21);
  return document.entries[0].notes[0];
};

test("anchor word: the mark goes right after the word the model names", () => {
  const note = merge(payload({ anchor: "夢裏" }));
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 2 });
});

test("anchor word: a miscounted model offset is ignored when the page position is known", () => {
  const note = merge(payload({ position: { field: "lines", line: 2, offset: 1 } }));
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 4 }, "the program's candidate word wins");
});

test("anchor word: the word is searched in the page line first, then in earlier lines", () => {
  const note = merge(payload({ anchor: "凍鴉" }));
  assert.deepEqual(note.position, { field: "lines", line: 1, offset: 6 });
});

test("anchor word: a word that is not in the poem falls back to the program's position", () => {
  const note = merge(payload({ anchor: "寒山寺" }));
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 4 });
});

test("anchor word: an empty anchor without a candidate word goes to the sentence end", () => {
  const pageBundles = bundles();
  delete pageBundles[0].results[0].regions[1].term;
  const note = merge(payload({ anchor: "" }), pageBundles);
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 7 });
});

test("anchor word: without a page position the model's offset is still used (legacy mode)", () => {
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, payload({ position: { field: "lines", line: 2, offset: 1 } }), 21, 21);
  assert.deepEqual(document.entries[0].notes[0].position, { field: "lines", line: 2, offset: 1 });
});

test("anchor word: with the glossed-word option the lines-mode rule asks for the glossed word as text, not for an offset", () => {
  const rules = ebookPromptRules("[21]", { layout_mode: "lines", glossed_notes: true }).join("\n");
  assert.match(rules, /anchor/);
  assert.match(rules, /不必输出 position|无需输出 position|不要输出 position/);
});
