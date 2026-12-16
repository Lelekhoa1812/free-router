import { RESEARCH_LIMITS, type Degraded, type ResearchDeps, type ResearchEvent, type ResearchMetrics, type ResearchSettings, type Source } from "@/lib/research/agent";
import { RESEARCH_DEFAULT_MODELS, resolveRoleModels } from "@/lib/research/settings";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";

/**
 * Pure request and response handling for POST /v1/research. The route wires the gateway; this file only decides
 * what a request may ask for and what the caller receives, so it can be tested without providers.
 */
export const RESEARCH_DEPTHS = {
  quick: { maxRounds: 1, queriesPerRound: 2, resultsPerQuery: 5, pagesPerRound: 3, maxLlmCalls: 20 },
  standard: { maxRounds: 2, queriesPerRound: 4, resultsPerQuery: 8, pagesPerRound: 6, maxLlmCalls: 40 },
  deep: { maxRounds: RESEARCH_LIMITS.maxRounds, queriesPerRound: RESEARCH_LIMITS.queriesPerRound, resultsPerQuery: RESEARCH_LIMITS.resultsPerQuery, pagesPerRound: RESEARCH_LIMITS.pagesPerRound, maxLlmCalls: 80 },
} as const;
export type ResearchDepth = keyof typeof RESEARCH_DEPTHS;
/** Search models a research run may spread queries over. The caller does not choose them. */
export const RESEARCH_API_SEARCH_MODELS = ["exa/search", "tavily/search", "firecrawl/search"] as const;
export const RESEARCH_API_MAX_SOURCES = 60;
const ALLOWED_FIELDS = new Set(["query", "depth", "max_sources", "stream"]);

export interface ApiResearchRequest { query: string; depth: ResearchDepth; maxSources: number; stream: boolean }
export interface ApiResearchInvalid { status: number; code: string; message: string; param: string }

export function validateApiResearchBody(body: unknown): { request?: ApiResearchRequest; error?: ApiResearchInvalid } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: { status: 400, code: "invalid_request", message: "Request body must be a JSON object.", param: "body" } };
  const input = body as Record<string, unknown>;
  for (const field of Object.keys(input)) {
    if (!ALLOWED_FIELDS.has(field)) return { error: { status: 400, code: "unsupported_parameter", message: `Unknown field ${field}.`, param: field } };
  }
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (!query) return { error: { status: 400, code: "invalid_request", message: "query is required.", param: "query" } };
  if (query.length > RESEARCH_LIMITS.maxQuestionChars) return { error: { status: 400, code: "invalid_request", message: `query must be at most ${RESEARCH_LIMITS.maxQuestionChars} characters.`, param: "query" } };

  const depth = input.depth === undefined ? "standard" : input.depth;
  if (typeof depth !== "string" || !(depth in RESEARCH_DEPTHS)) return { error: { status: 400, code: "invalid_request", message: "depth must be quick, standard or deep.", param: "depth" } };

  const maxSources = input.max_sources === undefined ? 30 : input.max_sources;
  if (typeof maxSources !== "number" || !Number.isInteger(maxSources) || maxSources < 1 || maxSources > RESEARCH_API_MAX_SOURCES) {
    return { error: { status: 400, code: "invalid_request", message: `max_sources must be an integer from 1 to ${RESEARCH_API_MAX_SOURCES}.`, param: "max_sources" } };
  }
  const stream = input.stream === undefined ? false : input.stream;
  if (typeof stream !== "boolean") return { error: { status: 400, code: "invalid_request", message: "stream must be true or false.", param: "stream" } };
  return { request: { query, depth: depth as ResearchDepth, maxSources, stream } };
}

/** Search models that are ready now. Empty means no research run can start. */
export function readyResearchSearchModels(): string[] {
  return RESEARCH_API_SEARCH_MODELS.filter((id) => SEARCH_MODEL_BY_ID.get(id)?.status === "ready");
}

export function buildResearchSettings(request: ApiResearchRequest, input: { deadlineAt: number; today: string; searchModels: string[] }): ResearchSettings {
  const depth = RESEARCH_DEPTHS[request.depth];
  return {
    question: request.query,
    models: resolveRoleModels(RESEARCH_DEFAULT_MODELS),
    searchModels: input.searchModels,
    maxRounds: depth.maxRounds,
    queriesPerRound: depth.queriesPerRound,
    resultsPerQuery: depth.resultsPerQuery,
    pagesPerRound: depth.pagesPerRound,
    pageChars: RESEARCH_LIMITS.maxPageChars,
    deadlineAt: input.deadlineAt,
    today: input.today,
    maxLlmCalls: depth.maxLlmCalls,
  };
}

/**
 * Caps the pages read across the whole run at maxSources. Reads beyond the cap are never sent to Reader, so the
 * budget holds even when the loop would otherwise read more pages.
 */
export function capReads(deps: ResearchDeps, maxSources: number): ResearchDeps {
  let remaining = maxSources;
  return {
    ...deps,
    async read(input) {
      if (remaining <= 0) return [];
      const hits = input.hits.slice(0, remaining);
      remaining -= hits.length;
      return deps.read({ ...input, hits });
    },
  };
}

export interface ApiResearchResponse {
  id: string;
  object: "research";
  query: string;
  depth: ResearchDepth;
  report: string;
  stop_reason: string;
  sources: { id: number; url: string; title: string; published_date: string | null; status: Source["status"]; read_source: string | null; read_error: string | null }[];
  coverage: { id: string; status: string; note: string }[];
  decisions: { source: string; sufficient: boolean; probability: number | null; reason: string; round: number }[];
  review: { verdict: string; score: number | null; issues: { type: string; detail: string }[] } | null;
  degraded: Degraded[];
  usage: { llm_calls: number; prompt_tokens: number; completion_tokens: number; searches: number; search_failures: number; search_credits: number; search_cost_usd: number; pages_read: number; read_failures: number; rounds: number; duration_ms: number; cited_sources: number; cited_with_notes: number };
}

export function toApiResponse(id: string, request: ApiResearchRequest, final: Extract<ResearchEvent, { type: "final" }>, decisions: Extract<ResearchEvent, { type: "decision" }>[]): ApiResearchResponse {
  const m: ResearchMetrics = final.metrics;
  return {
    id,
    object: "research",
    query: request.query,
    depth: request.depth,
    report: final.report,
    stop_reason: final.stopReason,
    sources: final.sources.map((source) => ({ id: source.id, url: source.url, title: source.title, published_date: source.publishedDate, status: source.status, read_source: source.readSource ?? null, read_error: source.readError ?? null })),
    coverage: final.coverage.map((item) => ({ id: item.id, status: item.status, note: item.note })),
    decisions: decisions.map((item) => ({ source: item.source, sufficient: item.sufficient, probability: item.probability, reason: item.reason, round: item.round })),
    review: final.review ? { verdict: final.review.verdict, score: final.review.score, issues: final.review.issues } : null,
    degraded: final.degraded,
    usage: {
      llm_calls: m.llmCalls, prompt_tokens: m.promptTokens, completion_tokens: m.completionTokens, searches: m.searches, search_failures: m.searchFailures,
      search_credits: m.searchCredits, search_cost_usd: m.searchCostUsd, pages_read: m.pagesRead, read_failures: m.readFailures, rounds: m.rounds, duration_ms: m.durationMs,
      cited_sources: m.citedSources ?? 0, cited_with_notes: m.citedWithNotes ?? 0,
    },
  };
}
