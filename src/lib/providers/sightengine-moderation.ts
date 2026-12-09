export const SIGHTENGINE_TEXT_URL = "https://api.sightengine.com/1.0/text/check.json";
/** Every rule category the free plan's rule-based text model checks, as documented for mode=rules. */
export const SIGHTENGINE_CATEGORIES = ["profanity", "personal", "link", "drug", "weapon", "violence", "self-harm", "medical", "extremism", "spam", "content-trade", "money-transaction"] as const;
export type SightengineCategory = (typeof SIGHTENGINE_CATEGORIES)[number];

export interface SightengineMatch {
  type?: string;
  intensity?: string;
  match?: string;
  start?: number;
  end?: number;
}

export interface SightengineTextResult {
  requestId?: string;
  operations: number;
  matches: Record<SightengineCategory, SightengineMatch[]>;
}

export class ModerationProviderError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: string) {
    super(message);
    this.name = "ModerationProviderError";
  }
}

const str = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : undefined;
const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;

function sanitizeMatches(value: unknown): SightengineMatch[] {
  if (!value || typeof value !== "object" || !Array.isArray((value as { matches?: unknown }).matches)) return [];
  return ((value as { matches: unknown[] }).matches).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item) => ({
    ...(str(item.type, 64) !== undefined ? { type: str(item.type, 64) } : {}),
    ...(str(item.intensity, 16) !== undefined ? { intensity: str(item.intensity, 16) } : {}),
    ...(str(item.match, 200) !== undefined ? { match: str(item.match, 200) } : {}),
    ...(num(item.start) !== undefined ? { start: num(item.start) } : {}),
    ...(num(item.end) !== undefined ? { end: num(item.end) } : {}),
  }));
}

/** Maps Sightengine's documented error types to gateway classes. Argument errors never fail over; credential errors do. */
export function classifySightengineError(body: Record<string, any> | null, httpStatus: number): ModerationProviderError {
  const type = typeof body?.error?.type === "string" ? body.error.type : "";
  if (type === "credentials_error") return new ModerationProviderError(401, "invalid_credentials", "Sightengine rejected this API user or secret.");
  if (type === "usage_limit") return new ModerationProviderError(429, "upstream_rate_limited", "Sightengine usage limit reached for this account.", "60");
  if (type === "argument_error" || type === "media_error") return new ModerationProviderError(400, "invalid_text", "Sightengine rejected this text.");
  if (httpStatus >= 500) return new ModerationProviderError(503, "upstream_unavailable", "Sightengine is temporarily unavailable.");
  return new ModerationProviderError(502, "upstream_error", "Sightengine returned an error.");
}

export async function checkSightengineText(input: { text: string; lang: string; apiUser: string; apiSecret: string; signal: AbortSignal }): Promise<SightengineTextResult> {
  const form = new URLSearchParams({
    text: input.text,
    lang: input.lang,
    mode: "rules",
    categories: SIGHTENGINE_CATEGORIES.join(","),
    api_user: input.apiUser,
    api_secret: input.apiSecret,
  });
  const response = await fetch(SIGHTENGINE_TEXT_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form,
    cache: "no-store",
    signal: input.signal,
  });
  const body = await response.json().catch(() => null) as Record<string, any> | null;
  if (!response.ok || body?.status === "failure") throw classifySightengineError(body, response.status);
  if (!body || body.status !== "success") throw new ModerationProviderError(502, "invalid_upstream_response", "Sightengine returned an unreadable response.");

  const matches = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, sanitizeMatches(body[category])])) as Record<SightengineCategory, SightengineMatch[]>;
  return {
    ...(str(body.request?.id, 64) ? { requestId: str(body.request.id, 64) } : {}),
    operations: Math.max(0, Math.round(num(body.request?.operations) ?? 1)),
    matches,
  };
}

/**
 * Checks a stored credential without moderating content. Sightengine returns
 * argument_error for empty text before any operation is counted, so a valid
 * API user and secret reach the argument check and an invalid pair does not.
 */
export async function probeSightengineCredential(apiUser: string, apiSecret: string): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(SIGHTENGINE_TEXT_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ text: "", lang: "en", mode: "rules", api_user: apiUser, api_secret: apiSecret }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json().catch(() => null) as Record<string, any> | null;
  if (body?.error?.type === "credentials_error") return { status: 401, ok: false };
  if (body?.error?.type === "argument_error") return { status: 200, ok: true };
  if (response.status === 429) return { status: 429, ok: false };
  return { status: response.status, ok: false, problem: "Sightengine did not confirm this API user and secret. Check both values on the Sightengine API keys page." };
}
