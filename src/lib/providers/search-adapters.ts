import type { SearchProviderId } from "@/lib/models/search-catalog";
import { searchExa } from "@/lib/providers/exa-search";
import type { SearchResponse } from "@/lib/providers/search-shared";
import type { AdmissionLimits } from "@/lib/redis";
import type { SearchRequest } from "@/lib/search-requests";

/** What the search router needs to know about one search provider. */
export interface SearchAdapter {
  provider: SearchProviderId;
  /** Human name used in error messages. */
  label: string;
  /** Per-slot pacing: a gateway guard well inside the provider's own plan limit. */
  slotLimits: AdmissionLimits;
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
};
