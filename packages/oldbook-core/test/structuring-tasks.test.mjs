import assert from "node:assert/strict";
import test from "node:test";
import { CHANGE_METHODS, buildBoundaryMessages, buildNotePunctuationMessages, buildVariantMessages, changeConfidence,
  materializeBoundaryEntries, needsHumanApproval, punctuationOnly, runWithEscalation, validateBoundaryOutput,
  validateVariantDecisions } from "../src/structuring-tasks.mjs";

const mainLines = [
  { line_id: "L1", role: "main", text: "三山新沐翠琉璃" }, { line_id: "L2", role: "main", text: "喜是殘尊未涸時" },
  { line_id: "L3", role: "main", text: "出郭斜過穿苑路" }, { line_id: "L4", role: "main", text: "傍林低度拂人枝" }
];

test("R3.1 task A sees line ids and text only and answers with line ranges", () => {
  const messages = buildBoundaryMessages({ lines: mainLines, openEntries: [] });
  const user = messages.at(-1).content;
  assert.match(user, /L1/);
  assert.doesNotMatch(user, /bbox|offset/);
  assert.ok(messages[0].content.length < 2500, "task prompt stays short");
});

test("R3.1 task A ranges must be in order, inside the batch and non-overlapping", () => {
  const ids = mainLines.map(line => line.line_id);
  assert.deepEqual(validateBoundaryOutput({ entries: [{ kind: "poem", title_lines: [], line_range: ["L1", "L4"] }] }, ids), []);
  const codes = output => validateBoundaryOutput(output, ids).map(item => item.code);
  assert.deepEqual(codes({ entries: [{ kind: "poem", line_range: ["L3", "L2"] }] }), ["range_reversed"]);
  assert.deepEqual(codes({ entries: [{ kind: "poem", line_range: ["L1", "L9"] }] }), ["unknown_line_id"]);
  assert.deepEqual(codes({ entries: [{ kind: "poem", line_range: ["L1", "L3"] }, { kind: "poem", line_range: ["L3", "L4"] }] }), ["range_overlap"]);
});

test("R3.1 poem text is copied by the program, so the model cannot change characters", () => {
  const [entry] = materializeBoundaryEntries({ entries: [{ kind: "poem", title: "京口寓興", line_range: ["L1", "L2"], lines: ["改字"] }] }, mainLines);
  assert.deepEqual(entry.source_text, ["三山新沐翠琉璃", "喜是殘尊未涸時"]);
  assert.equal("lines" in entry, false);
  assert.equal(entry.title, "京口寓興");
});

test("R3.1 task C accepts punctuation only and rejects any change of characters", () => {
  const source = "許國城京口三山志序鎮江面山背江";
  assert.equal(punctuationOnly(source, "許國城《京口三山志序》：鎮江面山背江。"), true);
  assert.equal(punctuationOnly(source, "許國城《京口三山志序》：鎮江面山背江，"), true);
  assert.equal(punctuationOnly(source, "許國城京口三山誌序：鎮江面山背江。"), false);
  assert.equal(punctuationOnly(source, "許國城京口三山志序：鎮江面山。"), false);
  assert.match(buildNotePunctuationMessages(source).at(-1).content, /京口三山志序/);
});

test("R3.1 task B covers every disagreement with an allowed reading and method", () => {
  const disagreements = [{ id: "d1", pp: "十", vl: "拾", context: "八九十" }, { id: "d2", pp: "曰", vl: "日", context: "詩曰" }];
  assert.match(buildVariantMessages(disagreements).at(-1).content, /d1/);
  const good = { decisions: [
    { id: "d1", chosen: "十", method: "reasoning", reason: "数目", confidence: 0.8 },
    { id: "d2", chosen: "曰", method: "internal", reason: "书内用例", confidence: 0.9 }
  ] };
  assert.deepEqual(validateVariantDecisions(good, disagreements), []);
  const codes = validateVariantDecisions({ decisions: [{ id: "d1", chosen: "甲", method: "guess" }] }, disagreements).map(item => item.code);
  assert.deepEqual(codes.sort(), ["missing_decision", "reading_not_in_candidates", "unknown_method"]);
  assert.deepEqual(CHANGE_METHODS, ["collation", "internal", "external", "reasoning", "human"]);
});

test("R3.3 confidence is computed by the program from evidence, not by the model alone", () => {
  const strong = changeConfidence({ agree: true, ppConf: 0.99, modelConf: 0.9, warnings: 0 });
  const weak = changeConfidence({ agree: false, ppConf: 0.6, modelConf: 0.9, warnings: 1 });
  assert.ok(strong > 0.85 && strong <= 1);
  assert.ok(weak < 0.5 && weak >= 0);
  assert.equal(changeConfidence({ agree: false, ppConf: 0.6, modelConf: 1, warnings: 1 }) < 0.6, true, "the model cannot talk a weak case up");
  assert.equal(changeConfidence({ agree: true, ppConf: 0.99, modelConf: 0.9, warnings: 0 }), strong, "deterministic");
});

test("R3.3 reasoning-only changes need human approval", () => {
  assert.equal(needsHumanApproval({ method: "reasoning", confidence: 0.95 }), true);
  assert.equal(needsHumanApproval({ method: "collation", confidence: 0.9 }), false);
  assert.equal(needsHumanApproval({ method: "collation", confidence: 0.4 }), true);
});

function fakeClient(name, answers) {
  const calls = [];
  return { calls, name, async generateJson(request) { calls.push(request); return { json: answers.shift(), usage: { cost: 1 }, model: name }; } };
}

test("R3.2 a clean primary answer is used directly", async () => {
  const primary = fakeClient("cheap", [{ ok: true }]);
  const escalation = fakeClient("strong", []);
  const run = await runWithEscalation({ primary, escalation, request: { messages: [] }, validate: json => (json.ok ? [] : [{ code: "bad" }]) });
  assert.deepEqual([run.status, run.escalated, run.attempts.length], ["accepted", false, 1]);
});

test("R3.2 failures retry once with diagnostics, then escalate once, then go to human review", async () => {
  const primary = fakeClient("cheap", [{ ok: false }, { ok: false }]);
  const escalation = fakeClient("strong", [{ ok: true }]);
  const run = await runWithEscalation({ primary, escalation, request: { messages: [{ role: "user", content: "x" }] },
    validate: json => (json.ok ? [] : [{ code: "bad" }]) });
  assert.deepEqual([run.status, run.escalated, run.attempts.map(item => item.model)], ["accepted", true, ["cheap", "cheap", "strong"]]);
  assert.match(primary.calls[1].messages.at(-1).content, /bad/);

  const stubborn = await runWithEscalation({ primary: fakeClient("cheap", [{ ok: false }, { ok: false }]),
    escalation: fakeClient("strong", [{ ok: false }]), request: { messages: [] }, validate: json => (json.ok ? [] : [{ code: "bad" }]) });
  assert.equal(stubborn.status, "needs_review");
  assert.deepEqual(stubborn.result, { ok: false }, "the last candidate is kept for review");
});
