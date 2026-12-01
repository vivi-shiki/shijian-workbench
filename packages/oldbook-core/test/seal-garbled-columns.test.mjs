import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout } from "../src/layout-lines.mjs";
import { isGarbledLine, repairPageLayout } from "../src/ocr-repair.mjs";
import { findMissingMainText, findUnreadableColumns, layoutMainLines } from "../src/completeness.mjs";
import { ebookPromptRules, layoutPageEvidence } from "../src/ebook-store.mjs";

// A page modelled on 疑雨集注 p40: a faint library seal sits under one main
// column, and the line-level OCR turns that column into confident-looking
// garbage (low confidence, simplified characters the print never uses).
const region = (id, x, y, w, h, text, confidence = 0.99) => ({
  id, bbox: [x, y, w, h], edited_text: text, raw_text: text, confidence
});
const sealedPage = () => ({
  page_number: 40, width: 1362, height: 2060,
  regions: [
    region("a", 1100, 260, 106, 505, "春風吹又生野火"),
    region("b", 980, 260, 108, 505, "房海钢念贸", 0.24),
    region("c", 860, 260, 110, 360, "離離原上草"),
    region("n1", 905, 640, 66, 300, "某書某語"),
    region("n2", 850, 640, 64, 300, "又一句子"),
    region("e", 740, 260, 104, 505, "一歲一枯榮又生")
  ]
});
const vlPage = text => ({ page_number: 40, regions: [{ id: "vl-1", bbox: [700, 250, 520, 1700], edited_text: text }] });
const READ = "春風吹又生野火\n帳裏空垂蠲忿犀\n離離原上草\n某書某語又一句子\n斷紅\n一歲一枯榮又生";
const lineOf = (layout, id) => layout.lines.find(line => line.source_region_id === id);

test("seal: a main column with low confidence or simplified characters is unreliable OCR", () => {
  const layout = buildPageLayout(sealedPage());
  assert.equal(isGarbledLine(lineOf(layout, "b")), true, "confidence 0.24");
  assert.equal(isGarbledLine({ ...lineOf(layout, "a"), text: "前品海安堂务" }), true, "务 never occurs in this print");
  assert.equal(isGarbledLine(lineOf(layout, "a")), false);
  assert.equal(isGarbledLine(lineOf(layout, "n1")), false, "notes are not repaired as main text");
});

test("seal: the garbled column takes the second OCR's reading between its aligned neighbours", () => {
  const { layout, repairs } = repairPageLayout(buildPageLayout(sealedPage()), vlPage(READ));
  const repaired = lineOf(layout, "b");
  assert.equal(repaired.text, "帳裏空垂蠲忿犀");
  assert.equal(repaired.ocr_text, "房海钢念贸");
  assert.equal(repaired.text_source, "reference");
  assert.deepEqual(repairs.map(item => [item.status, item.text]), [["replaced", "帳裏空垂蠲忿犀"]]);
});

test("seal: when the second OCR has nothing there the column is marked unreadable, not dropped", () => {
  const { layout, repairs } = repairPageLayout(buildPageLayout(sealedPage()),
    vlPage("春風吹又生野火\n離離原上草\n某書某語又一句子\n一歲一枯榮又生"));
  assert.equal(lineOf(layout, "b").unreadable, true);
  assert.equal(repairs[0].status, "unreadable");
});

test("seal: text only the second OCR read, between aligned lines, is kept as unplaced text", () => {
  const { layout } = repairPageLayout(buildPageLayout(sealedPage()), vlPage(READ));
  assert.deepEqual(layout.unplaced.map(item => item.text), ["斷紅"]);
  assert.equal(layout.unplaced[0].after_line_id, lineOf(layout, "n2").line_id, "after the note, read right half then left half");
});

test("seal: completeness checks a repaired column by its repaired text", () => {
  const { layout } = repairPageLayout(buildPageLayout(sealedPage()), vlPage(READ));
  const mainLinesByPage = new Map([[40, layoutMainLines(layout)]]);
  const missing = findMissingMainText({ pages: [40], mainLinesByPage,
    outputText: "春風吹又生，野火。離離原上草。一歲一枯榮又生。" });
  assert.deepEqual(missing[0].missing.map(item => item.text), ["帳裏空垂蠲忿犀"]);
  assert.equal(findMissingMainText({ pages: [40], mainLinesByPage,
    outputText: "春風吹又生野火帳裏空垂蠲忿犀離離原上草一歲一枯榮又生" }).length, 0);
});

test("seal: an unreadable column is reported for review instead of silently ignored", () => {
  const { layout } = repairPageLayout(buildPageLayout(sealedPage()), vlPage("春風吹又生野火\n離離原上草\n一歲一枯榮又生"));
  const [diagnostic] = findUnreadableColumns({ pages: [40], mainLinesByPage: new Map([[40, layoutMainLines(layout)]]) });
  assert.equal(diagnostic.code, "ocr_unreadable_column");
  assert.deepEqual(diagnostic.source_pages, [40]);
});

test("seal: the model sees the repaired text, where it came from, and the unplaced text", () => {
  const page = sealedPage();
  const { layout } = repairPageLayout(buildPageLayout(page), vlPage(READ));
  const regions = layoutPageEvidence(layout, page, "pp-ocrv6").regions;
  const repaired = regions.find(item => item.text === "帳裏空垂蠲忿犀");
  assert.equal(repaired.role, "main");
  assert.equal(repaired.ocr_source, "reference");
  assert.ok(regions.some(item => item.role === "unplaced" && item.text === "斷紅"));
  assert.ok(ebookPromptRules("40", { layout_mode: "lines" }).some(rule => rule.includes("role=unplaced")));
});

// p35: the left half of a double-line note was printed a little larger and
// landed on the main-text side of the width split.
test("layout: a narrow 'main' block flush beside a note of the same height is the note's other half", () => {
  const page = {
    page_number: 35, width: 1362, height: 2060,
    regions: [
      region("m1", 1152, 255, 103, 301, "喉說太清"),
      region("nR", 1186, 546, 80, 1409, "北史梁宗室傳蕭韶太清初為舍人城陷奉詔西奔"),
      region("nL", 1127, 548, 91, 1407, "及至江陵人士多往尋覓令韶說城內事韶不能人"),
      region("m2", 1000, 260, 112, 1000, "花顏玉帶擁高城迢遞情人到楚荆"),
      region("m3", 880, 260, 108, 1000, "此日清油開別榻不知傳酒屬何人"),
      region("n3", 900, 1270, 68, 400, "一作是"), region("n4", 835, 1270, 62, 400, "自注蕭韶"),
      region("m4", 760, 260, 110, 1000, "倚樹臨樓卧酒鑪清狂判得費工夫"),
      region("n5", 780, 1270, 70, 400, "史記集解"), region("n6", 715, 1270, 64, 400, "鑪酒肆也")
    ]
  };
  const layout = buildPageLayout(page);
  assert.equal(lineOf(layout, "nL").zone, "InterlinearNoteZone");
  assert.equal(lineOf(layout, "m2").zone, "MainZone");
  const note = layout.notes.find(item => item.line_ids.includes(lineOf(layout, "nR").line_id));
  assert.ok(note.line_ids.includes(lineOf(layout, "nL").line_id), "both halves form one note");
});
