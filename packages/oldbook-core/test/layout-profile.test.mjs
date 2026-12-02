import assert from "node:assert/strict";
import test from "node:test";
import { buildBookLayout, buildPageLayout, DEFAULT_LAYOUT_PROFILE, resolveLayoutProfile } from "../src/layout-lines.mjs";
import { syntheticPage } from "./fixtures/layout-page.mjs";

// R9.1 (layout split plan, step A, Vivi 2026-12-02): every geometric threshold
// of the layout layer lives in one profile object. The default profile is the
// values used so far, so layouts do not change.

test("R9.1 the default profile holds the layout thresholds used so far", () => {
  assert.equal(DEFAULT_LAYOUT_PROFILE.banxin_edge_ratio, 0.05);
  assert.equal(DEFAULT_LAYOUT_PROFILE.noise_confidence, 0.3);
  assert.equal(DEFAULT_LAYOUT_PROFILE.stamp_aspect, 0.8);
  assert.equal(DEFAULT_LAYOUT_PROFILE.min_size_ratio, 1.25);
  assert.equal(DEFAULT_LAYOUT_PROFILE.mixed_width_ratio, 2.2);
  assert.equal(DEFAULT_LAYOUT_PROFILE.last_cell_overlap, 0.75);
  assert.equal(DEFAULT_LAYOUT_PROFILE.min_term_length, 2);
  assert.ok(Object.isFrozen(DEFAULT_LAYOUT_PROFILE));
});

test("R9.1 a layout built with the default profile equals the layout built without one", () => {
  const page = syntheticPage();
  assert.deepEqual(buildPageLayout(page, { profile: DEFAULT_LAYOUT_PROFILE }), buildPageLayout(page));
  assert.deepEqual(buildBookLayout([page], { profile: {} }), buildBookLayout([page]));
});

test("R9.1 a profile value changes the layout: a wider 版心 margin moves edge lines out of the text", () => {
  const page = syntheticPage();
  const plain = buildPageLayout(page);
  const wide = buildPageLayout(page, { profile: { banxin_edge_ratio: 0.45 } });
  const zones = layout => layout.lines.filter(line => line.zone === "BanxinZone").length;
  assert.ok(zones(wide) > zones(plain));
});

test("R9.1 a profile is checked: unknown keys and non-numbers are refused, not ignored", () => {
  assert.throws(() => resolveLayoutProfile({ banxin_edge: 0.1 }), /banxin_edge/);
  assert.throws(() => resolveLayoutProfile({ min_size_ratio: "1.3" }), /min_size_ratio/);
  assert.deepEqual(resolveLayoutProfile({ min_size_ratio: 1.4 }), { ...DEFAULT_LAYOUT_PROFILE, min_size_ratio: 1.4 });
  assert.deepEqual(resolveLayoutProfile(), { ...DEFAULT_LAYOUT_PROFILE });
});
