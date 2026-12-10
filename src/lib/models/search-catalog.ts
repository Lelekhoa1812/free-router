/**
 * Explicit search bindings. Exa needs an API key per Providers slot; its free balance resets
 * monthly. The model is ready once a live probe with a configured key has passed; it is hidden from discovery while no slot can serve it.
 */
export type SearchProviderId = "exa" | "tavily" | "firecrawl";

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
  {
    id: "tavily/search",
    kind: "search",
    provider: "tavily",
    upstream: "basic",
    label: "Tavily web search",
    status: "ready",
    evidence: "Request body and response mapping verified live on 10 December 2026 through Tavily's keyless mode (basic depth, domain and date filters, usage credits, favicon and published date); a bogus key returned the documented 401. Live probe 10 December 2026 with six Tavily keys: the usage check and one basic search (one credit) passed on every slot (FREEROUTER_LIVE_TAVILY suite, 16/16). Free Researcher plan: 1,000 credits a month, no card; a basic search is one credit.",
  },
  {
    id: "firecrawl/search",
    kind: "search",
    provider: "firecrawl",
    upstream: "web",
    label: "Firecrawl web search",
    status: "ready",
    evidence: "Request body and response mapping verified live on 10 December 2026 through Firecrawl's keyless tier (limit, includeDomains, custom date range, highlights on and off, two credits a search); a bogus key returned the documented 401. Live probe 10 December 2026 with six Firecrawl keys: the credit-usage check and one two-credit search passed on every slot (FREEROUTER_LIVE_FIRECRAWL suite, 16/16). Free plan: 1,000 credits a month, no card, no pay-as-you-go; page text is not offered because every page read costs a credit.",
  },
];

export const SEARCH_MODEL_BY_ID = new Map(SEARCH_MODELS.map((model) => [model.id, model]));
