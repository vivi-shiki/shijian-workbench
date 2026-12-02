import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { layoutPageEvidence } from "../src/ebook-store.mjs";
import { splitCountedSeries } from "../src/series-structure.mjs";

// R12 (Vivi, 2026-12-02 16:01): series of poems belong to the layout layer.
// A title column is short, set two or three characters down from the top of
// the text block, with nothing above it in its column (p17 「無題」, p19
// 「催粧詩六首」, p40 「效元相體」, year headings 「乙卯年」).
const region = (id, x, y, w, h, text) => ({ id, kind: "main", direction: "vertical", bbox: [x, y, w, h], raw_text: text, edited_text: text, confidence: 0.99 });
const page = () => ({ page_number: 19, width: 1364, height: 2060, regions: [
  region("v1", 1150, 260, 110, 490, "一二三四五六七"),
  region("t1", 1030, 400, 105, 300, "催粧詩六首"),
  region("v2", 910, 260, 110, 490, "八九十甲乙丙丁"),
  region("nR", 820, 262, 70, 140, "戊戊"),
  region("nL", 760, 262, 65, 140, "己己"),
  region("v3", 790, 420, 110, 490, "天地玄黃宇宙洪"),
  region("v4", 670, 260, 110, 910, "子丑寅卯辰巳午未申酉戌亥子")
] });

test("layout series: a short column set down from the top with nothing above it is a title", () => {
  const layout = buildPageLayout(page());
  const role = id => layout.lines.find(line => line.source_region_id === id).role;
  assert.equal(role("t1"), "title");
  assert.equal(role("v1"), undefined);
  assert.equal(role("v3"), undefined, "a verse column under a note is not a title");
  assert.equal(role("v4"), undefined);
});

test("layout series: the model is told which columns are titles", () => {
  const layout = buildPageLayout(page());
  const evidence = layoutPageEvidence(layout, page(), "pp-ocrv6");
  assert.equal(evidence.regions.find(item => item.text === "催粧詩六首").role, "title");
  assert.equal(evidence.regions.find(item => item.text === "一二三四五六七").role, "main");
});

// A series title that says how many poems it has (「六首」) fixes the split:
// an entry holding all of them is cut into that many poems, notes going with
// their lines.
const merged = () => ({ entries: [{ kind: "poem", form: "七絕", title: "催粧詩六首", series: null, source_pages: [19, 20, 21],
  lines: Array.from({ length: 24 }, (_, index) => `第${index + 1}句七字成。`),
  notes: [{ text: "注一", position: { field: "lines", line: 1, offset: 7 }, layout_position: { field: "lines", line: 1, offset: 7 } },
    { text: "注六", position: { field: "lines", line: 6, offset: 3 }, layout_position: { field: "lines", line: 6, offset: 3 } },
    { text: "題注", position: { field: "title", offset: 5 } }] }] });

test("layout series: a counted series in one entry is split into its poems with their notes", () => {
  const out = splitCountedSeries(merged());
  assert.equal(out.entries.length, 6);
  assert.deepEqual(out.entries.map(entry => entry.series), Array.from({ length: 6 }, (_, index) => ({ title: "催粧詩六首", index: index + 1, total: 6 })));
  assert.ok(out.entries.every(entry => entry.lines.length === 4 && entry.title === ""));
  assert.deepEqual(out.entries[1].notes.map(note => [note.text, note.position.line, note.layout_position.line]), [["注六", 2, 2]]);
  assert.deepEqual(out.entries[0].notes.map(note => note.text), ["題注", "注一"].filter(text => out.entries[0].notes.some(note => note.text === text)));
  assert.equal(out.entries[0].notes.find(note => note.text === "題注").position.field, "series");
});

test("layout series: an entry whose line count does not divide by the count is left alone", () => {
  const data = merged();
  data.entries[0].lines.pop();
  assert.equal(splitCountedSeries(data).entries.length, 1);
});

test("layout series: an uncounted series is left alone", () => {
  const data = merged();
  data.entries[0].title = "無題";
  assert.equal(splitCountedSeries(data).entries.length, 1);
});
