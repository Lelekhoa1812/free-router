/** Jina Reader is called without a key: keys bill tokens, so the free route is the keyless one. */
export const JINA_READER_ENDPOINT = "https://r.jina.ai/";
export const JINA_READER_MAX_CONTENT_CHARS = 1_000_000;
/** Reader's own fetch budget, in seconds. It stops before the gateway's abort so a slow page fails cleanly. */
export const JINA_READER_TIMEOUT_SECONDS = 40;
/** The largest Reader JSON body read. It bounds memory before the 1,000,000-character content cap applies. */
export const JINA_READER_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** Reads a response body as JSON, refusing bodies over the byte limit without buffering them. */
async function readBoundedJson(response: Response, maxBytes: number): Promise<Record<string, any> | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ExtractProviderError(422, "page_too_large", "The page is too large to extract.");
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ExtractProviderError(422, "page_too_large", "The page is too large to extract.");
    }
    parts.push(value);
  }
  try { return JSON.parse(new TextDecoder().decode(Buffer.concat(parts.map((part) => Buffer.from(part))))); } catch { return null; }
}

/** Reads the `name` of a small Reader error body, such as AbuseAlleviationError; empty when there is none. */
async function readErrorName(response: Response): Promise<string> {
  try {
    const text = (await response.text()).slice(0, 4_096);
    const body = JSON.parse(text);
    return typeof body?.name === "string" ? body.name : "";
  } catch {
    return "";
  }
}

export class ExtractProviderError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: string) {
    super(message);
    this.name = "ExtractProviderError";
  }
}

export interface ReaderPage {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  content: string;
  truncated: boolean;
  /** Reader's note about the page, such as a cached snapshot. */
  warning?: string;
  publishedTime?: string;
  tokens?: number;
}

/**
 * Reads one public URL and returns its main content as Markdown. Reader fetches the page itself.
 * POST with a JSON body keeps fragments and query strings intact. Reader answers HTTP 200 even when
 * the target page failed, so the target's own status in data.httpStatus is checked too.
 */
export async function fetchJinaReader(targetUrl: string, signal: AbortSignal): Promise<ReaderPage> {
  const response = await fetch(JINA_READER_ENDPOINT, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "x-timeout": String(JINA_READER_TIMEOUT_SECONDS) },
    body: JSON.stringify({ url: targetUrl }),
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    // A 403 with AbuseAlleviationError blocks one site for anonymous readers for a while; it is not a refusal of the gateway.
    const detail = response.status === 403 ? await readErrorName(response) : (await response.body?.cancel().catch(() => undefined), "");
    if (detail === "AbuseAlleviationError") throw new ExtractProviderError(422, "fetch_blocked", "Reader is blocking keyless reads of this site for now. Try another source.");
    if (response.status === 429) throw new ExtractProviderError(429, "upstream_rate_limited", "Reader is rate limited. Retry shortly.", response.headers.get("retry-after") ?? undefined);
    if (response.status >= 500) throw new ExtractProviderError(503, "upstream_unavailable", "Reader is temporarily unavailable.");
    if (response.status === 401 || response.status === 402 || response.status === 403) throw new ExtractProviderError(503, "provider_unavailable", "Reader refused the gateway's keyless call.");
    if (response.status === 451) throw new ExtractProviderError(422, "fetch_blocked", "Reader refused to fetch this URL.");
    throw new ExtractProviderError(422, "fetch_failed", `Reader could not fetch this URL (upstream HTTP ${response.status}).`);
  }
  const body = await readBoundedJson(response, JINA_READER_MAX_RESPONSE_BYTES);
  const data = body?.data;
  if (!data || typeof data.content !== "string") throw new ExtractProviderError(502, "invalid_upstream_response", "Reader returned no content.");
  const targetStatus = typeof data.httpStatus === "number" ? data.httpStatus : undefined;
  if (targetStatus !== undefined && targetStatus >= 400) throw new ExtractProviderError(422, "target_http_error", `The page returned HTTP ${targetStatus}.`);
  const truncated = data.content.length > JINA_READER_MAX_CONTENT_CHARS;
  return {
    url: targetUrl,
    finalUrl: typeof data.finalUrl === "string" ? data.finalUrl.slice(0, 4_096) : targetUrl,
    title: typeof data.title === "string" ? data.title.slice(0, 1_000) : "",
    description: typeof data.description === "string" ? data.description.slice(0, 5_000) : "",
    content: truncated ? data.content.slice(0, JINA_READER_MAX_CONTENT_CHARS) : data.content,
    truncated,
    ...(typeof data.warning === "string" && data.warning ? { warning: data.warning.slice(0, 500) } : {}),
    ...(typeof data.publishedTime === "string" && data.publishedTime ? { publishedTime: data.publishedTime.slice(0, 100) } : {}),
    ...(typeof data.usage?.tokens === "number" ? { tokens: Math.max(0, Math.round(data.usage.tokens)) } : {}),
  };
}
