import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const sourceIds = (layout, lineIds) => lineIds.map(id => layout.lines.find(line => line.line_id === id).source_region_id);
const lineOf = (layout, id) => layout.lines.find(line => line.line_id === id)?.source_region_id ?? null;

test("R2.3 side-by-side small lines form one note read right column first", () => {
  const layout = buildPageLayout(syntheticPage());
  const note = layout.notes.find(item => sourceIds(layout, item.line_ids).includes("r-nD-R"));
  assert.deepEqual(sourceIds(layout, note.line_ids), ["r-nD-R", "r-nD-L"]);
  assert.equal(note.text, "戊戊己己");
});

test("R2.3 a note that runs off the bottom continues at the top of the next column", () => {
  const layout = buildPageLayout(syntheticPage());
  const note = layout.notes[0];
  assert.deepEqual(sourceIds(layout, note.line_ids), ["r-nA-R", "r-nA-L", "r-nB-R", "r-nB-L"]);
  assert.equal(note.text, "甲甲甲甲乙乙乙乙丙丙丙丙丁丁丁丁");
  assert.equal(note.cross_column, true);
  assert.equal(layout.notes.length, 2);
});

test("R2.3 each note is anchored to the main line above it with a computed character offset", () => {
  const layout = buildPageLayout(syntheticPage());
  assert.equal(lineOf(layout, layout.notes[0].anchor_line_id), "r-A");
  assert.equal(layout.notes[0].anchor_offset, 7, "seven large characters stand above the note");
  assert.equal(lineOf(layout, layout.notes[1].anchor_line_id), "r-D");
  assert.equal(layout.notes[1].anchor_offset, 2);
});

test("R2.3 the offset never exceeds the anchor line length", () => {
  const page = syntheticPage();
  for (const region of page.regions.filter(item => item.id.startsWith("r-nD"))) region.bbox[1] = 900;
  page.regions = page.regions.filter(region => region.id !== "r-E");
  const layout = buildPageLayout(page);
  const note = layout.notes.find(item => sourceIds(layout, item.line_ids).includes("r-nD-R"));
  assert.equal(note.anchor_offset, 2);
});

test("R2.3 a note at the very start of a page continues from the previous page", () => {
  const page = syntheticPage();
  page.regions = page.regions.filter(region => region.id !== "r-A");
  const layout = buildPageLayout(page);
  assert.equal(layout.notes[0].anchor_line_id, null);
  assert.equal(layout.notes[0].anchor_offset, null);
  assert.equal(layout.notes[0].continues_from_previous_page, true);
});

test("R2.3 every note line is listed exactly once and main lines never are", () => {
  const layout = buildPageLayout(syntheticPage());
  const listed = layout.notes.flatMap(note => note.line_ids);
  assert.equal(new Set(listed).size, listed.length);
  for (const id of listed) assert.equal(layout.lines.find(line => line.line_id === id).zone, "InterlinearNoteZone");
});

// R8.3 (Vivi, 2026-12-02 09:15): the OCR box of a main column often reaches a
// little below its last character, so a note printed right after the column
// starts inside that box. Found on p17, p22 and p39: offset one short.
test("R8.3 a note starting within the last character cell of its column follows the whole column", () => {
  const nudge = y => { const page = syntheticPage(); for (const region of page.regions.filter(item => item.id.startsWith("r-nA"))) region.bbox[1] = y; return buildPageLayout(page).notes[0].anchor_offset; };
  assert.equal(nudge(719), 7, "0.65 of a character into the box: after the seventh character");
  assert.equal(nudge(659), 6, "1.5 characters into the box: a character of the column still follows");
});
