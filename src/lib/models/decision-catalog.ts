export interface OpenRouterDecisionModel {
  id: string;
  provider: "openrouter";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

/**
 * Perplexity decision models served by OpenRouter's Decisions API. The `:free`
 * slugs are the only ones used: the paid slugs return 404 or 402 upstream, and a
 * request for a paid slug must never reach the account.
 */
export const OPENROUTER_DECISION_MODELS: OpenRouterDecisionModel[] = [
  {
    id: "perplexity/pplx-decider-v1.3:free",
    provider: "openrouter",
    upstream: "perplexity/pplx-decider-v1.3:free",
    label: "Perplexity Decider v1.3 (free)",
    status: "ready",
    evidence: "Live POST /api/alpha/decisions on 8 December 2026 returned typed noul and choice answers for all 8 repeated and 6 varied tickets, and 20 of 20 calls over six OpenRouter keys succeeded (p50 about 355 ms).",
  },
  {
    id: "perplexity/pplx-decider-flash-v1.3:free",
    provider: "openrouter",
    upstream: "perplexity/pplx-decider-flash-v1.3:free",
    label: "Perplexity Decider Flash v1.3 (free)",
    status: "ready",
    evidence: "Live POST /api/alpha/decisions on 8 December 2026 returned typed answers for all 8 repeated and 6 varied tickets, and 20 of 20 calls over six OpenRouter keys succeeded (p50 about 293 ms).",
  },
];

export const OPENROUTER_DECISION_MODEL_BY_ID = new Map(OPENROUTER_DECISION_MODELS.map((model) => [model.id, model]));
