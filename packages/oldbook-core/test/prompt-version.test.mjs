import assert from "node:assert/strict";
import test from "node:test";
import { buildEbookPrompt, buildEbookRules, ebookPromptVersion } from "../src/ebook-store.mjs";

const bundles = [{ page_number: 3, context_only: false, results: [{ result_id: "r", regions: [{ evidence_id: "p3:r:a", text: "甲" }] }] }];
const ruleNumbers = prompt => prompt.split("\n").map(line => line.match(/^(\d+)\. /)?.[1]).filter(Boolean).map(Number);

for (const layout_mode of ["legacy", "lines"]) {
  test(`R1.4 rules are numbered once and in sequence (${layout_mode})`, () => {
    const numbers = ruleNumbers(buildEbookPrompt("Book", bundles, [], "", { layout_mode }));
    assert.ok(numbers.length >= 12);
    assert.deepEqual(numbers, numbers.map((_, index) => index + 1));
  });
}

test("R1.4 shared rules keep their own numbering for other prompts", () => {
  assert.deepEqual(ruleNumbers(buildEbookRules().join("\n")), buildEbookRules().map((_, index) => index + 1));
});

test("R1.4 prompt_version is a short stable hash of the rule text", () => {
  const version = ebookPromptVersion();
  assert.match(version, /^rules-[0-9a-f]{12}$/);
  assert.equal(ebookPromptVersion(), version);
  assert.notEqual(ebookPromptVersion({ layout_mode: "lines" }), version, "the layout rule changes the version");
  assert.equal(ebookPromptVersion({ manual_prompt: "x" }), version, "page data and manual steps do not");
});
