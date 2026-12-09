/**
 * Pieces shared by the web search adapters (Exa, Tavily, Firecrawl): the normalised result and error
 * types, a size-capped JSON reader, URL and string cleaners, and Retry-After parsing.
 */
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
  /** The provider's own estimate in US dollars (Exa); not an invoice. Null when the provider bills in credits. */
  costUsd: number | null;
  /** Credits the provider reports for this call (Tavily, Firecrawl). Null when it reports dollars or nothing. */
  credits?: number | null;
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

/** Seconds until 00:00 UTC on the 1st of next month, when the free monthly allowance of Exa, Tavily and Firecrawl-style plans resets. */
export function secondsUntilNextMonthUtc(now = Date.now()) {
  const date = new Date(now);
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return Math.max(60, Math.ceil((next - now) / 1_000));
}

export function retryAfterSeconds(value: string | null | undefined) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(300, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isFinite(at) && at > Date.now() ? Math.min(300, Math.ceil((at - Date.now()) / 1_000)) : undefined;
}

export async function readBoundedJson(response: Response): Promise<Record<string, any> | null> {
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

export const str = (value: unknown, max: number) => typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;

export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString().slice(0, 2_048) : null;
  } catch {
    return null;
  }
}

