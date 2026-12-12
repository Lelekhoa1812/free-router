import type { SearchProviderId } from "@/lib/models/search-catalog";
import { searchExa } from "@/lib/providers/exa-search";
import { searchFirecrawl, validateFirecrawlRequest } from "@/lib/providers/firecrawl-search";
import type { SearchProviderError } from "@/lib/providers/search-shared";
import { searchTavily } from "@/lib/providers/tavily-search";
import type { SearchResponse } from "@/lib/providers/search-shared";
import type { AdmissionLimits } from "@/lib/coordination";
import type { SearchRequest } from "@/lib/search-requests";

/** What the search router needs to know about one search provider. */
export interface SearchAdapter {
  provider: SearchProviderId;
  /** Human name used in error messages. */
  label: string;
  /** Per-slot pacing: a gateway guard well inside the provider's own plan limit. */
  slotLimits: AdmissionLimits;
  /** Refuses, before any quota is reserved, a request this provider cannot serve cheaply. */
  validate?(request: SearchRequest): SearchProviderError | null;
  search(input: { request: SearchRequest; apiKey: string; signal: AbortSignal }): Promise<SearchResponse>;
}

export const SEARCH_ADAPTERS: Record<SearchProviderId, SearchAdapter> = {
  exa: {
    provider: "exa",
    label: "Exa",
    // Exa's Starter plan allows 10 searches a second per team; the gateway keeps each slot well inside that.
    slotLimits: { providerPerMinute: 60, bindingPerMinute: 60, providerConcurrency: 2 },
    search: searchExa,
  },
  tavily: {
    provider: "tavily",
    label: "Tavily",
    // The free Researcher plan allows 100 requests a minute per organisation, shared by every key.
    slotLimits: { providerPerMinute: 60, bindingPerMinute: 60, providerConcurrency: 4 },
    search: searchTavily,
  },
  firecrawl: {
    provider: "firecrawl",
    label: "Firecrawl",
    // The free plan allows 10 searches a minute and 2 concurrent browsers per team, shared by every key.
    slotLimits: { providerPerMinute: 8, bindingPerMinute: 8, providerConcurrency: 2 },
    validate: validateFirecrawlRequest,
    search: searchFirecrawl,
  },
};
