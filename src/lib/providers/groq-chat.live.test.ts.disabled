import { describe, expect, it } from "vitest";
import { MODEL_BY_ID } from "@/lib/models/catalog";
import { probeProviderCredential, type ProviderCredential } from "@/lib/providers/credentials";
import { upstreamChat } from "@/lib/providers/openai";
import { normalizeChatEvent, parseSseData } from "@/lib/providers/sse";

/**
 * Sends real requests through FreeRouter's own Groq path (the credential probe, buildProviderChatBody,
 * upstreamChat and the SSE normaliser) with every configured slot (GROQ_API_KEY_1..9). Run with
 * FREEROUTER_LIVE_GROQ=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Each slot spends two of its 1,000 free requests a day.
 */
const SLOTS = Array.from({ length: 9 }, (_, index) => ({ slot: index + 1, secret: process.env[`GROQ_API_KEY_${index + 1}`] })).filter((entry): entry is { slot: number; secret: string } => Boolean(entry.secret));
const LIVE = process.env.FREEROUTER_LIVE_GROQ === "1" && SLOTS.length > 0;

const credential = (slot: number, secret: string): ProviderCredential => ({ provider: "groq", label: `Groq slot ${slot}`, slot, secret, fields: {}, fingerprint: `live-${slot}` });

async function collect(response: Response, model: string) {
  const state = { toolIndex: new Map<string, number>(), toolCallId: new Map<string, string>(), toolIds: new Map<number, Set<string>>(), finished: new Set<number>() };
  const text = await response.text();
  let content = "";
  let finish: string | null = null;
  let done = false;
  let usage: any;
  const toolArgs: string[] = [];
  for (const event of text.split(/\r?\n\r?\n/)) {
    for (const data of parseSseData(event)) {
      if (data === "[DONE]") { done = true; continue; }
      const normalized = normalizeChatEvent(JSON.parse(data), model, state, true);
      if (!normalized) continue;
      if (normalized.usage) usage = normalized.usage;
      for (const choice of normalized.choices ?? []) {
        if (typeof choice.delta?.content === "string") content += choice.delta.content;
        for (const call of choice.delta?.tool_calls ?? []) toolArgs.push(call.function?.arguments ?? "");
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    }
  }
  return { content, finish, done, usage, toolArgs: toolArgs.join("") };
}

describe.skipIf(!LIVE)("Groq live chat through the gateway code", () => {
  const profile = MODEL_BY_ID.get("groq/openai/gpt-oss-20b")!;

  it.each(SLOTS)("slot $slot: the dashboard credential probe accepts the key", async ({ secret }) => {
    expect(await probeProviderCredential("groq", secret)).toMatchObject({ ok: true, status: 200 });
  }, 20_000);

  it.each(SLOTS)("slot $slot: streams a normalised reply with usage and a finish reason", async ({ slot, secret }) => {
    const response = await upstreamChat(profile, credential(slot, secret), { model: profile.id, messages: [{ role: "user", content: "Reply with exactly: FR_GROQ_OK" }], max_completion_tokens: 256 } as any, AbortSignal.timeout(45_000));
    expect(response.status).toBe(200);
    const result = await collect(response, profile.id);
    expect(result.content).toContain("FR_GROQ_OK");
    expect(result.finish).toBe("stop");
    expect(result.done).toBe(true);
    expect(result.usage?.total_tokens).toBeGreaterThan(0);
  }, 60_000);

  it("streams a forced tool call and reports finish_reason tool_calls (slot 1)", async () => {
    const response = await upstreamChat(profile, credential(SLOTS[0].slot, SLOTS[0].secret), {
      model: profile.id,
      messages: [{ role: "user", content: "What is the weather in Sydney?" }],
      tools: [{ type: "function", function: { name: "get_weather", description: "Current weather for a city", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }],
      tool_choice: { type: "function", function: { name: "get_weather" } },
      max_completion_tokens: 256,
    } as any, AbortSignal.timeout(45_000));
    expect(response.status).toBe(200);
    const result = await collect(response, profile.id);
    expect(JSON.parse(result.toolArgs).city).toBeTruthy();
    expect(result.finish).toBe("tool_calls");
  }, 60_000);

  it("maps a rejected key to a 401 the router treats as an invalid credential", async () => {
    const response = await upstreamChat(profile, credential(0, "gsk_invalid_freerouter_probe"), { model: profile.id, messages: [{ role: "user", content: "hi" }] } as any, AbortSignal.timeout(30_000));
    expect(response.status).toBe(401);
  }, 40_000);
});
