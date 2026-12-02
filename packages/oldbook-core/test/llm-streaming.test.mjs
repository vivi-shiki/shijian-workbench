import assert from "node:assert/strict";
import test from "node:test";
import { buildSiliconFlowRequestVariants, isRequestTimeout, readChatCompletion, siliconFlowGenerationConfig } from "../src/ebook-store.mjs";

// R15 (2026-12-02 23:42): with a 16k thinking budget a chunk takes more than
// five minutes before the server answers; Node's fetch gives up waiting for
// the response headers after 300 s ("fetch failed", UND_ERR_HEADERS_TIMEOUT)
// and the run crashed. Requests are streamed, so headers come at once, and
// such errors count as timeouts (retried, then the chunk is split).
test("R15 structuring requests are streamed with the usage in the last event", () => {
  const [first, fallback] = buildSiliconFlowRequestVariants({ model: "m", messages: [], ...siliconFlowGenerationConfig({}) });
  for (const variant of [first, fallback]) {
    assert.equal(variant.stream, true);
    assert.deepEqual(variant.stream_options, { include_usage: true });
  }
});

test("R15 a streamed answer is put together from its events, thinking left out", async () => {
  const events = [
    { choices: [{ delta: { reasoning_content: "想" } }] },
    { choices: [{ delta: { content: "{\"entries\":" } }] },
    { choices: [{ delta: { content: "[]}" }, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }
  ].map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n";
  const response = new Response(events, { headers: { "content-type": "text/event-stream" } });
  assert.deepEqual(await readChatCompletion(response), { content: "{\"entries\":[]}", usage: { prompt_tokens: 10, completion_tokens: 5 }, finish_reason: "stop" });
});

test("R15 a plain JSON answer is still read", async () => {
  const response = new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1 } }), { headers: { "content-type": "application/json" } });
  assert.deepEqual(await readChatCompletion(response), { content: "{}", usage: { prompt_tokens: 1 }, finish_reason: "stop" });
});

test("R15 Node fetch's own header and body timeouts count as request timeouts", () => {
  const headers = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
  const body = Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_BODY_TIMEOUT" } });
  assert.equal(isRequestTimeout(headers), true);
  assert.equal(isRequestTimeout(body), true);
  assert.equal(isRequestTimeout(new TypeError("fetch failed")), false);
});

test("R15 the default request timeout leaves time for 16k thinking and a 16k answer", () => {
  assert.ok(siliconFlowGenerationConfig({}).timeout_ms >= 900_000);
});

// R15.1 (2026-12-03): the lines-v8 run stopped at p36-40 on one empty answer
// (the stream ended with thinking only). An empty answer is retried like a
// busy server, and the error says how the answer ended.
test("R15.1 an empty answer is retried, not fatal", async () => {
  const { siliconFlowRequest } = await import("../src/ebook-store.mjs");
  const stream = text => new Response(`data: ${JSON.stringify({ choices: [{ delta: text ? { content: text } : { reasoning_content: "想" }, finish_reason: text ? "stop" : "length" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  const answers = [stream(""), stream("{\"entries\":[]}")];
  const original = globalThis.fetch;
  globalThis.fetch = async () => answers.shift();
  try {
    const result = await siliconFlowRequest({ apiKey: "k", baseUrl: "http://x", model: "m", messages: [], generation: { enable_thinking: false, thinking_budget: null, max_tokens: 100, timeout_ms: 1000 }, retryDelayMs: 0 });
    assert.equal(result.content, "{\"entries\":[]}");
  } finally { globalThis.fetch = original; }
});
