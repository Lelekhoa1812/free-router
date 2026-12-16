import { describe, expect, it, vi } from "vitest";
import { runResearch, type ChatCall, type ResearchDeps, type ResearchEvent, type ResearchSettings } from "@/lib/research/agent";
import { buildResearchSettings, capReads, RESEARCH_DEPTHS, type ApiResearchRequest } from "@/lib/research/api";
import { deterministicOrchestrator, jevOrchestrator } from "@/lib/research/orchestrator";

/**
 * Deterministic eval for the research loop. Every provider here is a MOCK (test-only): the chat model, the search
 * provider and the page reader are scripted, so the run is repeatable and needs no keys. Each question names the
 * facets a good report must cover. The checks: every report paragraph carries a citation to a source that was read
 * and has notes; every citation resolves; the step, call and read budgets hold; and the run passes with the
 * deterministic orchestrator in place of Jev, at reduced depth.
 */
interface EvalQuestion { question: string; facets: string[] }

const EVAL_QUESTIONS: EvalQuestion[] = [
  { question: "How fast is Tokio compared with async-std for network servers?", facets: ["throughput", "latency"] },
  { question: "Which Postgres connection pooler suits a serverless app?", facets: ["pooling", "serverless"] },
  { question: "What are the trade-offs of SQLite WAL mode?", facets: ["concurrency", "durability"] },
  { question: "Is Kubernetes worth it for a five-person team?", facets: ["operations", "cost"] },
  { question: "How do LLM embedding dimensions affect retrieval cost?", facets: ["dimensions", "storage"] },
  { question: "What does the EU AI Act require of general-purpose models?", facets: ["obligations", "transparency"] },
  { question: "Which static site generator is fastest for 10,000 pages?", facets: ["build time", "incremental"] },
  { question: "How reliable are free-tier search APIs for research?", facets: ["quota", "reliability"] },
  { question: "What causes Node.js event loop lag in production?", facets: ["blocking", "monitoring"] },
  { question: "How should a team choose between Redis and Memcached?", facets: ["persistence", "data types"] },
];

/** Settings for the eval: the deep preset's limits, with a deadline far enough away that time never binds. */
function evalSettings(question: string, depth: ApiResearchRequest["depth"] = "deep", maxSources = 30): ResearchSettings {
  return buildResearchSettings({ query: question, depth, maxSources, stream: false }, { deadlineAt: Date.now() + 280_000, today: "2026-12-16", searchModels: ["exa/search", "tavily/search", "firecrawl/search"] });
}

/** MOCK chat model. It answers each role from the prompt it receives, so citations and quotes come from the fetched pages. */
function mockChatModel(question: EvalQuestion) {
  const calls: ChatCall[] = [];
  const chat = vi.fn(async (call: ChatCall) => {
    calls.push(call);
    let content = "{}";
    if (call.role === "planner") {
      content = JSON.stringify({ objective: question.question, sub_questions: question.facets.map((facet, index) => ({ id: `Q${index + 1}`, question: `What is known about ${facet}?` })), queries: question.facets.map((facet) => `${facet} ${question.question}`).slice(0, 4) });
    } else if (call.role === "reader") {
      const page = /<page>\n([\s\S]*?)\n<\/page>/.exec(call.user)?.[1] ?? "";
      const quote = page.split(". ")[0].slice(0, 160);
      content = JSON.stringify({ relevant: true, facts: quote ? [{ q: "Q1", fact: `The page states: ${quote}.`, quote }] : [] });
    } else if (call.role === "verifier") {
      content = JSON.stringify({ coverage: question.facets.map((_, index) => ({ id: `Q${index + 1}`, status: "answered", note: "" })), conflicts: [], sufficient: true, next_queries: [] });
    } else if (call.role === "writer") {
      // Cite only sources that have notes, one citation per facet paragraph.
      const noted = [...call.user.matchAll(/^\[(\d+)\].*— notes$/gm)].map((match) => Number(match[1]));
      const paragraphs = question.facets.map((facet, index) => `## ${facet}\nThe sources describe ${facet} for this question [${noted[index % Math.max(noted.length, 1)] ?? 1}].`);
      content = `${paragraphs.join("\n\n")}\n\n## Open questions\nNone found in the sources read.`;
    } else if (call.role === "reviewer") {
      content = JSON.stringify({ verdict: "pass", score: 8, issues: [], follow_up_queries: [] });
    }
    return { content, resolvedModel: `${call.model}-mock`, usage: { prompt_tokens: 50, completion_tokens: 20 }, durationMs: 1 };
  });
  return { chat, calls };
}

/** MOCK search provider: three results per query, spread over several hosts. */
function mockSearch() {
  let counter = 0;
  return vi.fn(async ({ query }: { query: string }) => ({
    results: [1, 2, 3].map((n) => ({ title: `${query} ${n}`, url: `https://host${counter++ % 5}.test/${encodeURIComponent(query).slice(0, 60)}/${n}`, publishedDate: "2026-11-01", highlights: [`snippet ${n}`] })),
    credits: 1,
    costUsd: null,
    durationMs: 1,
  }));
}

/** MOCK page reader: each page states the question's facets in its first sentence, so notes have real quotes. */
function mockRead(question: EvalQuestion) {
  return vi.fn(async ({ hits }: { hits: { url: string }[] }) => hits.map((hit, index) => ({
    index,
    content: `${question.facets.map((facet) => `Evidence on ${facet} from ${hit.url} with figures`).join(". ")}. Additional background text for this page. `.repeat(6),
    title: "page",
    finalUrl: hit.url,
    truncated: false,
    source: "reader" as const,
  })));
}

function depsFor(question: EvalQuestion, chat: ReturnType<typeof mockChatModel>["chat"], overrides: Partial<ResearchDeps> = {}): { deps: ResearchDeps; search: ReturnType<typeof mockSearch>; read: ReturnType<typeof mockRead> } {
  const search = mockSearch();
  const read = mockRead(question);
  return { deps: { chat, search, read, now: Date.now, ...overrides }, search, read };
}

async function runOne(question: EvalQuestion, options: { depth?: ApiResearchRequest["depth"]; maxSources?: number; orchestrator?: ResearchDeps["orchestrator"] } = {}) {
  const model = mockChatModel(question);
  const built = depsFor(question, model.chat, options.orchestrator ? { orchestrator: options.orchestrator } : {});
  const settings = evalSettings(question.question, options.depth ?? "deep", options.maxSources ?? 30);
  const events: ResearchEvent[] = [];
  const deps = capReads(built.deps, options.maxSources ?? 30);
  const final = await runResearch(settings, deps, (event) => events.push(event));
  return { final, settings, calls: model.calls, events, read: built.read };
}

/** Every paragraph of the report that is not a heading must cite a source; every citation must name a noted source. */
function citationProblems(report: string, notedIds: Set<number>): string[] {
  const problems: string[] = [];
  for (const paragraph of report.split(/\n\s*\n/).map((item) => item.trim()).filter((item) => item && !item.startsWith("#"))) {
    const cited = [...paragraph.matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1]));
    if (!cited.length) problems.push(`uncited paragraph: ${paragraph.slice(0, 60)}`);
    for (const id of cited) if (!notedIds.has(id)) problems.push(`citation [${id}] has no fetched note`);
  }
  return problems;
}

describe("research eval (mocked providers)", () => {
  it.each(EVAL_QUESTIONS.map((item, index) => [index, item] as const))("question %i: every claim is cited to a fetched source and the report covers the facets", async (_index, question) => {
    const { final } = await runOne(question);
    const notedIds = new Set(final.notes.map((note) => note.sourceId));
    expect(final.notes.length).toBeGreaterThan(0);
    expect(citationProblems(final.report, notedIds)).toEqual([]);
    for (const facet of question.facets) expect(final.report.toLowerCase()).toContain(facet.toLowerCase());
    expect(final.degraded.map((item) => item.code)).not.toContain("NO_EVIDENCE");
  });

  it("holds the step, call, read and time budgets on every question", async () => {
    for (const question of EVAL_QUESTIONS) {
      const { final, settings, calls, read, events } = await runOne(question, { maxSources: 12 });
      const maxRounds = settings.maxRounds;
      expect(final.metrics.rounds).toBeLessThanOrEqual(maxRounds + 1); // one extra gap round after review is allowed
      expect(calls.length).toBeLessThanOrEqual(settings.maxLlmCalls!);
      const pagesRequested = read.mock.calls.reduce((sum, [input]) => sum + input.hits.length, 0);
      expect(pagesRequested).toBeLessThanOrEqual(12);
      expect(final.metrics.durationMs).toBeLessThanOrEqual(280_000);
      expect(events.at(-1)?.type).toBe("final");
    }
  });

  it("stops at the call budget and says so, rather than exceeding it", async () => {
    const question = EVAL_QUESTIONS[0];
    const model = mockChatModel(question);
    const built = depsFor(question, model.chat);
    const settings = { ...evalSettings(question.question, "deep"), maxLlmCalls: 3 };
    const final = await runResearch(settings, capReads(built.deps, 30), () => undefined);
    expect(model.calls.length).toBeLessThanOrEqual(3);
    expect(final.degraded.map((item) => item.code)).toContain("CALL_BUDGET");
  });

  it("passes the same questions with the deterministic orchestrator at quick depth, with fewer calls", async () => {
    for (const question of EVAL_QUESTIONS) {
      const quick = await runOne(question, { depth: "quick", orchestrator: deterministicOrchestrator });
      const notedIds = new Set(quick.final.notes.map((note) => note.sourceId));
      expect(citationProblems(quick.final.report, notedIds)).toEqual([]);
      // One extra gap round after review is allowed, as in the deep run.
      expect(quick.final.metrics.rounds).toBeLessThanOrEqual(RESEARCH_DEPTHS.quick.maxRounds + 1);
      expect(quick.calls.length).toBeLessThanOrEqual(RESEARCH_DEPTHS.quick.maxLlmCalls);
    }
  });

  it("keeps the verifier's verdict when the Jev decision model is down, and says so", async () => {
    const question = EVAL_QUESTIONS[4];
    const jevDown = jevOrchestrator(async () => ({ ok: false, body: null }));
    const { final, events } = await runOne(question, { orchestrator: jevDown });
    const notedIds = new Set(final.notes.map((note) => note.sourceId));
    expect(citationProblems(final.report, notedIds)).toEqual([]);
    expect(final.degraded.map((item) => item.code)).toContain("ORCHESTRATOR_UNAVAILABLE");
    expect(events.some((event) => event.type === "decision")).toBe(false);
  });

  it("lets a Jev veto add a search round, and records the decision", async () => {
    const question = EVAL_QUESTIONS[6];
    const veto = jevOrchestrator(async () => ({ ok: true, body: { answers: [{ type: "predicate", name: "sufficient", probability: 0.2 }] } }));
    const { events } = await runOne(question, { orchestrator: veto, depth: "standard" });
    const decision = events.find((event) => event.type === "decision");
    expect(decision).toMatchObject({ type: "decision", source: "jev", sufficient: false, probability: 0.2 });
  });
});
