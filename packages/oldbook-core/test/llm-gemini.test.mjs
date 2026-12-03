import assert from "node:assert/strict";
import test from "node:test";
import { EbookStore, buildSiliconFlowRequestVariants, llmEndpointFromEnv, siliconFlowGenerationConfig, siliconFlowRequest } from "../src/ebook-store.mjs";
import { createLlmClient, llmConfigFromEnv } from "../src/llm-client.mjs";

// R16 (Vivi, 2026-12-03 14:13): "用这个 gemini 的 key 来继续，接口添加 gemini 的兼容接口，
// 不必省 token 了". Gemini is reached through its OpenAI-compatible chat
// completions endpoint, chosen with OLDBOOK_LLM_PROVIDER=gemini. The key is
// read from GEMINI_API_KEY and never appears in config or run records.

const GEMINI_ENV = { OLDBOOK_LLM_PROVIDER: "gemini", GEMINI_API_KEY: "gm-test" };
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const messages = [{ role: "user", content: "x" }];

test("R16 OLDBOOK_LLM_PROVIDER=gemini points the structuring run at Gemini's OpenAI-compatible endpoint", () => {
  assert.deepEqual(llmEndpointFromEnv(GEMINI_ENV),
    { provider: "gemini", api_key: "gm-test", base_url: GEMINI_BASE, model: "gemini-3.1-pro-preview" });
  const tuned = llmEndpointFromEnv({ ...GEMINI_ENV, GEMINI_MODEL: "gemini-3-flash-preview", GEMINI_BASE_URL: "https://proxy.example/v1/" });
  assert.equal(tuned.model, "gemini-3-flash-preview");
  assert.equal(tuned.base_url, "https://proxy.example/v1/");
});

test("R16 without a provider the run stays on SiliconFlow as before", () => {
  const endpoint = llmEndpointFromEnv({ SILICONFLOW_API_KEY: "sk", SILICONFLOW_MODEL: "deepseek-ai/DeepSeek-V4-Flash" });
  assert.deepEqual(endpoint, { provider: "siliconflow", api_key: "sk", base_url: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V4-Flash" });
  assert.equal(llmEndpointFromEnv({}).model, "deepseek-ai/DeepSeek-V3.2");
});

test("R16 Gemini gets high reasoning effort and a large answer room instead of SiliconFlow's thinking fields", () => {
  const generation = siliconFlowGenerationConfig(GEMINI_ENV);
  assert.equal(generation.provider, "gemini");
  assert.equal(generation.reasoning_effort, "high", "no need to save tokens");
  assert.equal(generation.max_tokens, 65536);
  assert.equal(siliconFlowGenerationConfig({ ...GEMINI_ENV, GEMINI_REASONING_EFFORT: "medium" }).reasoning_effort, "medium");
});

test("R16 Gemini requests carry no SiliconFlow-only fields and keep JSON mode first, streamed", () => {
  const [first, fallback] = buildSiliconFlowRequestVariants({ model: "gemini-3.1-pro-preview", messages, ...siliconFlowGenerationConfig(GEMINI_ENV) });
  for (const variant of [first, fallback]) {
    assert.equal("enable_thinking" in variant, false);
    assert.equal("thinking_budget" in variant, false);
    assert.equal("temperature" in variant, false, "Gemini 3 is meant to run at its default temperature");
    assert.equal(variant.reasoning_effort, "high");
    assert.equal(variant.stream, true);
    assert.equal(variant.max_tokens, 65536);
  }
  assert.deepEqual(first.response_format, { type: "json_object" });
  assert.equal(fallback.response_format, undefined);
});

test("R16 a Gemini structuring request goes to Gemini with the Gemini key", async () => {
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1 } }),
      { headers: { "content-type": "application/json" } });
  };
  try {
    const endpoint = llmEndpointFromEnv(GEMINI_ENV);
    const result = await siliconFlowRequest({ apiKey: endpoint.api_key, baseUrl: endpoint.base_url, model: endpoint.model, messages,
      generation: siliconFlowGenerationConfig(GEMINI_ENV) });
    assert.equal(result.content, "{}");
    assert.equal(seen[0].url, `${GEMINI_BASE}/chat/completions`);
    assert.equal(seen[0].auth, "Bearer gm-test");
    assert.equal(seen[0].body.model, "gemini-3.1-pro-preview");
  } finally {
    globalThis.fetch = original;
  }
});

test("R16 the ebook config reports Gemini and never exposes its key", () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, GEMINI_ENV);
    delete process.env.SILICONFLOW_API_KEY;
    const config = new EbookStore("unused", null, null).config();
    assert.equal(config.provider, "gemini");
    assert.equal(config.configured, true);
    assert.equal(config.model, "gemini-3.1-pro-preview");
    assert.equal(config.base_url, GEMINI_BASE);
    assert.equal(JSON.stringify(config).includes("gm-test"), false);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("R16 the task client can also use Gemini", async () => {
  const config = llmConfigFromEnv(GEMINI_ENV);
  assert.equal(config.provider, "gemini");
  const bodies = [];
  const fetchImpl = async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
    return { ok: true, status: 200, json: async () => ({ model: "gemini-3.1-pro-preview", choices: [{ message: { content: "{\"ok\":1}" } }], usage: {} }) };
  };
  const client = createLlmClient({ ...config, fetchImpl });
  assert.deepEqual(client.describe(), { provider: "gemini", model: "gemini-3.1-pro-preview", configured: true });
  const result = await client.generateJson({ messages });
  assert.deepEqual(result.json, { ok: 1 });
  assert.equal(result.provider, "gemini");
  assert.equal(bodies[0].url, `${GEMINI_BASE}/chat/completions`);
  assert.equal(bodies[0].auth, "Bearer gm-test");
  assert.equal("enable_thinking" in bodies[0].body, false);
  assert.equal(JSON.stringify(client.describe()).includes("gm-test"), false);
});
