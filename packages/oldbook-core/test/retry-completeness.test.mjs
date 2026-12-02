import assert from "node:assert/strict";
import test from "node:test";
import { findEmptyTargetPages } from "../src/completeness.mjs";
import { pickBetterAttempt, staleEntryIds } from "../src/ebook-store.mjs";

// R10 (paid run lines-v4, 2026-12-02): pages 18–20 and 22 vanished although the
// completeness check had reported them.

test("R10.1 an attempt that skipped the completeness check never wins over one that ran it", () => {
  const checked = { attempt: 1, validation: { completeness_checked: true,
    warnings: [{ code: "main_text_missing", missing: [{}, {}, {}] }] } };
  const unchecked = { attempt: 2, validation: { bypassed: true, warnings: [{ code: "invalid_candidate" }] } };
  assert.equal(pickBetterAttempt(checked, unchecked), checked);
  assert.equal(pickBetterAttempt(unchecked, checked), checked);
  const checkedBetter = { attempt: 2, validation: { completeness_checked: true, bypassed: true, warnings: [{ code: "invalid_candidate" }] } };
  assert.equal(pickBetterAttempt(checked, checkedBetter), checkedBetter, "a checked attempt with fewer gaps still wins");
});

test("R10.2 entries left from an earlier generation of the same pages are stale and not counted as output", () => {
  const entries = [
    { id: "e1", source_pages: [21, 22] },  // only inside the range: old output for these pages
    { id: "e2", source_pages: [17, 18] },  // continues from before the range: produced by this run
    { id: "e3", source_pages: [30] },      // outside the range
    { id: "e4", source_pages: [18] }
  ];
  assert.deepEqual([...staleEntryIds(entries, 18, 25)].sort(), ["e1", "e4"]);
});

test("R10.3 a target page with main text but no entry at all is reported, not passed silently", () => {
  const mainLinesByPage = new Map([[18, [{ line_id: "a", text: "月鐘霜瓦凍鴉啼" }]], [19, [{ line_id: "b", text: "夢裏楓橋却向西" }]],
    [20, []], [21, [{ line_id: "c", text: "暖語未終天忽曉" }]]]);
  const entries = [{ id: "e1", source_pages: [18] }, { id: "e2", source_pages: [21] }];
  const diagnostics = findEmptyTargetPages({ pages: [18, 19, 20, 21], entries, mainLinesByPage });
  assert.deepEqual(diagnostics.map(item => [item.code, item.source_pages]), [["target_page_empty", [19]]]);
  assert.equal(diagnostics[0].severity, "error");
});
