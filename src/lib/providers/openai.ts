import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { MODEL_BY_ID, modelOutputLimit, type ModelProfile } from "@/lib/models/catalog";
import { parseChatRequest } from "@/lib/validation";

export interface CanonicalChat { model: string; messages: unknown[]; stream?: boolean; max_tokens?: number; max_completion_tokens?: number; temperature?: number; top_p?: number; stop?: string | string[]; tools?: unknown[]; tool_choice?: unknown; parallel_tool_calls?: boolean; response_format?: unknown; reasoning_effort?: string; stream_options?: { include_usage?: boolean }; [key: string]: unknown; }

export class ProviderRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "ProviderRequestError";
  }
}

const MATILDA_MAX_BODY_BYTES = 65_536;
const MATILDA_MAX_MESSAGE_CHARS = 16_000;
export function resolveProfile(model: string): ModelProfile | undefined {
  return MODEL_BY_ID.get(model);
}
export function listCredentials(provider: ModelProfile["provider"]) { return getProviderCredentials(provider); }

function buildMatildaBody(profile: ModelProfile, body: CanonicalChat, outputLimit: number | undefined) {
  const filtered: Record<string, unknown> = { model: profile.upstream, messages: body.messages, stream: true };
  if (outputLimit !== undefined) filtered.max_tokens = outputLimit;
  if (["json_object", "json_schema"].includes((body.response_format as any)?.type)) filtered.response_format = body.response_format;
  if (Array.isArray(body.tools) && body.tools.length) filtered.tools = body.tools;
  if (body.tool_choice !== undefined) filtered.tool_choice = body.tool_choice;
  if (body.parallel_tool_calls !== undefined) filtered.parallel_tool_calls = body.parallel_tool_calls;

  for (const message of body.messages as any[]) {
    const content = typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? "");
    if (content.length > MATILDA_MAX_MESSAGE_CHARS) {
      throw new ProviderRequestError("Matilda messages must be 16,000 characters or fewer", 400, "message_too_large");
    }
  }
  if (Buffer.byteLength(JSON.stringify(filtered), "utf8") > MATILDA_MAX_BODY_BYTES) {
    throw new ProviderRequestError("Matilda requests must be 65,536 bytes or fewer", 413, "request_too_large");
  }
  return filtered;
}

// Gemini 3 refuses a tool-result turn (400) unless the assistant's first tool call carries a thought signature. Most
// OpenAI clients drop the field, and history written by another model never had one, so Google's documented
// placeholder is sent in its place (checked live 25 Dec 2026). A signature the caller did return is kept.
function withGeminiSignatures(messages: any[]) {
  return messages.map((message) => {
    const first = message?.role === "assistant" ? message.tool_calls?.[0] : undefined;
    if (!first || first.extra_content?.google?.thought_signature) return message;
    const signed = { ...first, extra_content: { ...first.extra_content, google: { ...first.extra_content?.google, thought_signature: "skip_thought_signature_validator" } } };
    return { ...message, tool_calls: [signed, ...message.tool_calls.slice(1)] };
  });
}

// A caller may echo Gemini's extra_content back after the alias has moved to another provider, which does not know the
// field and may refuse the request for it.
function withoutToolExtras(messages: any[]) {
  return messages.map((message) => message?.tool_calls?.some((call: any) => call?.extra_content)
    ? { ...message, tool_calls: message.tool_calls.map(({ extra_content: _extra, ...call }: any) => call) }
    : message);
}

export function buildProviderChatBody(profile: ModelProfile, body: CanonicalChat) {
  const { store: _store, prompt_cache_key: _affinityHint, ...providerInput } = body;
  const { max_completion_tokens, ...withoutCompletionLimit } = providerInput;
  const requestedOutputLimit = max_completion_tokens ?? withoutCompletionLimit.max_tokens;
  // Never send more than this upstream model accepts; the caller may ask for an alias-wide budget.
  const outputLimit = requestedOutputLimit === undefined ? undefined : Math.min(requestedOutputLimit, modelOutputLimit(profile));
  const { max_tokens: _legacyLimit, ...providerFields } = withoutCompletionLimit;
  // GLM-5.3-Flash defaults to maximum reasoning effort, which can consume a
  // small output budget before it emits any answer text. Prefer low effort
  // when the caller has not expressed a reasoning preference.
  const glmDefaults = profile.id === "nvidia/z-ai/glm-5.3-flash" && providerFields.reasoning_effort === undefined
    ? { reasoning_effort: "low" }
    : {};
  // NVIDIA's hosted Nemotron models think before they answer, unstreamed, and the thinking counts against max_tokens:
  // 2,570 of 2,981 output tokens for a short file, 40 s against 14 s with thinking off (23 Dec 2026). Their template
  // takes enable_thinking; low or high effort did not reduce it. OpenAI's "minimal" effort maps to it.
  if (profile.provider === "nvidia" && /nemotron/i.test(profile.upstream) && providerFields.reasoning_effort === "minimal") {
    const { reasoning_effort: _minimal, ...rest } = providerFields;
    return { ...rest, chat_template_kwargs: { enable_thinking: false }, ...(outputLimit === undefined ? {} : { max_tokens: outputLimit }), model: profile.upstream, stream: true };
  }
  if (Array.isArray(providerFields.messages)) providerFields.messages = (profile.provider === "google" ? withGeminiSignatures : withoutToolExtras)(providerFields.messages as any[]) as typeof providerFields.messages;
  if (profile.provider === "matilda") return buildMatildaBody(profile, { ...body, messages: providerFields.messages }, outputLimit);
  if (profile.provider === "mistral") {
    const messages = providerFields.messages as any[];
    const hasDeveloper = messages.some((message) => message?.role === "developer");
    const hasSystem = messages.some((message) => message?.role === "system");
    if (hasDeveloper && hasSystem) {
      throw new ProviderRequestError(
        "Mistral cannot preserve separate system and developer instruction priority",
        400,
        "unsupported_parameter",
      );
    }
    // Mistral rejects `developer` on some model families. A developer-only
    // request is mapped to system as the closest supported role; this elevates
    // its priority, so requests that also have a system role are rejected above.
    const mistralMessages = hasDeveloper
      ? messages.map((message) => message?.role === "developer" ? { ...message, role: "system" } : message)
      : messages;
    return { ...providerFields, ...glmDefaults, ...(outputLimit === undefined ? {} : { max_tokens: outputLimit }), model: profile.upstream, messages: mistralMessages, stream: true };
  }
  return { ...providerFields, ...glmDefaults, ...(outputLimit === undefined ? {} : { max_tokens: outputLimit }), model: profile.upstream, stream: true };
}

/** How long an upstream model may take to send its response headers before the attempt moves on. */
export function upstreamHeadersMs(): number {
  const value = Number(process.env.FREEROUTER_UPSTREAM_HEADERS_MS);
  return Number.isFinite(value) && value >= 1_000 ? value : 60_000;
}

/** How long a stream may send nothing before any of its content has reached the caller. */
export function upstreamIdleMs(): number {
  const value = Number(process.env.FREEROUTER_UPSTREAM_IDLE_MS);
  return Number.isFinite(value) && value >= 1_000 ? value : 90_000;
}

export async function upstreamChat(profile: ModelProfile, credential: ProviderCredential, body: CanonicalChat, signal?: AbortSignal) {
  const { providers } = await import("@/lib/env");
  const config = providers.find((p) => p.id === profile.provider)!;
  const url = `${config.baseUrl}/chat/completions`;
  const upstreamBody = buildProviderChatBody(profile, body);
  const matilda = profile.provider === "matilda";
  const headers: Record<string, string> = { authorization: `Bearer ${credential.secret}`, "content-type": "application/json", accept: matilda ? "text/event-stream, application/json" : "text/event-stream" };
  if (profile.provider === "openrouter") { headers["HTTP-Referer"] = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://freerouter.local"; headers["X-Title"] = "FreeRouter"; }
  // A model that has not started its response by UPSTREAM_HEADERS_MS is queued or stalled: this attempt ends and the
  // next candidate is tried. Without it one stalled model held the request for the whole 275 s gateway budget and the
  // caller got a 429 at the end (Codoptic re-bench sysC7: turns of 300 to 840 s before any output).
  const headersTimer = new AbortController();
  const timer = setTimeout(() => headersTimer.abort(new Error("upstream_headers_timeout")), upstreamHeadersMs());
  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers, body: JSON.stringify(upstreamBody), signal: signal ? AbortSignal.any([signal, headersTimer.signal]) : headersTimer.signal, cache: "no-store" });
  } catch (error) {
    if (headersTimer.signal.aborted && !signal?.aborted) {
      return Response.json({ error: { message: `${profile.upstream} sent no response within ${Math.round(upstreamHeadersMs() / 1000)} s`, type: "server_error", param: null, code: "upstream_headers_timeout" } }, { status: 504, headers: { "cache-control": "no-store" } });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (matilda && response.ok) {
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      let completion: any;
      try {
        completion = await response.json();
      } catch {
        return Response.json({ error: { message: "Matilda returned an invalid response", type: "server_error", param: null, code: "upstream_invalid_response" } }, { status: 502, headers: { "cache-control": "no-store" } });
      }
      return completionToSse(completion, profile.upstream);
    }
  }
  return response;
}

function normalizeUsage(usage: any) {
  if (!usage) return undefined;
  if (usage.prompt_tokens !== undefined || usage.completion_tokens !== undefined) return usage;
  if (usage.input_tokens === undefined && usage.output_tokens === undefined) return usage;
  const prompt = Number(usage.input_tokens ?? 0);
  const completion = Number(usage.output_tokens ?? 0);
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: Number(usage.total_tokens ?? prompt + completion) };
}

export function completionToSse(completion: any, model: string) {
  const choice = completion?.choices?.[0];
  if (!choice) {
    return Response.json({ error: { message: "Matilda returned no choices", type: "server_error", param: null, code: "upstream_invalid_response" } }, { status: 502, headers: { "cache-control": "no-store" } });
  }
  const id = typeof completion.id === "string" ? completion.id : `chatcmpl_${Date.now()}`;
  const created = Number.isFinite(completion.created) ? completion.created : Math.floor(Date.now() / 1000);
  const message = choice.message ?? choice.delta ?? {};
  const raw = message.content ?? "";
  const content = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.map((part: any) => typeof part?.text === "string" ? part.text : "").join("") : "";
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const events = [`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { role: "assistant", ...(content ? { content } : {}) }, finish_reason: null }] })}\n\n`];
  toolCalls.forEach((call: any, index: number) => {
    events.push(`data: ${JSON.stringify({
      id, object: "chat.completion.chunk", created, model,
      choices: [{ index: 0, delta: { tool_calls: [{ index, id: call.id, type: call.type || "function", function: { name: call.function?.name || "", arguments: call.function?.arguments || "" } }] }, finish_reason: null }],
    })}\n\n`);
  });
  const finishReason = choice.finish_reason || (toolCalls.length ? "tool_calls" : "stop");
  events.push(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\n`);
  const usage = normalizeUsage(completion.usage);
  if (usage) events.push(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage })}\n\n`);
  events.push("data: [DONE]\n\n");
  return new Response(events.join(""), { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}

export function translateChatRequest(input: unknown): CanonicalChat {
  return parseChatRequest(input);
}
