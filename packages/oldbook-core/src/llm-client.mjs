// One interface for the structuring tasks, whatever the provider:
//   generateJson({ task, messages, schema, effort, maxTokens })
//     -> { json, text, usage, model, provider, thinking_tokens, stop_reason }
// API keys stay inside the client: describe() and errors never include them.

import { buildSiliconFlowRequestVariants, llmEndpointFromEnv, parseModelJson, siliconFlowGenerationConfig } from "./ebook-store.mjs";

export const LLM_PROVIDERS = Object.freeze(["siliconflow", "anthropic", "gemini"]);
const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
const DEFAULT_SILICONFLOW_MODEL = "deepseek-ai/DeepSeek-V3.2";
const DEFAULT_SILICONFLOW_BASE_URL = "https://api.siliconflow.cn/v1";

export function llmConfigFromEnv(env = process.env) {
  const provider = String(env.OLDBOOK_LLM_PROVIDER || "siliconflow").trim();
  if (!LLM_PROVIDERS.includes(provider)) throw new Error(`Unknown LLM provider: ${provider}`);
  if (provider === "anthropic") {
    return { provider, apiKey: env.ANTHROPIC_API_KEY || "", model: env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL };
  }
  if (provider === "gemini") {
    // R16: Gemini speaks the same OpenAI-style chat completions protocol.
    const endpoint = llmEndpointFromEnv(env);
    return { provider, apiKey: endpoint.api_key, baseUrl: endpoint.base_url, model: endpoint.model, generation: siliconFlowGenerationConfig(env) };
  }
  return {
    provider, apiKey: env.SILICONFLOW_API_KEY || "",
    baseUrl: env.SILICONFLOW_BASE_URL || DEFAULT_SILICONFLOW_BASE_URL,
    model: env.SILICONFLOW_MODEL || DEFAULT_SILICONFLOW_MODEL,
    generation: siliconFlowGenerationConfig(env)
  };
}

function llmError(message, extra) {
  return Object.assign(new Error(message), { status: 502, ...extra });
}

function splitSystem(messages) {
  const system = messages.filter(message => message.role === "system").map(message => String(message.content)).join("\n\n");
  return { system, rest: messages.filter(message => message.role !== "system") };
}

function anthropicProvider(config) {
  const model = config.model || DEFAULT_ANTHROPIC_MODEL;
  let client = config.anthropicClient || null;
  const getClient = async () => {
    if (client) return client;
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    client = new Anthropic(config.apiKey ? { apiKey: config.apiKey } : {});
    return client;
  };
  return {
    describe: () => ({ provider: "anthropic", model, configured: Boolean(config.apiKey || config.anthropicClient) }),
    async generateJson({ messages, schema, effort = "medium", maxTokens = 16000 }) {
      const { system, rest } = splitSystem(messages);
      const params = {
        model,
        max_tokens: maxTokens,
        thinking: { type: "adaptive" },
        output_config: { effort, ...(schema ? { format: { type: "json_schema", schema } } : {}) },
        ...(system ? { system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] } : {}),
        messages: rest
      };
      const sdk = await getClient();
      const message = await sdk.messages.stream(params).finalMessage();
      if (message.stop_reason === "max_tokens") throw llmError("Claude 输出被 max_tokens 截断", { code: "truncated" });
      if (message.stop_reason === "refusal") throw llmError("Claude 拒绝了本次请求", { code: "refusal", stop_details: message.stop_details || null });
      const text = (message.content || []).filter(block => block.type === "text").map(block => block.text).join("");
      const usage = message.usage || {};
      return {
        json: parseModelJson(text), text, provider: "anthropic", model: message.model || model,
        stop_reason: message.stop_reason,
        usage: {
          input_tokens: usage.input_tokens ?? null, output_tokens: usage.output_tokens ?? null,
          cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
          cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0
        },
        thinking_tokens: null
      };
    }
  };
}

function siliconFlowProvider(config) {
  const model = config.model || DEFAULT_SILICONFLOW_MODEL;
  const fetchImpl = config.fetchImpl || globalThis.fetch;
  const generation = config.generation || siliconFlowGenerationConfig();
  const endpoint = `${String(config.baseUrl || DEFAULT_SILICONFLOW_BASE_URL).replace(/\/$/, "")}/chat/completions`;
  const provider = config.provider === "gemini" ? "gemini" : "siliconflow";
  return {
    describe: () => ({ provider, model, configured: Boolean(config.apiKey) }),
    async generateJson({ messages, maxTokens }) {
      const variants = buildSiliconFlowRequestVariants({ model, messages, ...generation,
        max_tokens: Math.max(maxTokens || 0, generation.max_tokens) });
      let lastError = null;
      for (let index = 0; index < variants.length; index += 1) {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify(variants[index])
        });
        const body = await response.json().catch(() => ({}));
        if (response.ok) {
          const text = body.choices?.[0]?.message?.content;
          if (!text) throw llmError("硅基流动响应中没有 message.content", { code: "empty" });
          return {
            json: parseModelJson(text), text, provider, model: body.model || model,
            stop_reason: body.choices?.[0]?.finish_reason || null, usage: body.usage || null,
            thinking_tokens: body.usage?.completion_tokens_details?.reasoning_tokens ?? null
          };
        }
        lastError = llmError(body.message || body.error?.message || `SiliconFlow HTTP ${response.status}`, { status: response.status });
        if (!(response.status === 400 && index === 0)) throw lastError;
      }
      throw lastError;
    }
  };
}

export function createLlmClient(config = llmConfigFromEnv()) {
  if (config.provider === "anthropic") return anthropicProvider(config);
  if (config.provider === "siliconflow" || config.provider === "gemini") return siliconFlowProvider(config);
  throw new Error(`Unknown LLM provider: ${config.provider}`);
}
