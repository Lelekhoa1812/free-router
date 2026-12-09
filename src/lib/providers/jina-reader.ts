/** Jina Reader is called without a key: keys bill tokens, so the free route is the keyless one. */
export const JINA_READER_ENDPOINT = "https://r.jina.ai/";
export const JINA_READER_MAX_CONTENT_CHARS = 1_000_000;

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
  tokens?: number;
}

/** Reads one public URL and returns its main content as Markdown. Reader fetches the page itself. */
export async function fetchJinaReader(targetUrl: string, signal: AbortSignal): Promise<ReaderPage> {
  const response = await fetch(`${JINA_READER_ENDPOINT}${targetUrl}`, {
    method: "GET",
    headers: { accept: "application/json" },
    cache: "no-store",
    signal,
  });
  const body = await response.json().catch(() => null) as Record<string, any> | null;
  if (!response.ok) {
    if (response.status === 429) throw new ExtractProviderError(429, "upstream_rate_limited", "Reader is rate limited. Retry shortly.", response.headers.get("retry-after") ?? undefined);
    if (response.status >= 500) throw new ExtractProviderError(503, "upstream_unavailable", "Reader is temporarily unavailable.");
    throw new ExtractProviderError(422, "fetch_failed", `Reader could not fetch this URL (upstream HTTP ${response.status}).`);
  }
  const data = body?.data;
  if (!data || typeof data.content !== "string") throw new ExtractProviderError(502, "invalid_upstream_response", "Reader returned no content.");
  const truncated = data.content.length > JINA_READER_MAX_CONTENT_CHARS;
  return {
    url: targetUrl,
    finalUrl: typeof data.finalUrl === "string" ? data.finalUrl : targetUrl,
    title: typeof data.title === "string" ? data.title : "",
    description: typeof data.description === "string" ? data.description : "",
    content: truncated ? data.content.slice(0, JINA_READER_MAX_CONTENT_CHARS) : data.content,
    truncated,
    ...(typeof data.usage?.tokens === "number" ? { tokens: Math.max(0, Math.round(data.usage.tokens)) } : {}),
  };
}
