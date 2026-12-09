/**
 * MyMemory translation, called without a key. Facts checked against the spec and live calls on 2026-12-09:
 * every error comes back as HTTP 200 with a string `responseStatus` ("403") and the error text in
 * `translatedText`; success has the number 200. The quota warning is reported to arrive as a translation,
 * so a success is accepted only when the text is not that warning.
 */
export const MYMEMORY_GET_URL = "https://api.mymemory.translated.net/get";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const QUOTA_WARNING = /^MYMEMORY WARNING/i;
const NEXT_AVAILABLE = /NEXT AVAILABLE IN\s+(\d+)\s+HOURS?\s+(\d+)\s+MINUTES?\s+(\d+)\s+SECONDS?/i;

export interface TranslationResult {
  text: string;
  /** MyMemory's match score from 0 to 1: 1 is an exact memory match; machine translation is usually 0.85. */
  match: number | null;
  /** Characters sent, in Unicode code points, as MyMemory counts its daily quota. */
  characters: number;
}

export class TranslationProviderError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly options: { retryAfter?: number; param?: string | null; quotaExhausted?: boolean } = {},
  ) {
    super(message);
    this.name = "TranslationProviderError";
  }
}

/** Seconds parsed from "NEXT AVAILABLE IN 23 HOURS 59 MINUTES 10 SECONDS", or undefined. */
export function myMemoryRetryAfter(message: string): number | undefined {
  const match = NEXT_AVAILABLE.exec(message);
  if (!match) return undefined;
  const seconds = Number(match[1]) * 3_600 + Number(match[2]) * 60 + Number(match[3]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

/**
 * MyMemory's machine translation returns some characters as HTML entities (live: "«&nbsp;citations&nbsp;»").
 * Entities are decoded unless the caller's own text contained that exact entity, so text that is itself
 * HTML-escaped keeps its escapes.
 */
export function decodeMyMemoryEntities(translated: string, original: string) {
  return translated.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (entity, body: string) => {
    if (original.includes(entity)) return entity;
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : entity;
    }
    return NAMED[body.toLowerCase()] ?? entity;
  });
}

/** Maps a MyMemory error message (from a "403" responseStatus or the quota warning) to a gateway error. */
export function classifyMyMemoryMessage(message: string): TranslationProviderError {
  const text = message.trim();
  if (QUOTA_WARNING.test(text)) {
    return new TranslationProviderError(429, "provider_quota_exhausted", "MyMemory's free daily translation quota for this gateway is used up.", { retryAfter: myMemoryRetryAfter(text) ?? 3_600, quotaExhausted: true });
  }
  if (/INVALID SOURCE LANGUAGE/i.test(text)) return new TranslationProviderError(400, "invalid_language", "MyMemory does not support this source language.", { param: "source" });
  if (/INVALID TARGET LANGUAGE/i.test(text)) return new TranslationProviderError(400, "invalid_language", "MyMemory does not support this target language.", { param: "target" });
  if (/INVALID LANGUAGE|LANGPAIR/i.test(text)) return new TranslationProviderError(400, "invalid_language", "MyMemory does not support this language pair.", { param: "target" });
  if (/QUERY LENGTH LIMIT/i.test(text)) return new TranslationProviderError(400, "input_too_large", "Each input must be at most 500 characters.", { param: "input" });
  return new TranslationProviderError(502, "upstream_error", "MyMemory rejected the translation request.");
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

/**
 * Translates one text. `email` is the operator's contact address (MYMEMORY_CONTACT_EMAIL), which raises the
 * anonymous quota from 5,000 to 50,000 characters a day; it is never the caller's data. The caller's IP is
 * not forwarded, so every caller shares the gateway's quota, as MyMemory's terms forbid working around it.
 */
export async function translateMyMemory(input: { text: string; source: string; target: string; email?: string; signal: AbortSignal }): Promise<TranslationResult> {
  const params = new URLSearchParams({ q: input.text, langpair: `${input.source}|${input.target}` });
  if (input.email) params.set("de", input.email);
  const response = await fetch(`${MYMEMORY_GET_URL}?${params}`, { headers: { accept: "application/json" }, cache: "no-store", signal: input.signal });
  if (response.status === 429) {
    const header = Number(response.headers.get("retry-after"));
    throw new TranslationProviderError(429, "rate_limit_exceeded", "MyMemory is rate limiting this gateway.", { retryAfter: Number.isFinite(header) && header > 0 ? Math.min(3_600, Math.ceil(header)) : 60 });
  }
  if (response.status >= 500) throw new TranslationProviderError(503, "provider_unavailable", "MyMemory is temporarily unavailable.", { retryAfter: 30 });
  if (!response.ok) throw new TranslationProviderError(502, "upstream_error", "MyMemory rejected the translation request.");

  const body = await readBoundedJson(response);
  if (!body || typeof body.responseData !== "object" || body.responseData === null) throw new TranslationProviderError(502, "invalid_upstream_response", "MyMemory returned an unreadable response.");
  const translated = typeof body.responseData.translatedText === "string" ? body.responseData.translatedText : "";
  const details = typeof body.responseDetails === "string" ? body.responseDetails : "";
  if (String(body.responseStatus) !== "200") throw classifyMyMemoryMessage(details || translated);
  if (QUOTA_WARNING.test(translated.trim()) || body.quotaFinished === true) throw classifyMyMemoryMessage(QUOTA_WARNING.test(translated.trim()) ? translated : "MYMEMORY WARNING");
  if (!translated) throw new TranslationProviderError(502, "invalid_upstream_response", "MyMemory returned an empty translation.");

  const match = Number(body.responseData.match);
  return {
    text: decodeMyMemoryEntities(translated, input.text),
    match: Number.isFinite(match) ? Math.min(1, Math.max(0, match)) : null,
    characters: [...input.text].length,
  };
}
