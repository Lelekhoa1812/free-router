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

/**
 * The categories that set `flagged`. `personal`, `link` and `medical` describe
 * what a text contains (an email address, a URL, a medicine name) rather than
 * harm, so they are reported but do not flag the text on their own.
 */
export const SIGHTENGINE_FLAG_CATEGORIES: readonly SightengineCategory[] = ["profanity", "extremism", "violence", "self-harm", "weapon", "drug", "content-trade", "money-transaction", "spam"];

export interface SightengineTextResult {
  requestId?: string;
  operations: number;
  /** A category Sightengine did not return holds null: it was not checked, which is not the same as clean. */
  matches: Record<SightengineCategory, SightengineMatch[] | null>;
}

/** Sightengine bills one operation per 1,000 characters of text, rounded up. */
export function sightengineOperations(text: string) {
  return Math.max(1, Math.ceil([...text].length / 1_000));
}

export interface ModerationErrorOptions {
  /** Retry-After for the caller, in seconds. */
  retryAfter?: number;
  /** How long to bench the slot, in seconds. Undefined leaves the slot in rotation. */
  benchSeconds?: number;
  /** The slot's credentials were rejected: mark it invalid. */
  invalidCredential?: boolean;
  /** Another slot may succeed where this one failed. */
  failover?: boolean;
  /** The request parameter the error is about, for 400 responses. */
  param?: string | null;
}

export class ModerationProviderError extends Error {
  readonly retryAfter?: number;
  readonly benchSeconds?: number;
  readonly invalidCredential: boolean;
  readonly failover: boolean;
  readonly param: string | null;
  constructor(readonly status: number, readonly code: string, message: string, options: ModerationErrorOptions = {}) {
    super(message);
    this.name = "ModerationProviderError";
    this.retryAfter = options.retryAfter;
    this.benchSeconds = options.benchSeconds;
    this.invalidCredential = options.invalidCredential ?? false;
    this.failover = options.failover ?? false;
    this.param = options.param ?? null;
  }
}

/** Seconds until the next UTC midnight. Sightengine does not publish when the daily cap resets. */
export function secondsUntilUtcMidnight(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(60, Math.ceil((next.getTime() - now) / 1_000));
}

function retryAfterHeader(value: string | null | undefined) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(300, Math.ceil(seconds));
  const at = Date.parse(value);
  return Number.isFinite(at) && at > Date.now() ? Math.min(300, Math.ceil((at - Date.now()) / 1_000)) : undefined;
}

const str = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : undefined;
const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;

function sanitizeMatches(value: unknown): SightengineMatch[] | null {
  if (!value || typeof value !== "object" || !Array.isArray((value as { matches?: unknown }).matches)) return null;
  return ((value as { matches: unknown[] }).matches).filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item) => ({
    ...(str(item.type, 64) !== undefined ? { type: str(item.type, 64) } : {}),
    ...(str(item.intensity, 16) !== undefined ? { intensity: str(item.intensity, 16) } : {}),
    ...(str(item.match, 200) !== undefined ? { match: str(item.match, 200) } : {}),
    ...(num(item.start) !== undefined ? { start: num(item.start) } : {}),
    ...(num(item.end) !== undefined ? { end: num(item.end) } : {}),
  }));
}

/**
 * Maps Sightengine's documented error codes (https://sightengine.com/docs/api-error-codes-and-responses)
 * to gateway errors. Codes are stable; messages are not, so they are never parsed. Quota errors 30 and 32
 * arrive as HTTP 400, so the HTTP status alone is not enough.
 */
export function classifySightengineError(body: Record<string, any> | null, httpStatus: number, retryAfterValue?: string | null): ModerationProviderError {
  const type = typeof body?.error?.type === "string" ? body.error.type : "";
  const code = typeof body?.error?.code === "number" ? body.error.code : Number(body?.error?.code);
  const headerRetry = retryAfterHeader(retryAfterValue);

  if (type === "credentials_error" && code === 2) {
    return new ModerationProviderError(503, "upstream_ip_blocked", "Sightengine has briefly blocked this gateway after failed sign-ins. Retry in a few minutes.", { retryAfter: 300 });
  }
  if (type === "credentials_error" || httpStatus === 401 || httpStatus === 403) {
    return new ModerationProviderError(401, "invalid_credentials", "Sightengine rejected this API user or secret.", { invalidCredential: true, failover: true });
  }
  if (code === 33 || httpStatus === 429) {
    const wait = headerRetry ?? 2;
    return new ModerationProviderError(429, "upstream_rate_limited", "Sightengine throttled this account.", { retryAfter: wait, benchSeconds: wait, failover: true });
  }
  if (code === 32) {
    const wait = secondsUntilUtcMidnight();
    return new ModerationProviderError(429, "upstream_quota_exhausted", "Sightengine's daily free-plan limit is used up for this account.", { retryAfter: Math.min(wait, 3_600), benchSeconds: wait, failover: true });
  }
  if (type === "usage_limit") {
    return new ModerationProviderError(429, "upstream_quota_exhausted", "Sightengine's usage limit is reached for this account.", { retryAfter: 3_600, benchSeconds: 86_400, failover: true });
  }
  if (type === "plan_error" || httpStatus === 402) {
    return new ModerationProviderError(503, "upstream_plan_unsupported", "Sightengine says this feature needs another plan for this account.", { retryAfter: 3_600, benchSeconds: 86_400, failover: true });
  }
  if (type === "argument_error" && code === 604) {
    return new ModerationProviderError(400, "input_too_large", "Sightengine rejected a text as too long.", { param: "input" });
  }
  if (type === "argument_error" || type === "media_error") {
    return new ModerationProviderError(400, "invalid_text", "Sightengine rejected this text.", { param: "input" });
  }
  if (type === "server_error" || type === "api_error" || httpStatus >= 500) {
    return new ModerationProviderError(503, "upstream_unavailable", "Sightengine is temporarily unavailable.", { retryAfter: 30, benchSeconds: 30, failover: true });
  }
  return new ModerationProviderError(502, "upstream_error", "Sightengine returned an error.", { retryAfter: 30, benchSeconds: 30, failover: true });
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
  if (!response.ok || body?.status === "failure") throw classifySightengineError(body, response.status, response.headers.get("retry-after"));
  if (!body || body.status !== "success") throw new ModerationProviderError(502, "invalid_upstream_response", "Sightengine returned an unreadable response.");

  const matches = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, sanitizeMatches(body[category])])) as Record<SightengineCategory, SightengineMatch[] | null>;
  return {
    ...(str(body.request?.id, 64) ? { requestId: str(body.request.id, 64) } : {}),
    operations: Math.max(0, Math.round(num(body.request?.operations) ?? sightengineOperations(input.text))),
    matches,
  };
}

/**
 * Checks a stored credential without moderating content. Sightengine reports failed requests as
 * 0 operations; empty text is expected to fail argument validation once the API user and secret
 * are accepted. Whether credentials are checked before arguments is not documented, so the
 * live suite asserts that a wrong secret with empty text still returns credentials_error.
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
  const type = body?.error?.type;
  const code = Number(body?.error?.code);
  if (type === "credentials_error" && code === 2) return { status: 429, ok: false, problem: "Sightengine has briefly blocked this network after failed sign-ins. Wait a few minutes and try again." };
  if (type === "credentials_error") return { status: 401, ok: false };
  if (type === "argument_error") return { status: 200, ok: true };
  if (type === "plan_error" || response.status === 402) return { status: 402, ok: false, problem: "Sightengine says this account's plan does not include text moderation." };
  if (type === "usage_limit" || response.status === 429) return { status: 429, ok: false };
  return { status: response.status, ok: false, problem: "Sightengine did not confirm this API user and secret. Check both values on the Sightengine API keys page." };
}
