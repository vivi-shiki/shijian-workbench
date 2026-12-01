import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { attachLayoutPositions, ebookPromptRules, emptyEbook, layoutPageEvidence, mergeGenerated } from "../src/ebook-store.mjs";

const region = (id, x, y, w, h, text) => ({ id, bbox: [x, y, w, h], edited_text: text, confidence: 0.99 });
// Column 1: a main line, then a note pair; column 2: a main line, then a note pair.
function page(noteA = ["一統志楓橋在", "蘇州府西七里"], mainB = "暖語未終天忽曉", noteB = ["漢武故事", "青鳥王母"]) {
  return { page_number: 21, width: 1364, height: 2060, regions: [
    region("m1", 1075, 270, 110, 1000, "月鐘霜瓦凍鴉啼夢裏楓橋却向西"),
    region("n1R", 1121, 1280, 70, 400, noteA[0]), region("n1L", 1066, 1282, 64, 400, noteA[1]),
    region("m2", 955, 270, 110, 500, mainB),
    region("n2R", 1001, 780, 70, 300, noteB[0]), region("n2L", 946, 782, 64, 300, noteB[1])
  ] };
}

test("candidate term: a stretch of two or more characters the note shares with the main text", () => {
  const layout = buildPageLayout(page());
  const [first] = layout.notes;
  assert.deepEqual(first.candidate_term, { line_id: "p021:m1", term: "楓橋", offset: 11 });
});

test("candidate term: notes sharing fewer than two characters get none", () => {
  const layout = buildPageLayout(page());
  assert.equal(layout.notes[1].candidate_term, null);
});

test("candidate term: equal lengths prefer the word the note names first", () => {
  const layout = buildPageLayout(page(undefined, "王母青鳥來"));
  assert.deepEqual(layout.notes[1].candidate_term, { line_id: "p021:m2", term: "青鳥", offset: 4 });
});

test("candidate term: when a note names several words, the one it names first wins, even if shorter", () => {
  const layout = buildPageLayout(page(["向西事見蘇州", "府志楓橋却"]));
  assert.deepEqual(layout.notes[0].candidate_term, { line_id: "p021:m1", term: "向西", offset: 14 });
});

test("candidate term: the search also looks forward to the next note", () => {
  const layout = buildPageLayout(page(["元稹詩天忽", "曉燕引雛"]));
  assert.deepEqual(layout.notes[0].candidate_term, { line_id: "p021:m2", term: "天忽曉", offset: 7 });
});

test("candidate term: text before the previous note is out of reach", () => {
  const layout = buildPageLayout(page(undefined, "暖語未終天忽曉", ["又見楓橋", "在西"]));
  assert.equal(layout.notes[1].candidate_term, null);
});

test("candidate term reaches the model with the note, as a hint", () => {
  const p = page();
  const note = layoutPageEvidence(buildPageLayout(p), p, "pp-ocrv6").regions.find(item => item.role === "note");
  assert.equal(note.term, "楓橋");
  assert.equal(note.term_after, "p21:pp-ocrv6:m1");
  assert.equal(note.term_offset, 11);
  assert.match(ebookPromptRules("[21]", { layout_mode: "lines", glossed_notes: true }).join("\n"), /term[^。]*候选/);
});

test("glossed option: an invalid model position falls back to the candidate term before the sentence end", () => {
  const previous = process.env.OLDBOOK_GLOSSED_NOTES;
  process.env.OLDBOOK_GLOSSED_NOTES = "1";
  try {
  const p = page();
  const bundles = [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6",
    ...layoutPageEvidence(buildPageLayout(p), p, "pp-ocrv6") }] }];
  const payload = { entries: [{ action: "create", kind: "poem", form: "七絕", title: "",
    lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。"],
    notes: [{ position: { field: "lines", line: 7, offset: 1 }, text: "《一統志》：楓橋在蘇州府西七里。" }],
    source_pages: [21], evidence_refs: ["p21:pp-ocrv6:m1"] }] };
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(payload, bundles), 21, 21);
  const [note] = document.entries[0].notes;
  assert.deepEqual(note.position, { field: "lines", line: 2, offset: 4 });
  assert.deepEqual(note.layout_position, { field: "lines", line: 2, offset: 7 });
  } finally {
    if (previous === undefined) delete process.env.OLDBOOK_GLOSSED_NOTES; else process.env.OLDBOOK_GLOSSED_NOTES = previous;
  }
});

test("page-faithful default: an invalid model position gives way to the printed position", () => {
  const p = page();
  const bundles = [{ page_number: 21, context_only: false, results: [{ result_id: "pp-ocrv6",
    ...layoutPageEvidence(buildPageLayout(p), p, "pp-ocrv6") }] }];
  const payload = { entries: [{ action: "create", kind: "poem", form: "七絕", title: "",
    lines: ["月鐘霜瓦凍鴉啼，", "夢裏楓橋却向西。"],
    notes: [{ position: { field: "lines", line: 7, offset: 1 }, text: "《一統志》：楓橋在蘇州府西七里。" }],
    source_pages: [21], evidence_refs: ["p21:pp-ocrv6:m1"] }] };
  const document = emptyEbook({ id: "b", title: "B", results: [{ page_count: 30 }] });
  mergeGenerated(document, attachLayoutPositions(payload, bundles), 21, 21);
  assert.deepEqual(document.entries[0].notes[0].position, { field: "lines", line: 2, offset: 7 });
});

test("一作 exception: an explicit variant note anchors on its lemma, even a single character", () => {
  const layout = buildPageLayout(page(["“鴉”一作", "“鴨”"]));
  assert.deepEqual(layout.notes[0].candidate_term, { line_id: "p021:m1", term: "鴉", offset: 6, basis: "variant" });
});

test("一作 exception: an implicit variant note keeps its page position, which follows the varied words", () => {
  const layout = buildPageLayout(page(["一作", "西樓"]));
  const [note] = layout.notes;
  assert.deepEqual(note.candidate_term, { line_id: "p021:m1", term: null, offset: note.anchor_offset, basis: "variant" });
});

test("一作 exception is stated in the lines-mode rule", () => {
  assert.match(ebookPromptRules("[21]", { layout_mode: "lines", glossed_notes: true }).join("\n"), /一作[^。]*单字|一作[^。]*一个字/);
});
