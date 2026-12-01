import assert from "node:assert/strict";
import test from "node:test";
import { RETRYABLE_DIAGNOSTIC_CODES, buildRetryMessages, pickBetterAttempt, retryableDiagnostics,
  warningOnlyGenerationPolicy } from "../src/ebook-store.mjs";

test("R1.2 attempts default to 2, can be set from env and are capped at 3", () => {
  assert.equal(warningOnlyGenerationPolicy({}).max_attempts, 2);
  assert.equal(warningOnlyGenerationPolicy({ SILICONFLOW_MAX_ATTEMPTS: "1" }).max_attempts, 1);
  assert.equal(warningOnlyGenerationPolicy({ SILICONFLOW_MAX_ATTEMPTS: "9" }).max_attempts, 3);
  assert.equal(warningOnlyGenerationPolicy({ SILICONFLOW_MAX_ATTEMPTS: "abc" }).max_attempts, 2);
  assert.equal(warningOnlyGenerationPolicy({}).validation_mode, "warnings");
});

test("R1.2 only program-checkable diagnostics trigger a retry", () => {
  for (const code of ["regulated_verse_line_width", "regulated_verse_line_count", "missing_line_punctuation",
    "title_matches_first_line", "duplicate_line", "continuation_overlap", "context_leak", "invalid_candidate"]) {
    assert.ok(RETRYABLE_DIAGNOSTIC_CODES.includes(code), code);
  }
  const picked = retryableDiagnostics([{ code: "duplicate_line" }, { code: "uncertain_title" }, null]);
  assert.deepEqual(picked.map(item => item.code), ["duplicate_line"]);
});

test("R1.2 retry keeps the original prompt, replays the previous answer and appends diagnostics", () => {
  const base = [{ role: "system", content: "S" }, { role: "user", content: "U" }];
  const messages = buildRetryMessages(base, "{\"entries\":[]}", [{ code: "duplicate_line", entry_index: 1 }]);
  assert.equal(messages.length, 4);
  assert.deepEqual(messages.slice(0, 2), base);
  assert.deepEqual(messages[2], { role: "assistant", content: "{\"entries\":[]}" });
  assert.equal(messages[3].role, "user");
  assert.match(messages[3].content, /duplicate_line/);
  assert.equal(base.length, 2, "base messages are not mutated");
});

test("R1.2 retry message never leaks candidate text from diagnostics", () => {
  const messages = buildRetryMessages([], "{}", [{ code: "duplicate_line", text: "SECRET-VERSE" }]);
  assert.doesNotMatch(messages.at(-1).content, /SECRET-VERSE/);
});

test("R1.2 the attempt with fewer retryable warnings wins and ties keep the earlier attempt", () => {
  const first = { attempt: 1, validation: { warnings: [{ code: "duplicate_line" }, { code: "uncertain_title" }] } };
  const better = { attempt: 2, validation: { warnings: [{ code: "uncertain_title" }, { code: "uncertain_title" }] } };
  const tie = { attempt: 2, validation: { warnings: [{ code: "context_leak" }] } };
  assert.equal(pickBetterAttempt(first, better), better);
  assert.equal(pickBetterAttempt(first, tie), first);
  assert.equal(pickBetterAttempt(null, first), first);
});
