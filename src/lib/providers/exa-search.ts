import type { SearchRequest } from "@/lib/search-requests";

/**
 * Exa web search. Facts from Exa's OpenAPI spec 2.0.0 and live keyless calls on 2026-12-09: auth is the
 * `x-api-key` header; errors are `{requestId, error, tag}` with an open-ended tag set, so the HTTP status
 * decides first and the tag refines it. 402 means both "no key sent" (X402_PAYMENT_REQUIRED) and "out of
 * credits" (NO_MORE_CREDITS), so it branches on the tag.
 */
export const EXA_SEARCH_URL = "https://api.exa.ai/search";
export const EXA_TEAM_URL = "https://api.exa.ai/websets/v0/teams/me";
/** Characters of page text returned per result when `contents` is `text`. */
export const EXA_TEXT_MAX_CHARS = 4_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export interface SearchResultItem {
  title: string | null;
  url: string;
  publishedDate: string | null;
  author: string | null;
  favicon: string | null;
  text?: string;
  highlights?: string[];
}

export interface SearchResponse {
  requestId?: string;
  results: SearchResultItem[];
  /** Exa's own estimate in US dollars; not an invoice. */
  costUsd: number | null;
  searchTimeMs: number | null;
}

export interface SearchErrorOptions {
  retryAfter?: number;
  /** How long to bench the slot, in seconds. */
  benchSeconds?: number;
  invalidCredential?: boolean;
  /** Another slot may succeed where this one failed. */
  failover?: boolean;
  param?: string | null;
}

export class SearchProviderError extends Error {
  readonly retryAfter?: number;
  readonly benchSeconds?: number;
  readonly invalidCredential: boolean;
  readonly failover: boolean;
  readonly param: string | null;
  constructor(readonly status: number, readonly code: string, message: string, options: SearchErrorOptions = {}) {
    super(message);
    this.name = "SearchProviderError";
    this.retryAfter = options.retryAfter;
    this.benchSeconds = options.benchSeconds;
    this.invalidCredential = options.invalidCredential ?? false;
    this.failover = options.failover ?? false;
    this.param = options.param ?? null;
  }
}

/** Seconds until 00:00 UTC on the 1st of next month, when Exa resets the Starter plan's free balance. */
export function secondsUntilNextMonthUtc(now = Date.now()) {
  const date = new Date(now);
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return Math.max(60, Math.ceil((next - now) / 1_000));
}

function retryAfterSeconds(value: string | null | undefined) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(300, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isFinite(at) && at > Date.now() ? Math.min(300, Math.ceil((at - Date.now()) / 1_000)) : undefined;
}

/** Builds Exa's request body. `none` asks for links only; `highlights` and `text` cost nothing extra on /search. */
export function exaSearchBody(request: SearchRequest) {
  return {
    query: request.query,
    type: "auto",
    numResults: request.numResults,
    ...(request.includeDomains ? { includeDomains: request.includeDomains } : {}),
    ...(request.excludeDomains ? { excludeDomains: request.excludeDomains } : {}),
    ...(request.startPublishedDate ? { startPublishedDate: request.startPublishedDate } : {}),
    ...(request.endPublishedDate ? { endPublishedDate: request.endPublishedDate } : {}),
    ...(request.contents === "highlights" ? { contents: { highlights: true } } : {}),
    ...(request.contents === "text" ? { contents: { text: { maxCharacters: EXA_TEXT_MAX_CHARS } } } : {}),
  };
}

/** Maps an Exa error to a gateway error: the status first, then the tag. */
export function classifyExaError(status: number, body: Record<string, any> | null, retryAfterHeader?: string | null): SearchProviderError {
  const tag = typeof body?.tag === "string" ? body.tag : "";
  if (status === 400) {
    if (tag === "NUM_RESULTS_EXCEEDED" || tag === "INVALID_NUM_RESULTS") return new SearchProviderError(400, "invalid_request", "Exa refused this number of results.", { param: "num_results" });
    return new SearchProviderError(400, "invalid_request", "Exa refused the search request.", { param: null });
  }
  if (status === 401) return new SearchProviderError(503, "provider_unavailable", "Exa rejected this slot's API key.", { invalidCredential: true, failover: true });
  if (status === 402) {
    if (tag.startsWith("X402_") || tag.startsWith("MPP_")) return new SearchProviderError(503, "provider_unavailable", "Exa did not receive a usable API key for this slot.", { invalidCredential: true, failover: true });
    const reset = secondsUntilNextMonthUtc();
    return new SearchProviderError(429, "upstream_quota_exhausted", "This Exa slot's free monthly balance is used up.", { benchSeconds: reset, retryAfter: Math.min(3_600, reset), failover: true });
  }
  if (status === 403) {
    if (tag === "PROHIBITED_CONTENT" || tag === "CONTENT_FILTER_ERROR") return new SearchProviderError(400, "content_filtered", "Exa refused this query under its content policy.", { param: "query" });
    return new SearchProviderError(503, "provider_unavailable", "Exa has disabled this slot's team or feature.", { invalidCredential: true, failover: true });
  }
  if (status === 429) {
    const wait = retryAfterSeconds(retryAfterHeader) ?? 10;
    return new SearchProviderError(429, "rate_limit_exceeded", "Exa is rate limiting this slot.", { retryAfter: wait, benchSeconds: wait, failover: true });
  }
  if (status === 504) return new SearchProviderError(504, "gateway_timeout", "Exa timed out.", { benchSeconds: 30, failover: true });
  if (status >= 500) return new SearchProviderError(503, "provider_unavailable", "Exa is temporarily unavailable.", { retryAfter: 30, benchSeconds: 30, failover: true });
  return new SearchProviderError(502, "upstream_error", "Exa returned an unexpected error.", { failover: true, benchSeconds: 30 });
}

async function readBoundedJson(response: Response): Promise<Record<string, any> | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  try { return JSON.parse(new TextDecoder().decode(Buffer.concat(parts.map((part) => Buffer.from(part))))); } catch { return null; }
}

const str = (value: unknown, max: number) => typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString().slice(0, 2_048) : null;
  } catch {
    return null;
  }
}

export function mapExaResults(body: Record<string, any>, contents: SearchRequest["contents"]): SearchResponse {
  if (!Array.isArray(body.results)) throw new SearchProviderError(502, "invalid_upstream_response", "Exa returned an unreadable response.", { failover: true, benchSeconds: 30 });
  const results: SearchResultItem[] = [];
  for (const item of body.results) {
    const url = safeUrl(item?.url);
    if (!url) continue;
    results.push({
      title: str(item.title, 500),
      url,
      publishedDate: str(item.publishedDate, 40),
      author: str(item.author, 200),
      favicon: safeUrl(item.favicon),
      ...(contents === "text" ? { text: typeof item.text === "string" ? item.text.slice(0, EXA_TEXT_MAX_CHARS) : "" } : {}),
      ...(contents === "highlights" ? { highlights: Array.isArray(item.highlights) ? item.highlights.filter((value: unknown) => typeof value === "string").slice(0, 10).map((value: string) => value.slice(0, 2_000)) : [] } : {}),
    });
  }
  const cost = Number(body.costDollars?.total);
  const time = Number(body.searchTime);
  return {
    ...(str(body.requestId, 64) ? { requestId: str(body.requestId, 64)! } : {}),
    results,
    costUsd: Number.isFinite(cost) && cost >= 0 ? cost : null,
    searchTimeMs: Number.isFinite(time) && time >= 0 ? Math.round(time) : null,
  };
}

/** A timeout or caller abort keeps its own name so routing can tell it apart; any other transport failure fails over. */
function transportFailure(error: unknown): unknown {
  if (error instanceof SearchProviderError) return error;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return error;
  return new SearchProviderError(503, "provider_unavailable", "Exa could not be reached.", { retryAfter: 30, benchSeconds: 30, failover: true });
}

export async function searchExa(input: { request: SearchRequest; apiKey: string; signal: AbortSignal }): Promise<SearchResponse> {
  let response: Response;
  let body: Awaited<ReturnType<typeof readBoundedJson>>;
  try {
    response = await fetch(EXA_SEARCH_URL, {
      method: "POST",
      headers: { "x-api-key": input.apiKey, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(exaSearchBody(input.request)),
      cache: "no-store",
      signal: input.signal,
    });
    body = await readBoundedJson(response);
  } catch (error) {
    throw transportFailure(error);
  }
  if (!response.ok) throw classifyExaError(response.status, body, response.headers.get("retry-after"));
  if (!body) throw new SearchProviderError(502, "invalid_upstream_response", "Exa returned an unreadable response.", { failover: true, benchSeconds: 30 });
  return mapExaResults(body, input.request.contents);
}

/**
 * Checks a key without spending credit: the Websets team endpoint uses the ordinary key and has no
 * listed price. It proves the key is valid, not that the balance is above zero.
 */
export async function probeExaCredential(apiKey: string): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(EXA_TEAM_URL, { headers: { "x-api-key": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (response.ok) return { status: response.status, ok: true };
  if (response.status === 401) return { status: 401, ok: false, problem: "Exa rejected this API key. Copy it again from the Exa dashboard's API keys page." };
  if (response.status === 429) return { status: 429, ok: false, problem: "Exa is rate limiting this key. Try again in a few seconds." };
  return { status: response.status, ok: false, problem: "Exa did not confirm this API key." };
}
