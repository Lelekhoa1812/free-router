import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALIASES, MODEL_BY_ID, type ModelProfile } from "@/lib/models/catalog";
import { searchExa } from "@/lib/providers/exa-search";
import { searchFirecrawl } from "@/lib/providers/firecrawl-search";
import { fetchJinaReader } from "@/lib/providers/jina-reader";
import { upstreamChat } from "@/lib/providers/openai";
import type { ProviderCredential } from "@/lib/providers/credentials";
import { readSearchResults } from "@/lib/providers/search-reading";
import { searchTavily } from "@/lib/providers/tavily-search";
import { runResearch, type ChatCall, type ResearchDeps, type ResearchEvent } from "@/lib/research/agent";
import { RESEARCH_DEFAULT_MODELS, resolveRoleModels } from "@/lib/research/settings";

/**
 * Live run of the research agent with real models, search providers and Reader, without the gateway's
 * database: each alias is tried model by model on slot 1 of its provider's key in .env, through the
 * gateway's own provider client. Run with
 * FREEROUTER_LIVE_RESEARCH_DIRECT=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Optional: RESEARCH_QUESTION, RESEARCH_SEARCH_MODELS, RESEARCH_ROUNDS, RESEARCH_OUT, RESEARCH_MODEL (one model or alias for every role).
 */
const LIVE = process.env.FREEROUTER_LIVE_RESEARCH_DIRECT === "1";
const KEY_ENV: Partial<Record<ModelProfile["provider"], string>> = { google: "GEMINI_API_KEY_1", nvidia: "NVIDIA_NIM_API_KEY_1", openrouter: "OPEN_ROUTER_API_KEY_1", groq: "GROQ_API_KEY_1", mistral: "MISTRAL_API_KEY_1", tokenharbor: "TOKENHARBOR_API_KEY_1", matilda: "MATILDA_API_KEY_1" };

function directChat(): ResearchDeps["chat"] {
  return async (call: ChatCall) => {
    const started = Date.now();
    const candidates = (ALIASES[call.model] || [call.model]).map((id) => MODEL_BY_ID.get(id)).filter((model): model is ModelProfile => Boolean(model && model.status === "ready" && model.text === "passed" && process.env[KEY_ENV[model.provider] ?? ""]));
    const errors: string[] = [];
    for (const profile of candidates) {
      const credential = { provider: profile.provider, slot: 1, secret: process.env[KEY_ENV[profile.provider]!]!, fields: {}, fingerprint: "live" } as unknown as ProviderCredential;
      try {
        const response = await upstreamChat(profile, credential, { model: profile.upstream, messages: [{ role: "system", content: call.system }, { role: "user", content: call.user }], max_completion_tokens: call.maxTokens, stream: true, stream_options: { include_usage: true } }, AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(call.signal ? [call.signal] : [])]));
        if (!response.ok || !response.body) { errors.push(`${profile.id} HTTP ${response.status}`); await response.body?.cancel().catch(() => undefined); continue; }
        const text = await response.text();
        let content = "";
        let usage: any;
        for (const line of text.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try { const event = JSON.parse(data); content += event.choices?.[0]?.delta?.content || ""; if (event.usage) usage = event.usage; } catch { /* skip */ }
        }
        if (!content.trim()) { errors.push(`${profile.id} empty`); continue; }
        return { content, resolvedModel: profile.id, usage, durationMs: Date.now() - started };
      } catch (error) { errors.push(`${profile.id} ${error instanceof Error ? error.name : "error"}`); }
    }
    throw new Error(`No model answered: ${errors.join("; ")}`);
  };
}

const SEARCH: Record<string, { key?: string; run: typeof searchExa }> = {
  "exa/search": { key: process.env.EXA_API_KEY_1, run: searchExa },
  "tavily/search": { key: process.env.TAVILY_API_KEY_1, run: searchTavily },
  "firecrawl/search": { key: process.env.FIRECRAWL_API_KEY_1, run: searchFirecrawl },
};

describe.skipIf(!LIVE)("research agent, live with direct provider calls", () => {
  it("produces a cited report from real models, searches and pages", async () => {
    const startedAt = Date.now();
    const deadlineAt = startedAt + 285_000;
    const events: (ResearchEvent & { at: number })[] = [];
    const one = process.env.RESEARCH_MODEL;
    const deps: ResearchDeps = {
      chat: directChat(),
      search: async ({ model, query, numResults, signal }) => {
        const started = Date.now();
        const value = await SEARCH[model].run({ request: { model, query, numResults, contents: "highlights" }, apiKey: SEARCH[model].key!, signal: signal ?? AbortSignal.timeout(30_000) });
        return { results: value.results, credits: value.credits ?? null, costUsd: value.costUsd, durationMs: Date.now() - started };
      },
      read: async ({ hits, maxChars, signal }) => {
        const outcomes = await readSearchResults({ requestId: "live", clientId: "live", results: hits.map((hit) => ({ ...hit, author: null, favicon: null })), count: hits.length, maxChars, deadlineAt: Date.now() + 60_000, signal, read: (async ({ url }: { url: string }) => {
          try { return { ok: true as const, page: await fetchJinaReader(url, AbortSignal.timeout(40_000)) }; }
          catch (error: any) { return { ok: false as const, response: Response.json({ error: { code: error?.code || "read_failed", message: String(error?.message) } }, { status: 422 }) }; }
        }) as any });
        return outcomes.map((outcome) => "page" in outcome ? { index: outcome.index, content: outcome.page.content, truncated: outcome.page.truncated, source: outcome.page.source } : { index: outcome.index, error: outcome.error.code });
      },
      now: Date.now,
    };
    const final = await runResearch({
      question: process.env.RESEARCH_QUESTION || "What changed in the Rust async ecosystem in 2026, and which runtime should a new web service choose?",
      models: resolveRoleModels(one ? { planner: one, reader: one, verifier: one, writer: one, reviewer: one } : RESEARCH_DEFAULT_MODELS),
      searchModels: (process.env.RESEARCH_SEARCH_MODELS || "exa/search,tavily/search").split(","),
      maxRounds: Number(process.env.RESEARCH_ROUNDS || 2),
      queriesPerRound: 3,
      resultsPerQuery: 5,
      pagesPerRound: 4,
      pageChars: 8_000,
      deadlineAt,
      today: new Date().toISOString().slice(0, 10),
    }, deps, (event) => {
      events.push({ ...event, at: Date.now() - startedAt });
      const t = `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
      if (event.type === "phase") console.log(`${t} ${event.message}`);
      if (event.type === "plan") console.log(`  plan ${event.subQuestions.map((item) => `${item.id}: ${item.question}`).join(" | ")}\n  queries ${event.queries.join(" | ")}`);
      if (event.type === "llm") console.log(`  ${t} llm ${event.role} ${event.resolvedModel || event.model} ${event.ok ? "ok" : `FAILED ${event.error}`} ${event.durationMs}ms in=${event.promptTokens} out=${event.completionTokens}`);
      if (event.type === "search") console.log(`  search ${event.model} "${event.query}" → ${event.results} (${event.newSources} new)${event.error ? ` ERROR ${event.error}` : ""}`);
      if (event.type === "read") console.log(`  read [${event.sourceId}] ${event.ok ? `${event.chars} chars via ${event.source}` : `failed ${event.error}`}`);
      if (event.type === "notes") console.log(`  notes [${event.sourceId}] +${event.added}`);
      if (event.type === "verify") console.log(`  verify ${event.coverage.map((item) => `${item.id}:${item.status}`).join(" ")} sufficient=${event.sufficient} next=${event.nextQueries.join(" | ")}`);
      if (event.type === "review") console.log(`  review ${event.review.verdict} score=${event.review.score} issues=${JSON.stringify(event.review.issues)} mechanical=${event.review.mechanical.join(" | ")}`);
    });
    if (process.env.RESEARCH_OUT) writeFileSync(process.env.RESEARCH_OUT, JSON.stringify({ final, events }, null, 2));
    console.log(JSON.stringify({ stopReason: final.stopReason, metrics: final.metrics, sources: final.sources.length, notes: final.notes.length }, null, 2));
    console.log(final.report);
    expect(final.notes.length).toBeGreaterThan(0);
    expect(final.report).toMatch(/\[\d+\]/);
    expect(final.metrics.durationMs).toBeLessThan(290_000);
  }, 300_000);
});
