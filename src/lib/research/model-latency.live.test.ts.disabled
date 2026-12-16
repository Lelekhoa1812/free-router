import { describe, it } from "vitest";
import { MODEL_BY_ID, type ModelProfile } from "@/lib/models/catalog";
import { upstreamChat } from "@/lib/providers/openai";
import { parseJsonObject } from "@/lib/research/json";

/** Times a planner-style JSON prompt on candidate models with slot-1 keys. FREEROUTER_LIVE_RESEARCH_LATENCY=1 to run. */
const LIVE = process.env.FREEROUTER_LIVE_RESEARCH_LATENCY === "1";
const KEY_ENV: Partial<Record<ModelProfile["provider"], string>> = { google: "GEMINI_API_KEY_1", nvidia: "NVIDIA_NIM_API_KEY_1", openrouter: "OPEN_ROUTER_API_KEY_1", groq: "GROQ_API_KEY_1", mistral: "MISTRAL_API_KEY_1", tokenharbor: "TOKENHARBOR_API_KEY_1", matilda: "MATILDA_API_KEY_1" };
const IDS = (process.env.MODELS || "google/gemini-3.6-flash,google/gemini-3.5-flash,google/gemini-3.5-flash-lite,groq/openai/gpt-oss-120b,groq/openai/gpt-oss-20b,tokenharbor/deepseek-v4.1-flash:free,mistral/ministral-14b-2512,nvidia/poolside/laguna-xs-2.1,nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b,openrouter/dots-studio/dots-3-note-preview:free").split(",");
const system = 'You are the planner of a web research agent. Today is 2026-12-11.\nBreak the question into 2 to 5 sub-questions, then write up to 3 keyword web search queries.\nReply with JSON only: {"objective": string, "sub_questions": [{"id": "Q1", "question": string}], "queries": [string]}';

describe.skipIf(!LIVE)("model latency for research roles", () => {
  it("times each model", async () => {
    await Promise.all(IDS.map(async (id) => {
      const profile = MODEL_BY_ID.get(id);
      const key = profile && process.env[KEY_ENV[profile.provider] ?? ""];
      if (!profile || !key) { console.log(`${id}: no profile/key`); return; }
      const started = Date.now();
      try {
        const response = await upstreamChat(profile, { secret: key } as any, { model: profile.upstream, messages: [{ role: "system", content: system }, { role: "user", content: "Question: Which Rust async runtime should a new web service choose in 2026?" }], max_completion_tokens: 900, stream: true, stream_options: { include_usage: true } }, AbortSignal.timeout(90_000));
        const text = await response.text();
        let content = ""; let usage: any;
        for (const line of text.split(/\r?\n/)) { if (!line.startsWith("data:")) continue; const data = line.slice(5).trim(); if (!data || data === "[DONE]") continue; try { const e = JSON.parse(data); content += e.choices?.[0]?.delta?.content || ""; if (e.usage) usage = e.usage; } catch { /* */ } }
        console.log(`${id}: HTTP ${response.status} ${Date.now() - started}ms out=${usage?.completion_tokens} json=${Boolean(parseJsonObject(content))} chars=${content.length}`);
      } catch (error) { console.log(`${id}: ${error instanceof Error ? error.name : "error"} ${Date.now() - started}ms`); }
    }));
  }, 120_000);
});
