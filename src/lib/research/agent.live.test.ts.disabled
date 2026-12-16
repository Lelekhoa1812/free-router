import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runResearch, type ResearchEvent } from "@/lib/research/agent";
import { gatewayResearchDeps } from "@/lib/research/gateway-deps";
import { RESEARCH_DEFAULT_MODELS, resolveRoleModels } from "@/lib/research/settings";

/**
 * Live run of the research agent through the gateway's real chat, search and Reader routes, using the
 * database and provider slots in .env (the same records and quota a Playground run uses). Run with
 * FREEROUTER_LIVE_RESEARCH=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Optional: RESEARCH_QUESTION, RESEARCH_SEARCH_MODELS (comma list), RESEARCH_ROUNDS, RESEARCH_OUT (path for the event log).
 */
const LIVE = process.env.FREEROUTER_LIVE_RESEARCH === "1";

describe.skipIf(!LIVE)("research agent, live through the gateway", () => {
  it("produces a cited report from real searches and pages", async () => {
    const startedAt = Date.now();
    const deadlineAt = startedAt + 285_000;
    const events: (ResearchEvent & { at: number })[] = [];
    const final = await runResearch({
      question: process.env.RESEARCH_QUESTION || "What changed in the Rust async ecosystem in 2026, and which runtime should a new web service choose?",
      models: resolveRoleModels(RESEARCH_DEFAULT_MODELS),
      searchModels: (process.env.RESEARCH_SEARCH_MODELS || "exa/search,tavily/search").split(","),
      maxRounds: Number(process.env.RESEARCH_ROUNDS || 2),
      queriesPerRound: 3,
      resultsPerQuery: 5,
      pagesPerRound: 4,
      pageChars: 8_000,
      deadlineAt,
      today: new Date().toISOString().slice(0, 10),
    }, gatewayResearchDeps({ origin: "http://freerouter.internal", requestId: `fr_live_research_${startedAt}`, deadlineAt }), (event) => {
      events.push({ ...event, at: Date.now() - startedAt });
      if (event.type === "phase") console.log(`${((Date.now() - startedAt) / 1000).toFixed(1)}s ${event.message}`);
      if (event.type === "llm") console.log(`  llm ${event.role} ${event.resolvedModel || event.model} ${event.ok ? "ok" : `FAILED ${event.error}`} ${event.durationMs}ms`);
      if (event.type === "search") console.log(`  search ${event.model} "${event.query}" → ${event.results} (${event.newSources} new)${event.error ? ` ERROR ${event.error}` : ""}`);
      if (event.type === "read") console.log(`  read [${event.sourceId}] ${event.ok ? `${event.chars} chars via ${event.source}` : `failed ${event.error}`}`);
      if (event.type === "verify") console.log(`  verify ${event.coverage.map((item) => `${item.id}:${item.status}`).join(" ")} sufficient=${event.sufficient} next=${event.nextQueries.length}`);
      if (event.type === "review") console.log(`  review ${event.review.verdict} score=${event.review.score} issues=${event.review.issues.length} mechanical=${event.review.mechanical.join(" | ")}`);
    });
    if (process.env.RESEARCH_OUT) writeFileSync(process.env.RESEARCH_OUT, JSON.stringify({ final, events }, null, 2));
    console.log(JSON.stringify({ stopReason: final.stopReason, metrics: final.metrics, sources: final.sources.length, notes: final.notes.length }, null, 2));
    console.log(final.report);
    expect(final.metrics.searches).toBeGreaterThan(0);
    expect(final.notes.length).toBeGreaterThan(0);
    expect(final.report).toMatch(/\[\d+\]/);
    expect(final.metrics.durationMs).toBeLessThan(290_000);
  }, 300_000);
});
