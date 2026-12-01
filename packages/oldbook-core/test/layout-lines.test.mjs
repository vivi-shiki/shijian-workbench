import assert from "node:assert/strict";
import test from "node:test";
import { buildPageLayout, LAYOUT_VERSION } from "../src/layout-lines.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

const byId = layout => new Map(layout.lines.map(line => [line.source_region_id, line]));

test("R2.1 every OCR line becomes a layout line with the required fields", () => {
  const layout = buildPageLayout(syntheticPage());
  assert.equal(layout.page_number, 30);
  assert.equal(layout.layout_version, LAYOUT_VERSION);
  assert.equal(layout.lines.length, 13);
  for (const line of layout.lines) {
    for (const key of ["line_id", "bbox", "col", "size", "zone", "text", "conf", "source_region_id"]) {
      assert.ok(key in line, `${line.source_region_id} misses ${key}`);
    }
  }
  assert.equal(byId(layout).get("r-A").text, "一二三四五六七");
  assert.equal(byId(layout).get("r-A").conf, 0.99);
});

test("R2.1 columns are numbered from right to left on the main-column grid", () => {
  const lines = byId(buildPageLayout(syntheticPage()));
  assert.equal(lines.get("r-A").col, 1);
  assert.equal(lines.get("r-nA-R").col, 1, "note pair under A sits in A's column");
  assert.equal(lines.get("r-nA-L").col, 1);
  assert.equal(lines.get("r-nB-R").col, 2, "notes at the top of the next column belong to that column");
  assert.equal(lines.get("r-nB-L").col, 2);
  assert.equal(lines.get("r-B").col, 2);
  assert.equal(lines.get("r-C").col, 3);
  assert.equal(lines.get("r-D").col, 4);
  assert.equal(lines.get("r-E").col, 4);
});

test("R2.1 page-edge strips are 版心 and low-confidence fragments are noise", () => {
  const lines = byId(buildPageLayout(syntheticPage()));
  assert.equal(lines.get("r-banxin").zone, "BanxinZone");
  assert.equal(lines.get("r-banxin").col, null);
  assert.equal(lines.get("r-noise").zone, "NoiseZone");
});

test("R2.1 large lines are MainZone and the reading order skips 版心 and noise", () => {
  const layout = buildPageLayout(syntheticPage());
  const lines = byId(layout);
  assert.equal(lines.get("r-A").zone, "MainZone");
  assert.equal(lines.get("r-nA-R").zone, "InterlinearNoteZone");
  const order = layout.reading_order.map(id => layout.lines.find(line => line.line_id === id).source_region_id);
  assert.deepEqual(order.filter(id => ["r-A", "r-B", "r-C", "r-D", "r-E"].includes(id)), ["r-A", "r-B", "r-C", "r-D", "r-E"]);
  assert.ok(!order.includes("r-banxin"));
  assert.ok(!order.includes("r-noise"));
});

test("R2.1 layout is deterministic and does not mutate the OCR page", () => {
  const page = syntheticPage();
  const snapshot = structuredClone(page);
  assert.deepEqual(buildPageLayout(page), buildPageLayout(page));
  assert.deepEqual(page, snapshot);
});

test("R2.1 a page without regions gives an empty layout", () => {
  const layout = buildPageLayout({ page_number: 1, width: 1000, height: 1500, regions: [] });
  assert.deepEqual(layout.lines, []);
  assert.deepEqual(layout.reading_order, []);
});
