/**
 * Explicit search bindings. Exa needs an API key per Providers slot; its free balance resets
 * monthly. The model is ready once a live probe with a configured key has passed; it is hidden from discovery while no slot can serve it.
 */
export type SearchProviderId = "exa";

export interface SearchModelProfile {
  id: string;
  kind: "search";
  provider: SearchProviderId;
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
    status: "ready",
    evidence: "Live probe 10 December 2026 with six Exa slots: the credential probe and one `auto` search with highlights passed on every slot, a domain filter and contents none were honoured, and an invalid key mapped to an invalid credential (FREEROUTER_LIVE_EXA suite, 14/14).",
  },
];

export const SEARCH_MODEL_BY_ID = new Map(SEARCH_MODELS.map((model) => [model.id, model]));
