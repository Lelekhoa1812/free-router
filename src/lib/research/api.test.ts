import { describe, expect, it, vi } from "vitest";
import type { ResearchDeps } from "@/lib/research/agent";
import { buildResearchSettings, capReads, RESEARCH_DEPTHS, toApiResponse, validateApiResearchBody } from "@/lib/research/api";

describe("validateApiResearchBody", () => {
  it("applies the standard depth, 30 sources and no streaming by default", () => {
    expect(validateApiResearchBody({ query: " What is Tokio? " })).toEqual({ request: { query: "What is Tokio?", depth: "standard", maxSources: 30, stream: false } });
  });

  it("names the first bad field with a stable code", () => {
    expect(validateApiResearchBody({})).toMatchObject({ error: { code: "invalid_request", param: "query" } });
    expect(validateApiResearchBody({ query: "x", depth: "forever" })).toMatchObject({ error: { param: "depth" } });
    expect(validateApiResearchBody({ query: "x", max_sources: 0 })).toMatchObject({ error: { param: "max_sources" } });
    expect(validateApiResearchBody({ query: "x", max_sources: 61 })).toMatchObject({ error: { param: "max_sources" } });
    expect(validateApiResearchBody({ query: "x", stream: "yes" })).toMatchObject({ error: { param: "stream" } });
    expect(validateApiResearchBody({ query: "x", model: "fr-quality" })).toMatchObject({ error: { code: "unsupported_parameter", param: "model" } });
    expect(validateApiResearchBody(["x"])).toMatchObject({ error: { param: "body" } });
  });

  it("refuses a question longer than the research limit", () => {
    expect(validateApiResearchBody({ query: "x".repeat(2_001) })).toMatchObject({ error: { param: "query" } });
  });
});

describe("buildResearchSettings", () => {
  it("maps each depth to its own limits and never exceeds the route's call budget", () => {
    const settings = buildResearchSettings({ query: "q", depth: "quick", maxSources: 10, stream: false }, { deadlineAt: 1, today: "2026-12-16", searchModels: ["exa/search"] });
    expect(settings).toMatchObject({ maxRounds: RESEARCH_DEPTHS.quick.maxRounds, maxLlmCalls: RESEARCH_DEPTHS.quick.maxLlmCalls, searchModels: ["exa/search"] });
    expect(RESEARCH_DEPTHS.deep.maxLlmCalls).toBeGreaterThan(RESEARCH_DEPTHS.standard.maxLlmCalls);
  });
});

describe("capReads", () => {
  it("stops sending pages to the reader once the source budget is spent", async () => {
    const read = vi.fn(async ({ hits }: { hits: { url: string }[] }) => hits.map((_, index) => ({ index })));
    const deps = capReads({ chat: vi.fn(), search: vi.fn(), read, now: Date.now } as unknown as ResearchDeps, 5);
    const hits = (n: number) => Array.from({ length: n }, (_, i) => ({ title: null, url: `https://a${i}.test`, publishedDate: null }));
    expect(await deps.read({ hits: hits(3), maxChars: 1000 })).toHaveLength(3);
    expect(await deps.read({ hits: hits(4), maxChars: 1000 })).toHaveLength(2);
    expect(await deps.read({ hits: hits(4), maxChars: 1000 })).toHaveLength(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.reduce((sum, [input]) => sum + input.hits.length, 0)).toBe(5);
  });
});

describe("toApiResponse", () => {
  it("exposes sources, coverage, decisions and usage in snake_case, with no prompt or page text beyond the report", () => {
    const final = {
      type: "final" as const,
      report: "Answer [1].",
      sources: [{ id: 1, url: "https://a.test", title: "A", snippet: "s", publishedDate: null, query: "q", searchModel: "exa/search", round: 1, status: "read" as const, readSource: "reader" as const }],
      notes: [],
      coverage: [{ id: "Q1", status: "answered" as const, note: "" }],
      review: null,
      metrics: { llmCalls: 4, promptTokens: 10, completionTokens: 5, searches: 2, searchFailures: 0, searchCredits: 2, searchCostUsd: 0, pagesRead: 1, readFailures: 0, rounds: 1, durationMs: 9, citedSources: 1, citedWithNotes: 0 },
      stopReason: "Verifier judged the evidence sufficient",
      degraded: [],
    };
    const body = toApiResponse("fr_1", { query: "q", depth: "quick", maxSources: 5, stream: false }, final, [{ type: "decision", round: 1, source: "deterministic", sufficient: true, probability: null, reason: "ok" }]);
    expect(body).toMatchObject({ id: "fr_1", object: "research", report: "Answer [1].", stop_reason: "Verifier judged the evidence sufficient", sources: [{ id: 1, read_source: "reader", published_date: null }], decisions: [{ source: "deterministic", round: 1 }], usage: { llm_calls: 4, pages_read: 1, cited_sources: 1 } });
    expect(JSON.stringify(body)).not.toContain("snippet");
  });
});
