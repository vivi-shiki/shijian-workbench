import assert from "node:assert/strict";
import test from "node:test";
import { createLlmClient, llmConfigFromEnv } from "../src/llm-client.mjs";

function fakeAnthropic(message) {
  const calls = [];
  return { calls, messages: { stream(params) { calls.push(params); return { finalMessage: async () => message }; } } };
}
const okMessage = (text, extra = {}) => ({
  model: "claude-opus-5-5", stop_reason: "end_turn",
  content: [{ type: "thinking", thinking: "" }, { type: "text", text }],
  usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 80, cache_creation_input_tokens: 0 }, ...extra
});
const schema = { type: "object", properties: { entries: { type: "array", items: { type: "object" } } }, required: ["entries"], additionalProperties: false };

test("R3.5 Anthropic requests use adaptive thinking, effort, structured output and a cached system prompt", async () => {
  const sdk = fakeAnthropic(okMessage("{\"entries\":[]}"));
  const client = createLlmClient({ provider: "anthropic", anthropicClient: sdk });
  const result = await client.generateJson({ task: "task_a", effort: "medium", schema, maxTokens: 8000, messages: [
    { role: "system", content: "RULES" }, { role: "user", content: "PAGES" }
  ] });
  const [params] = sdk.calls;
  assert.equal(params.model, "claude-opus-5-5");
  assert.deepEqual(params.thinking, { type: "adaptive" });
  assert.deepEqual(params.output_config, { effort: "medium", format: { type: "json_schema", schema } });
  assert.equal("temperature" in params, false);
  assert.deepEqual(params.system, [{ type: "text", text: "RULES", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(params.messages, [{ role: "user", content: "PAGES" }]);
  assert.equal(params.max_tokens, 8000);
  assert.deepEqual(result.json, { entries: [] });
  assert.equal(result.provider, "anthropic");
  assert.equal(result.model, "claude-opus-5-5");
  assert.deepEqual(result.usage, { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 80, cache_creation_input_tokens: 0 });
});

test("R3.5 a truncated or refused Anthropic answer is an error, not an empty candidate", async () => {
  const truncated = createLlmClient({ provider: "anthropic", anthropicClient: fakeAnthropic(okMessage("{\"entr", { stop_reason: "max_tokens" })) });
  await assert.rejects(truncated.generateJson({ messages: [{ role: "user", content: "x" }] }), error => error.code === "truncated");
  const refused = createLlmClient({ provider: "anthropic", anthropicClient: fakeAnthropic(okMessage("", { stop_reason: "refusal" })) });
  await assert.rejects(refused.generateJson({ messages: [{ role: "user", content: "x" }] }), error => error.code === "refusal");
});

test("R3.5 SiliconFlow requests keep the thinking switch and fall back without JSON mode on 400", async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push({ url, body, auth: init.headers.Authorization });
    if (body.response_format) return { ok: false, status: 400, json: async () => ({ message: "json mode unsupported" }) };
    return { ok: true, status: 200, json: async () => ({ model: body.model, choices: [{ message: { content: "```json\n{\"entries\":[1]}\n```" } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 3 } } }) };
  };
  const client = createLlmClient({ provider: "siliconflow", apiKey: "sk-test", baseUrl: "https://api.example/v1", model: "m", fetchImpl,
    generation: { enable_thinking: true, thinking_budget: 2048, max_tokens: 8192 } });
  const result = await client.generateJson({ messages: [{ role: "user", content: "x" }] });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].url, "https://api.example/v1/chat/completions");
  assert.equal(bodies[1].body.enable_thinking, true);
  assert.deepEqual(result.json, { entries: [1] });
  assert.equal(result.thinking_tokens, 3);
});

test("R3.5 config comes from the environment and never exposes the key", () => {
  const config = llmConfigFromEnv({ OLDBOOK_LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-secret", ANTHROPIC_MODEL: "claude-sonnet-5-5" });
  assert.equal(config.provider, "anthropic");
  assert.equal(config.model, "claude-sonnet-5-5");
  const client = createLlmClient(config);
  assert.equal(JSON.stringify(client.describe()).includes("secret"), false);
  assert.deepEqual(client.describe(), { provider: "anthropic", model: "claude-sonnet-5-5", configured: true });
  assert.equal(llmConfigFromEnv({}).provider, "siliconflow");
  assert.throws(() => llmConfigFromEnv({ OLDBOOK_LLM_PROVIDER: "other" }), /provider/);
});
