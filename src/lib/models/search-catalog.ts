export interface SearchModelProfile {
  id: string;
  kind: "search";
  provider: "serper";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const SEARCH_MODELS: SearchModelProfile[] = [
  {
    id: "serper/search",
    kind: "search",
    provider: "serper",
    upstream: "search",
    label: "Serper Google Search API",
    status: "ready",
    evidence: "Generous 2,500 free search queries via Serper API endpoint.",
  },
];

export const SEARCH_MODEL_BY_ID = new Map(SEARCH_MODELS.map((m) => [m.id, m]));
