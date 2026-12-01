import assert from "node:assert/strict";
import test from "node:test";
import { ebookPromptRules, ebookPromptVersion, glossedNotesEnabled } from "../src/ebook-store.mjs";

// R5.2 (Vivi, 2026-12-02): converting the old layout to a modern one keeps each
// note where it is printed. Finding the glossed word is an optional extra and
// is off by default, so the model is not asked to place notes at all.
test("page-faithful: by default the lines-mode rule does not ask for the glossed word", () => {
  const rules = ebookPromptRules("[21]", { layout_mode: "lines" }).join("\n");
  assert.doesNotMatch(rules, /anchor/);
  assert.match(rules, /纸面位置/);
});

test("page-faithful: the glossed-word option is read from the environment and off unless set", () => {
  assert.equal(glossedNotesEnabled({}), false);
  assert.equal(glossedNotesEnabled({ OLDBOOK_GLOSSED_NOTES: "0" }), false);
  assert.equal(glossedNotesEnabled({ OLDBOOK_GLOSSED_NOTES: "1" }), true);
});

test("page-faithful: the option changes the prompt version", () => {
  assert.notEqual(ebookPromptVersion({ layout_mode: "lines" }), ebookPromptVersion({ layout_mode: "lines", glossed_notes: true }));
});

// R5.4: the base rule set (every layout mode) also defaults to the page
// sentence end; the glossed-word wording only appears with the option.
test("page-faithful: the base rules place notes at the end of the printed sentence by default", () => {
  for (const options of [{}, { layout_mode: "lines" }]) {
    const rules = ebookPromptRules("[21]", options).join("\n");
    assert.match(rules, /所在那一句的句末/);
    assert.doesNotMatch(rules, /不得为省事统一挂在诗句末尾/);
  }
});

test("page-faithful: the glossed-word option restores the glossed-word wording in the base rules", () => {
  const rules = ebookPromptRules("[21]", { glossed_notes: true }).join("\n");
  assert.match(rules, /找不到[^。]*被注词语[^。]*句末/);
});
