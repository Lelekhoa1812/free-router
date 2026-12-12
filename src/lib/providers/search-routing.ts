import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import type { SearchModelProfile } from "@/lib/models/search-catalog";
import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { SEARCH_ADAPTERS, type SearchAdapter } from "@/lib/providers/search-adapters";
import type { ReadOutcome } from "@/lib/providers/search-reading";
import { SearchProviderError, type SearchResponse } from "@/lib/providers/search-shared";
import type { SearchRequest } from "@/lib/search-requests";
import { checkAdmission, getKv, releaseAdmission } from "@/lib/coordination";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

export const SEARCH_MAX_ATTEMPTS = 3;
export const SEARCH_ATTEMPT_MS = 20_000;
/** Below the routes' 60 s maxDuration, so leases, quota and the request record always settle. */
export const SEARCH_TOTAL_MS = 50_000;
export type SearchDispatch = { ok: true; value: SearchResponse } | { ok: false; response: Response };

type Failure = { status: number; retryAfter?: number; code?: string };

function coolingDown(value: Date | string | null | undefined, now: number) {
  return Boolean(value && new Date(value).getTime() > now);
}

function rotate<T>(items: T[], cursor: number): T[] {
  if (items.length < 2) return items;
  const offset = ((cursor % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

async function nextCursor(modelId: string) {
  try {
    return Number(await getKv().incr(`fr:v1:search:cursor:${modelId}`));
  } catch {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  }
}

/** Quota is keyed by model and slot, in requests. */
function searchQuotaProfile(model: SearchModelProfile): ModelProfile {
  return {
    id: model.id,
    provider: model.provider,
    upstream: model.upstream,
    label: model.label,
    context: null,
    maxOutput: null,
    text: "passed",
    tools: "unsupported",
    schema: "unsupported",
    vision: "unsupported",
    latency: "standard",
    status: "ready",
  };
}

function unavailable(requestId: string, message: string, code: string): { ok: false; response: Response } {
  return { ok: false, response: jsonError(503, message, code, requestId, null, 60) };
}

/**
 * When no slot is usable only because every usable slot is benched, the caller is told when to come
 * back: 429 provider_quota_exhausted when every bench is for spent credit, otherwise 429 with the
 * earliest bench. Null when some slot is unusable for another reason (invalid key, paused).
 */
function benchedResponse(adapter: SearchAdapter, requestId: string, credentials: ProviderCredential[], health: Map<string, any>, now: number): { ok: false; response: Response } | null {
  const usable = credentials.filter((credential) => !health.get(credential.fingerprint)?.paused && health.get(credential.fingerprint)?.authStatus !== "invalid");
  if (!usable.length) return null;
  const until = usable.map((credential) => new Date(health.get(credential.fingerprint)?.cooldownUntil ?? 0).getTime());
  if (until.some((time) => !(time > now))) return null;
  const retryAfter = Math.min(3_600, Math.max(1, Math.ceil((Math.min(...until) - now) / 1_000)));
  const spent = usable.every((credential) => health.get(credential.fingerprint)?.lastErrorCode === "upstream_quota_exhausted");
  return spent
    ? { ok: false, response: jsonError(429, `${adapter.label}'s free allowance is used up on every available slot.`, "provider_quota_exhausted", requestId, null, retryAfter) }
    : { ok: false, response: jsonError(429, `Every ${adapter.label} slot is cooling down after an error.`, "rate_limit_exceeded", requestId, null, retryAfter) };
}

/** Search plus result reading must finish inside the search routes' maxDuration. */
export const SEARCH_WITH_READ_TOTAL_MS = 110_000;

export function searchPayload(model: SearchModelProfile, value: SearchResponse, reads: ReadOutcome[] = []) {
  const readByIndex = new Map(reads.map((outcome) => [outcome.index, outcome]));
  return {
    object: "search",
    model: model.id,
    data: value.results.map((result, index) => {
      const read = readByIndex.get(index);
      return {
        index,
        title: result.title,
        url: result.url,
        published_date: result.publishedDate,
        author: result.author,
        favicon: result.favicon,
        ...(result.text !== undefined ? { text: result.text } : {}),
        ...(result.highlights !== undefined ? { highlights: result.highlights } : {}),
        ...(read && "page" in read ? { page: read.page } : {}),
        ...(read && "error" in read ? { page_error: read.error } : {}),
      };
    }),
    usage: {
      cost_usd: value.costUsd,
      credits: value.credits ?? null,
      search_time_ms: value.searchTimeMs,
      ...(reads.length ? { pages_read: reads.filter((outcome) => "page" in outcome).length } : {}),
    },
  };
}

/**
 * Runs one search on healthy slots of the model's provider in rotation. Each attempt holds the slot's admission lease and
 * its own quota reservation inside one total deadline. Only credential, balance, rate-limit and
 * transient failures fail over; a query the provider rejects is returned at once.
 */
export async function dispatchSearch(input: {
  requestId: string;
  clientId: string;
  model: SearchModelProfile;
  request: SearchRequest;
  signal?: AbortSignal;
  deadlineAt?: number;
}): Promise<SearchDispatch> {
  const { requestId, clientId, model, request } = input;
  const adapter = SEARCH_ADAPTERS[model.provider];
  const startedAt = Date.now();
  const refused = adapter.validate?.(request);
  if (refused) return { ok: false, response: jsonError(refused.status, refused.message, refused.code, requestId, refused.param) };
  const deadlineAt = input.deadlineAt ?? startedAt + SEARCH_TOTAL_MS;

  let credentials: ProviderCredential[];
  let health: Map<string, any>;
  try {
    credentials = await getProviderCredentials(adapter.provider);
    if (!credentials.length) return unavailable(requestId, `No ${adapter.label} slot with an API key is configured.`, "model_unavailable");
    const db = await getDb();
    const rows = await db.collection<any>("credential_health").find({ provider: adapter.provider, fingerprint: { $in: credentials.map((credential) => credential.fingerprint) } }).toArray();
    health = new Map(rows.map((row) => [row.fingerprint, row]));
  } catch {
    return unavailable(requestId, "Search routing state is temporarily unavailable.", "dependency_unavailable");
  }

  const now = Date.now();
  const candidates = credentials.filter((credential) => {
    const h = health.get(credential.fingerprint);
    return !h?.paused && h?.authStatus !== "invalid" && !coolingDown(h?.cooldownUntil, now);
  });
  if (!candidates.length) return benchedResponse(adapter, requestId, credentials, health, now) ?? unavailable(requestId, `No healthy ${adapter.label} slot is currently available.`, "model_unavailable");

  const requestScopes = ["global", `client:${clientId}`];
  const requestLease = `${requestId}:${model.id}`;
  try {
    const admission = await checkAdmission(requestScopes, requestLease);
    if (!admission.allowed) return { ok: false, response: jsonError(429, "Too many concurrent or recent requests for this key.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 2) };
  } catch {
    return unavailable(requestId, "Search routing state is temporarily unavailable.", "dependency_unavailable");
  }

  try {
    const outcome = await searchOnSlots({ adapter, requestId, model, request, ordered: rotate(candidates, await nextCursor(model.id)), deadlineAt, signal: input.signal });
    await recordSearch({ requestId, clientId, model, startedAt, status: outcome.ok ? "completed" : outcome.response.status === 499 ? "cancelled" : "failed", upstreamStatus: outcome.ok ? undefined : outcome.response.status, results: outcome.ok ? outcome.value.results.length : 0 });
    return outcome;
  } finally {
    await releaseAdmission(requestScopes, requestLease).catch(() => undefined);
  }
}

async function searchOnSlots(input: {
  adapter: SearchAdapter;
  requestId: string;
  model: SearchModelProfile;
  request: SearchRequest;
  ordered: ProviderCredential[];
  deadlineAt: number;
  signal?: AbortSignal;
}): Promise<SearchDispatch> {
  const { adapter, requestId, model, request, ordered, deadlineAt } = input;
  const failures: Failure[] = [];
  let attempts = 0;
  let busy = false;

  for (const credential of ordered) {
    if (attempts >= SEARCH_MAX_ATTEMPTS) break;
    if (input.signal?.aborted) return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 1_000) {
      failures.push({ status: 504 });
      break;
    }

    const lease = `${requestId}:${model.id}:${credential.slot}`;
    const scopes = [`provider:${adapter.provider}:account:${credential.slot}`, `binding:${model.id}:${credential.slot}`];
    let admitted = false;
    let reservation: QuotaReservation | undefined;
    let outcome: SettlementOutcome = "failed";
    try {
      const admission = await checkAdmission(scopes, lease, adapter.slotLimits);
      if (!admission.allowed) {
        busy = true;
        continue;
      }
      admitted = true;

      const quota = await reserveQuota({ profile: searchQuotaProfile(model), slot: credential.slot, estimate: 1, attemptId: lease });
      if (!quota.allowed) {
        busy = true;
        failures.push({ status: 429, retryAfter: Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000) });
        continue;
      }
      reservation = quota.reservation;

      attempts += 1;
      const timeout = AbortSignal.timeout(Math.min(SEARCH_ATTEMPT_MS, remainingMs));
      const value = await adapter.search({ request, apiKey: credential.secret, signal: input.signal ? AbortSignal.any([timeout, input.signal]) : timeout });
      outcome = "completed";
      const finished = new Date();
      // A health write that fails must not turn a completed (and billed) search into an error.
      await getDb().then((db) => db.collection<any>("credential_health").updateOne(
        { provider: adapter.provider, fingerprint: credential.fingerprint },
        { $set: { authStatus: "healthy", lastSuccessAt: finished, lastSuccessModel: model.upstream, updatedAt: finished }, $unset: { cooldownUntil: "", lastErrorStatus: "", lastErrorCode: "" } },
        { upsert: true },
      )).catch(() => undefined);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof SearchProviderError) {
        // A query the provider refused was still a call; its quota is settled as used.
        if (!error.failover) {
          outcome = "completed";
          return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, error.param, error.retryAfter) };
        }
        failures.push({ status: error.status, retryAfter: error.retryAfter, code: error.code });
        await markCredential(adapter.provider, credential.fingerprint, error);
        continue;
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        if (input.signal?.aborted) return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
        failures.push({ status: 504 });
        await markCredential(adapter.provider, credential.fingerprint, new SearchProviderError(504, "gateway_timeout", "timeout", { benchSeconds: 30 }));
        continue;
      }
      return unavailable(requestId, "Search routing state is temporarily unavailable.", "dependency_unavailable");
    } finally {
      if (reservation) await settleQuota(reservation, { outcome, usage: outcome === "completed" ? { total: 1 } : undefined }).catch(() => false);
      if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    }
  }

  if (!failures.length && busy) return { ok: false, response: jsonError(429, `All ${adapter.label} slots are busy.`, "rate_limit_exceeded", requestId, null, 2) };
  if (!failures.length) return unavailable(requestId, `No healthy ${adapter.label} slot is currently available.`, "model_unavailable");
  const quotaExhausted = failures.every((failure) => failure.code === "upstream_quota_exhausted");
  const status = failures.some((failure) => failure.status === 429) ? 429
    : failures.some((failure) => failure.status === 504) ? 504
    : failures.some((failure) => failure.status >= 500) ? 503 : 502;
  // A spent balance waits for the monthly reset; any other failure, such as a 2 s rate limit on another slot, sets the wait.
  const waits = (quotaExhausted ? failures : failures.filter((failure) => failure.code !== "upstream_quota_exhausted")).map((failure) => failure.retryAfter || 30);
  const retryAfter = Math.max(1, quotaExhausted ? Math.max(...waits) : Math.min(...waits));
  const message = status === 429 ? (quotaExhausted ? `${adapter.label}'s free allowance is used up on every available slot.` : `${adapter.label} is rate limited for this gateway.`)
    : status === 504 ? "Search provider request timed out."
    : status === 503 ? "Search provider is temporarily unavailable."
    : "Search provider request failed.";
  const code = status === 429 ? (quotaExhausted ? "provider_quota_exhausted" : "rate_limit_exceeded") : status === 504 ? "gateway_timeout" : status === 503 ? "provider_unavailable" : "upstream_error";
  return { ok: false, response: jsonError(status, message, code, requestId, null, Math.min(3_600, retryAfter)) };
}

async function markCredential(provider: string, fingerprint: string, error: SearchProviderError) {
  const now = new Date();
  const update: Record<string, unknown> = { lastErrorStatus: error.status, lastErrorCode: error.code, updatedAt: now };
  if (error.invalidCredential) update.authStatus = "invalid";
  if (error.benchSeconds) update.cooldownUntil = new Date(Date.now() + error.benchSeconds * 1_000);
  await getDb().then((db) => db.collection<any>("credential_health").updateOne({ provider, fingerprint }, { $set: update }, { upsert: true })).catch(() => undefined);
}

async function recordSearch(input: { requestId: string; clientId: string; model: SearchModelProfile; startedAt: number; status: string; upstreamStatus?: number; results: number }) {
  const elapsed = Date.now() - input.startedAt;
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: input.model.id,
      model: input.model.id,
      provider: input.model.provider,
      protocol: "search",
      status: input.status,
      ...(input.upstreamStatus ? { upstreamStatus: input.upstreamStatus } : {}),
      usage: input.status === "completed" ? { total: 1 } : undefined,
      ...(input.status === "completed" ? { latencyMs: elapsed, results: input.results } : { durationMs: elapsed }),
      createdAt: new Date(input.startedAt),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
