import type { SearchRequest } from "@/lib/search-requests";
import { SearchProviderError, readBoundedJson, retryAfterSeconds, safeUrl, str, type SearchResponse, type SearchResultItem } from "@/lib/providers/search-shared";

/**
 * Firecrawl web search. Facts from Firecrawl's API reference and live probes on 2026-12-10: auth is
 * `Authorization: Bearer fc-…`; errors are `{"success":false,"error":"…"}` with `details` on validation errors; the
 * free plan is 1,000 credits a month with no card and no pay-as-you-go, so it stops with 402 when spent. A search
 * costs 2 credits per 10 results, and every scraped page adds a credit, so page text is not offered. Firecrawl also
 * serves search with no Authorization header at all (a keyless per-IP tier), so this adapter never sends a
 * placeholder token: a missing or bogus bearer is a 401, not a fallback. `GET /v2/team/credit-usage` is the
 * credit-free key check and is refused in keyless mode, so a 200 proves a real key.
 */
export const FIRECRAWL_SEARCH_URL = "https://api.firecrawl.dev/v2/search";
export const FIRECRAWL_CREDIT_URL = "https://api.firecrawl.dev/v2/team/credit-usage";
/** Firecrawl documents a 500-character query limit. */
export const FIRECRAWL_QUERY_MAX_CHARS = 500;
/** Characters of the snippet returned as a highlight. With `highlights: false` it is about 150, so this is only a guard. */
const HIGHLIGHT_MAX_CHARS = 2_000;
/** A refused call costs no credit, and the free plan renews monthly on a date only credit-usage reports, so the bench corrects itself daily. */
const SPENT_BENCH_SECONDS = 24 * 3_600;

/** Rejects what this provider cannot do cheaply, before any quota is reserved. */
export function validateFirecrawlRequest(request: SearchRequest): SearchProviderError | null {
  if (request.contents === "text") {
    return new SearchProviderError(400, "unsupported_parameter", "Firecrawl bills a credit for every page it reads, so contents must be highlights or none for this model.", { param: "contents" });
  }
  if (request.query.length > FIRECRAWL_QUERY_MAX_CHARS) {
    return new SearchProviderError(400, "invalid_query", `query must be at most ${FIRECRAWL_QUERY_MAX_CHARS} characters for this model.`, { param: "query" });
  }
  return null;
}

/** MM/DD/YYYY in UTC, the format Firecrawl's custom date range takes. */
function usDate(iso: string) {
  const date = new Date(iso);
  return `${String(date.getUTCMonth() + 1).padStart(2, "0")}/${String(date.getUTCDate()).padStart(2, "0")}/${date.getUTCFullYear()}`;
}

/** At most ten results keeps a search at two credits. `highlights: false` always: with it on, Firecrawl returns kilobytes of page markdown as the description; off, it returns a clean one-line snippet, which is what the gateway reports as the highlight (and drops for `none`). */
export function firecrawlSearchBody(request: SearchRequest) {
  const range = request.startPublishedDate || request.endPublishedDate
    ? `cdr:1${request.startPublishedDate ? `,cd_min:${usDate(request.startPublishedDate)}` : ""}${request.endPublishedDate ? `,cd_max:${usDate(request.endPublishedDate)}` : ""}`
    : undefined;
  return {
    query: request.query.slice(0, FIRECRAWL_QUERY_MAX_CHARS),
    limit: Math.min(10, request.numResults),
    sources: ["web"],
    ...(request.includeDomains ? { includeDomains: request.includeDomains } : {}),
    ...(request.excludeDomains ? { excludeDomains: request.excludeDomains } : {}),
    ...(range ? { tbs: range } : {}),
    highlights: false,
  };
}

/** Maps a Firecrawl error to a gateway error. The status decides; 429 covers both the rate and the concurrency limit. */
export function classifyFirecrawlError(status: number, retryAfterHeader?: string | null): SearchProviderError {
  if (status === 400 || status === 422) return new SearchProviderError(400, "invalid_request", "Firecrawl refused the search request.", { param: null });
  if (status === 401) return new SearchProviderError(503, "provider_unavailable", "Firecrawl rejected this slot's API key.", { invalidCredential: true, failover: true });
  if (status === 403) return new SearchProviderError(503, "provider_unavailable", "Firecrawl refused this slot's API key.", { invalidCredential: true, failover: true });
  if (status === 402) {
    return new SearchProviderError(429, "upstream_quota_exhausted", "This Firecrawl slot's free monthly credits are used up.", { benchSeconds: SPENT_BENCH_SECONDS, retryAfter: SPENT_BENCH_SECONDS, failover: true });
  }
  if (status === 429) {
    const wait = retryAfterSeconds(retryAfterHeader) ?? 10;
    return new SearchProviderError(429, "rate_limit_exceeded", "Firecrawl is rate limiting this slot.", { retryAfter: wait, benchSeconds: wait, failover: true });
  }
  if (status === 408 || status === 504) return new SearchProviderError(504, "gateway_timeout", "Firecrawl timed out.", { benchSeconds: 30, failover: true });
  if (status >= 500) return new SearchProviderError(503, "provider_unavailable", "Firecrawl is temporarily unavailable.", { retryAfter: 30, benchSeconds: 30, failover: true });
  return new SearchProviderError(502, "upstream_error", "Firecrawl returned an unexpected error.", { failover: true, benchSeconds: 30 });
}

export function mapFirecrawlResults(body: Record<string, any>, contents: SearchRequest["contents"]): SearchResponse {
  const web = body.data?.web;
  if (body.success !== true || !Array.isArray(web)) throw new SearchProviderError(502, "invalid_upstream_response", "Firecrawl returned an unreadable response.", { failover: true, benchSeconds: 30 });
  const results: SearchResultItem[] = [];
  for (const item of web) {
    const url = safeUrl(item?.url);
    if (!url) continue;
    const excerpt = str(item?.description, HIGHLIGHT_MAX_CHARS);
    results.push({
      title: str(item?.title, 500),
      url,
      // Firecrawl web results carry no published date, author or favicon.
      publishedDate: null,
      author: null,
      favicon: null,
      ...(contents === "highlights" ? { highlights: excerpt ? [excerpt] : [] } : {}),
    });
  }
  const credits = Number(body.creditsUsed);
  return {
    ...(str(body.id, 64) ? { requestId: str(body.id, 64)! } : {}),
    results,
    costUsd: null,
    credits: Number.isFinite(credits) && credits >= 0 ? credits : null,
    searchTimeMs: null,
  };
}

/** A timeout or caller abort keeps its own name so routing can tell it apart; any other transport failure fails over. */
function transportFailure(error: unknown): unknown {
  if (error instanceof SearchProviderError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return error;
  return new SearchProviderError(503, "provider_unavailable", "Firecrawl could not be reached.", { retryAfter: 30, benchSeconds: 30, failover: true });
}

export async function searchFirecrawl(input: { request: SearchRequest; apiKey: string; signal: AbortSignal }): Promise<SearchResponse> {
  const refused = validateFirecrawlRequest(input.request);
  if (refused) throw refused;
  let response: Response;
  let body: Record<string, any> | null;
  try {
    response = await fetch(FIRECRAWL_SEARCH_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(firecrawlSearchBody(input.request)),
      cache: "no-store",
      signal: input.signal,
    });
    body = await readBoundedJson(response);
  } catch (error) {
    throw transportFailure(error);
  }
  if (!response.ok) throw classifyFirecrawlError(response.status, response.headers.get("retry-after"));
  if (!body) throw new SearchProviderError(502, "invalid_upstream_response", "Firecrawl returned an unreadable response.", { failover: true, benchSeconds: 30 });
  return mapFirecrawlResults(body, input.request.contents);
}

/**
 * Checks a key without spending a credit. The credit-usage endpoint is refused in Firecrawl's keyless tier, so a 200
 * proves a real key (a keyless search would "work" with no key at all).
 */
export async function probeFirecrawlCredential(apiKey: string): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(FIRECRAWL_CREDIT_URL, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (response.ok) return { status: response.status, ok: true };
  if (response.status === 401) return { status: 401, ok: false, problem: "Firecrawl rejected this API key. Copy it again from the Firecrawl dashboard (it starts with fc-)." };
  if (response.status === 429) return { status: 429, ok: false, problem: "Firecrawl is rate limiting this key. Try again in a few seconds." };
  return { status: response.status, ok: false, problem: "Firecrawl did not confirm this API key." };
}
