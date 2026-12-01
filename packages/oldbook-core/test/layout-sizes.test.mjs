import assert from "node:assert/strict";
import test from "node:test";
import { buildBookLayout, buildPageLayout } from "../src/layout-lines.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const column = (id, x, w, text = "正文正文正文") => ({ id, bbox: [x, 260, w, 1600], edited_text: text, confidence: 0.99 });
const proseOnly = (pageNumber = 9) => ({
  page_number: pageNumber, width: 1362, height: 2060,
  regions: [column("a", 1170, 107), column("b", 1050, 112), column("c", 930, 114), column("d", 810, 105), column("e", 690, 117)]
});
const sizeOf = (layout, id) => layout.lines.find(line => line.source_region_id === id).size;

test("R2.2 main and note widths are split per page", () => {
  const layout = buildPageLayout(syntheticPage());
  assert.equal(layout.size_uncertain, false);
  assert.equal(sizeOf(layout, "r-A"), "large");
  assert.equal(sizeOf(layout, "r-nB-L"), "small", "an 82 px note is still small next to 110 px main lines");
  assert.ok(layout.size_threshold > 82 && layout.size_threshold < 107);
});

test("R2.2 the split adapts to the scan size of each volume", () => {
  const page = syntheticPage();
  for (const region of page.regions) region.bbox = region.bbox.map(value => Math.round(value * 1.5));
  page.width = Math.round(page.width * 1.5);
  const layout = buildPageLayout(page);
  assert.equal(sizeOf(layout, "r-A"), "large");
  assert.equal(sizeOf(layout, "r-nA-L"), "small");
});

test("R2.2 a page whose widths do not form two groups is marked uncertain, not forced", () => {
  const layout = buildPageLayout(proseOnly());
  assert.equal(layout.size_uncertain, true);
  assert.ok(layout.lines.every(line => line.size === null));
});

test("R2.2 uncertain pages fall back to the book-level main and note widths", () => {
  const [poemPage, prosePage] = buildBookLayout([syntheticPage(), proseOnly()]);
  assert.equal(poemPage.size_uncertain, false);
  assert.equal(prosePage.size_uncertain, true);
  assert.equal(prosePage.size_source, "book");
  assert.ok(prosePage.lines.every(line => line.size === "large"));
  assert.ok(prosePage.lines.every(line => line.zone === "MainZone"));
});

test("R2.2 block-level OCR regions are mixed and only serve as text reference", () => {
  const layout = buildPageLayout(syntheticPage(), { blockLevel: true });
  assert.ok(layout.lines.filter(line => !["BanxinZone", "NoiseZone"].includes(line.zone)).every(line => line.size === "mixed"));
});

test("R2.2 a merged block much wider than a main line is mixed", () => {
  const page = syntheticPage();
  page.regions.push(column("r-block", 380, 300, "合併區塊合併區塊"));
  assert.equal(sizeOf(buildPageLayout(page), "r-block"), "mixed");
  assert.equal(sizeOf(buildPageLayout(page), "r-A"), "large");
});

test("R2.2 digits, Latin fragments and horizontal library stamps never enter the size split", () => {
  const page = proseOnly(13);
  page.regions[0].bbox[2] = 100;
  page.regions.push(
    { id: "digits", bbox: [563, 1979, 192, 44], edited_text: "003890", confidence: 1 },
    { id: "latin", bbox: [575, 829, 186, 363], edited_text: "ODK", confidence: 0.63 },
    { id: "stamp", bbox: [536, 1873, 229, 43], edited_text: "圖書館藏", confidence: 1 }
  );
  const layout = buildPageLayout(page);
  for (const id of ["digits", "latin", "stamp"]) {
    assert.equal(layout.lines.find(line => line.source_region_id === id).zone, "NoiseZone", id);
  }
  assert.equal(layout.size_uncertain, true, "real main lines alone do not form two groups");
});
