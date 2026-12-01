import assert from "node:assert/strict";
import test from "node:test";
import { buildSiliconFlowRequestVariants, siliconFlowGenerationConfig } from "../src/ebook-store.mjs";

const messages = [{ role: "user", content: "x" }];

test("R1.1 thinking is enabled by default for structuring", () => {
  const config = siliconFlowGenerationConfig({});
  assert.equal(config.enable_thinking, true);
  assert.equal(config.thinking_budget, 8192);
  assert.equal(config.max_tokens, 16384);
});

test("R1.1 thinking can be turned off and tuned from the environment", () => {
  const off = siliconFlowGenerationConfig({ SILICONFLOW_ENABLE_THINKING: "false" });
  assert.equal(off.enable_thinking, false);
  assert.equal(off.thinking_budget, null);
  const tuned = siliconFlowGenerationConfig({ SILICONFLOW_THINKING_BUDGET: "4096", SILICONFLOW_MAX_TOKENS: "20000" });
  assert.equal(tuned.thinking_budget, 4096);
  assert.equal(tuned.max_tokens, 20000);
});

test("R1.1 max_tokens always leaves room for the answer after the thinking budget", () => {
  const config = siliconFlowGenerationConfig({ SILICONFLOW_THINKING_BUDGET: "12000", SILICONFLOW_MAX_TOKENS: "8192" });
  assert.ok(config.max_tokens >= config.thinking_budget + 4096);
});

test("R1.1 first request variant carries the thinking switch and JSON mode", () => {
  const [first, fallback] = buildSiliconFlowRequestVariants({ model: "m", messages, ...siliconFlowGenerationConfig({}) });
  assert.equal(first.enable_thinking, true);
  assert.equal(first.thinking_budget, 8192);
  assert.deepEqual(first.response_format, { type: "json_object" });
  assert.equal(first.max_tokens, 16384);
  assert.equal(fallback.enable_thinking, true, "fallback drops only JSON mode, not the thinking switch");
  assert.equal(fallback.response_format, undefined);
});

test("R1.1 disabled thinking sends enable_thinking false and no budget", () => {
  const [first] = buildSiliconFlowRequestVariants({ model: "m", messages, ...siliconFlowGenerationConfig({ SILICONFLOW_ENABLE_THINKING: "0" }) });
  assert.equal(first.enable_thinking, false);
  assert.equal("thinking_budget" in first, false);
});

test("R1.1 run manifests can record the effective generation config", () => {
  const config = siliconFlowGenerationConfig({});
  assert.deepEqual(Object.keys(config).sort(), ["enable_thinking", "max_tokens", "thinking_budget", "timeout_ms"]);
});

test("request timeout defaults to 480 s and is configurable", () => {
  assert.equal(siliconFlowGenerationConfig({}).timeout_ms, 480000);
  assert.equal(siliconFlowGenerationConfig({ SILICONFLOW_TIMEOUT_MS: "600000" }).timeout_ms, 600000);
  assert.equal(siliconFlowGenerationConfig({ SILICONFLOW_TIMEOUT_MS: "abc" }).timeout_ms, 480000);
});
