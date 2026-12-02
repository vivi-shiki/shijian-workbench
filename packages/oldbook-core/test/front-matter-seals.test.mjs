import assert from "node:assert/strict";
import test from "node:test";
import { isSealReading, repairPageLayout } from "../src/ocr-repair.mjs";
import { isNonTextPage } from "../src/ebook-store.mjs";

// R8.2 (Vivi, 2026-12-02 09:15): seals and library stamps on the front pages
// do not reach the main text or the titles. p3: the block-level OCR read the
// big seal as 「罡罡/三雨/羅羅/山王」 and the seal repair copied it into the
// text. p16: a library card scanned sideways put 「易同集記」 into a title.
const page3 = { page_number: 3, width: 1362, height: 2079 };

test("front-matter seals: two characters per column over a tall block is a seal reading, a large title is not", () => {
  assert.equal(isSealReading({ bbox: [375, 336, 480, 1625], raw_text: "罡罡\n三雨\n羅羅\n山王" }, page3), true);
  assert.equal(isSealReading({ bbox: [953, 327, 151, 1117], raw_text: "常熟丁秉衡先生註" }, page3), false);
  assert.equal(isSealReading({ bbox: [6, 254, 419, 1702], raw_text: "弄玉當年未嫁時\n列仙傳簫史者秦穆公時人善吹簫穆公女" }, page3), false);
});

test("front-matter seals: the seal repair does not copy a seal reading into the text", () => {
  const layout = { page_number: 3, lines: [
    { line_id: "a", zone: "MainZone", text: "市民市生吉", conf: 0.36, bbox: [914, 309, 225, 1154] },
    { line_id: "b", zone: "MainZone", text: "常熟丁秉衡先生註", conf: 0.99, bbox: [953, 327, 151, 1117] }
  ], reading_order: ["b", "a"], notes: [] };
  const reference = { ...page3, regions: [
    { bbox: [953, 327, 151, 1117], raw_text: "常熟丁秉衡先生註" },
    { bbox: [375, 336, 480, 1625], raw_text: "罡罡\n三雨\n羅羅\n山王" }
  ] };
  const { layout: repaired } = repairPageLayout(layout, reference);
  assert.doesNotMatch(repaired.lines.map(line => line.text).join(""), /罡|羅羅|山王/);
});

test("front-matter seals: a page scanned sideways (wider than tall) is not a text page of a vertical book", () => {
  assert.equal(isNonTextPage({ width: 2060, height: 1366 }), true);
  assert.equal(isNonTextPage({ width: 1362, height: 2079 }), false);
  assert.equal(isNonTextPage({}), false);
});

test("front-matter seals: the block-level OCR's seal reading is not shown to the model either", async () => {
  const { withoutSealReadings } = await import("../src/ebook-store.mjs");
  const page = { ...page3, regions: [{ bbox: [953, 327, 151, 1117], raw_text: "常熟丁秉衡先生註" }, { bbox: [375, 336, 480, 1625], raw_text: "罡罡\n三雨\n羅羅\n山王" }] };
  assert.deepEqual(withoutSealReadings(page).regions.map(region => region.raw_text), ["常熟丁秉衡先生註"]);
});
