import type { SearchRequest } from "@/lib/search-requests";
import { SearchProviderError, readBoundedJson, retryAfterSeconds, safeUrl, str, type SearchResponse, type SearchResultItem } from "@/lib/providers/search-shared";

/**
 * Tavily web search. Facts from Tavily's API reference and live probes on 2026-12-10: auth is
 * `Authorization: Bearer tvly-…`; errors are `{"detail":{"error":"…"}}` (422 uses a `detail` array); statuses
 * 432 and 433 mean the plan or pay-as-you-go limit is spent; the free Researcher plan is 1,000 credits a month
 * with no card, and a `basic` search costs one credit. `GET /usage` is the credit-free key check.
 */
export const TAVILY_SEARCH_URL = "https://api.tavily.com/search";
export const TAVILY_USAGE_URL = "https://api.tavily.com/usage";
/** Characters of page text returned per result when `contents` is `text`. */
export const TAVILY_TEXT_MAX_CHARS = 4_000;
/**
 * How long a slot is benched after its plan limit is hit. Tavily does not publish whether the month is a calendar
 * month or an anniversary, so the bench is short enough to correct itself: a refused call costs no credit.
 */
const SPENT_BENCH_SECONDS = 6 * 3_600;

/** `none` returns links only; `highlights` keeps the relevant snippet; `text` asks for the page text. Always one credit. */
export function tavilySearchBody(request: SearchRequest) {
  const day = (iso: string) => iso.slice(0, 10);
  return {
    query: request.query,
    search_depth: "basic",
    topic: "general",
    max_results: Math.min(20, request.numResults),
    include_favicon: true,
    include_published_date: true,
    include_usage: true,
    ...(request.includeDomains ? { include_domains: request.includeDomains } : {}),
    ...(request.excludeDomains ? { exclude_domains: request.excludeDomains } : {}),
    ...(request.startPublishedDate ? { start_date: day(request.startPublishedDate) } : {}),
    ...(request.endPublishedDate ? { end_date: day(request.endPublishedDate) } : {}),
    ...(request.contents === "text" ? { include_raw_content: "text" } : {}),
  };
}

/** Maps a Tavily error to a gateway error. The status decides; the message wording has already drifted from the docs. */
export function classifyTavilyError(status: number, retryAfterHeader?: string | null): SearchProviderError {
  if (status === 400 || status === 422) return new SearchProviderError(400, "invalid_request", "Tavily refused the search request.", { param: null });
  if (status === 401) return new SearchProviderError(503, "provider_unavailable", "Tavily rejected this slot's API key.", { invalidCredential: true, failover: true });
  if (status === 403) return new SearchProviderError(503, "provider_unavailable", "Tavily refused this slot's API key.", { invalidCredential: true, failover: true });
  if (status === 402 || status === 432 || status === 433) {
    return new SearchProviderError(429, "upstream_quota_exhausted", "This Tavily slot's free monthly credits are used up.", { benchSeconds: SPENT_BENCH_SECONDS, retryAfter: SPENT_BENCH_SECONDS, failover: true });
  }
  if (status === 429) {
    const wait = retryAfterSeconds(retryAfterHeader) ?? 10;
    return new SearchProviderError(429, "rate_limit_exceeded", "Tavily is rate limiting this slot.", { retryAfter: wait, benchSeconds: wait, failover: true });
  }
  if (status === 504) return new SearchProviderError(504, "gateway_timeout", "Tavily timed out.", { benchSeconds: 30, failover: true });
  if (status >= 500 || status === 434) return new SearchProviderError(503, "provider_unavailable", "Tavily is temporarily unavailable.", { retryAfter: 30, benchSeconds: 30, failover: true });
  return new SearchProviderError(502, "upstream_error", "Tavily returned an unexpected error.", { failover: true, benchSeconds: 30 });
}

/** Tavily dates are RFC 1123 strings such as "Tue, 08 Dec 2026 07:39:57 GMT"; anything unparseable becomes null. */
function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function mapTavilyResults(body: Record<string, any>, contents: SearchRequest["contents"]): SearchResponse {
  if (!Array.isArray(body.results)) throw new SearchProviderError(502, "invalid_upstream_response", "Tavily returned an unreadable response.", { failover: true, benchSeconds: 30 });
  const results: SearchResultItem[] = [];
  for (const item of body.results) {
    const url = safeUrl(item?.url);
    if (!url) continue;
    const snippet = str(item?.content, 2_000);
    const raw = str(item?.raw_content, TAVILY_TEXT_MAX_CHARS);
    results.push({
      title: str(item?.title, 500),
      url,
      publishedDate: isoDate(item?.published_date),
      author: null,
      favicon: safeUrl(item?.favicon),
      ...(contents === "text" ? { text: raw ?? snippet ?? "" } : {}),
      ...(contents === "highlights" ? { highlights: snippet ? [snippet] : [] } : {}),
    });
  }
  const credits = Number(body.usage?.credits);
  const time = Number(body.response_time);
  return {
    ...(str(body.request_id, 64) ? { requestId: str(body.request_id, 64)! } : {}),
    results,
    costUsd: null,
    credits: Number.isFinite(credits) && credits >= 0 ? credits : null,
    searchTimeMs: Number.isFinite(time) && time >= 0 ? Math.round(time * 1_000) : null,
  };
}

/** A timeout or caller abort keeps its own name so routing can tell it apart; any other transport failure fails over. */
function transportFailure(error: unknown): unknown {
  if (error instanceof SearchProviderError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return error;
  return new SearchProviderError(503, "provider_unavailable", "Tavily could not be reached.", { retryAfter: 30, benchSeconds: 30, failover: true });
}

export async function searchTavily(input: { request: SearchRequest; apiKey: string; signal: AbortSignal }): Promise<SearchResponse> {
  let response: Response;
  let body: Record<string, any> | null;
  try {
    response = await fetch(TAVILY_SEARCH_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(tavilySearchBody(input.request)),
      cache: "no-store",
      signal: input.signal,
    });
    body = await readBoundedJson(response);
  } catch (error) {
    throw transportFailure(error);
  }
  if (!response.ok) throw classifyTavilyError(response.status, response.headers.get("retry-after"));
  if (!body) throw new SearchProviderError(502, "invalid_upstream_response", "Tavily returned an unreadable response.", { failover: true, benchSeconds: 30 });
  return mapTavilyResults(body, input.request.contents);
}

/**
 * Checks a key without spending a credit: `GET /usage` is a read of account usage. Tavily limits it to 10 calls
 * per 10 minutes, so a 429 is reported as a retry hint rather than a rejected key.
 */
export async function probeTavilyCredential(apiKey: string): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(TAVILY_USAGE_URL, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (response.ok) return { status: response.status, ok: true };
  if (response.status === 401) return { status: 401, ok: false, problem: "Tavily rejected this API key. Copy it again from the Tavily dashboard (it starts with tvly-)." };
  if (response.status === 429) return { status: 429, ok: false, problem: "Tavily limits key checks to 10 every 10 minutes. Try again shortly." };
  return { status: response.status, ok: false, problem: "Tavily did not confirm this API key." };
}
