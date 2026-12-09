/**
 * Explicit search bindings. Exa needs an API key per Providers slot; its free balance resets
 * monthly. The model stays unavailable until a live probe with a configured key passes.
 */
export interface SearchModelProfile {
  id: string;
  kind: "search";
  provider: "exa";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const SEARCH_MODELS: SearchModelProfile[] = [
  {
    id: "exa/search",
    kind: "search",
    provider: "exa",
    upstream: "auto",
    label: "Exa web search",
    status: "unavailable",
    evidence: "Pending a live probe with a configured Exa key.",
  },
];

export const SEARCH_MODEL_BY_ID = new Map(SEARCH_MODELS.map((model) => [model.id, model]));
