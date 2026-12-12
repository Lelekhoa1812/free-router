import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import type { ModerationModelProfile } from "@/lib/models/moderation-catalog";
import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { ModerationProviderError, SIGHTENGINE_CATEGORIES, SIGHTENGINE_FLAG_CATEGORIES, checkSightengineText, sightengineOperations, type SightengineTextResult } from "@/lib/providers/sightengine-moderation";
import { checkAdmission, claimPace, getKv, releaseAdmission, type AdmissionLimits } from "@/lib/coordination";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

export const MODERATION_MAX_ATTEMPTS = 3;
export const MODERATION_ATTEMPT_MS = 20_000;
/** Below the routes' 300 s maxDuration, so leases, quota and the request record always settle. */
export const MODERATION_TOTAL_MS = 280_000;
/** Sightengine's free plan allows one request a second per account, averaged over 10 s. */
export const MODERATION_MIN_INTERVAL_MS = 1_100;
/** One Sightengine account takes 60 calls a minute and, to keep pacing exact, one call at a time. */
const SLOT_LIMITS: AdmissionLimits = { providerPerMinute: 60, bindingPerMinute: 60, providerConcurrency: 1 };

export type ModerationDispatch = { ok: true; results: SightengineTextResult[] } | { ok: false; response: Response };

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
    return Number(await getKv().incr(`fr:v1:moderation:cursor:${modelId}`));
  } catch {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  }
}

/** Quota is keyed by model and slot, in Sightengine operations (one per 1,000 characters). */
function moderationQuotaProfile(model: ModerationModelProfile): ModelProfile {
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

/** The public response for one text. `flagged` counts only the harm categories; null categories were not checked. */
export function moderationResult(value: SightengineTextResult) {
  const categories = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, value.matches[category] === null ? null : value.matches[category]!.length > 0])) as Record<string, boolean | null>;
  const matches = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, value.matches[category] ?? []]));
  return { flagged: SIGHTENGINE_FLAG_CATEGORIES.some((category) => categories[category] === true), categories, matches };
}

export function moderationOperations(results: SightengineTextResult[]) {
  return results.reduce((sum, item) => sum + item.operations, 0);
}

/**
 * Moderates each text on healthy Sightengine slots. Each call is paced per slot across
 * requests (coordination store), holds the slot's admission lease and its own quota reservation, and
 * runs inside one total deadline. Only credential, rate-limit, quota and transient failures
 * fail over; a text Sightengine rejects is returned at once.
 */
export async function dispatchSightengineModeration(input: {
  requestId: string;
  clientId: string;
  model: ModerationModelProfile;
  inputs: string[];
  lang: string;
  /** When the caller disconnects, no further texts are sent. */
  signal?: AbortSignal;
  /** Absolute deadline; defaults to MODERATION_TOTAL_MS from now. */
  deadlineAt?: number;
}): Promise<ModerationDispatch> {
  const { requestId, clientId, model, inputs, lang } = input;
  const startedAt = Date.now();
  const deadlineAt = input.deadlineAt ?? startedAt + MODERATION_TOTAL_MS;

  let credentials: ProviderCredential[];
  let health: Map<string, any>;
  try {
    credentials = (await getProviderCredentials("sightengine")).filter((credential) => typeof credential.fields.apiUser === "string" && credential.fields.apiUser.length > 0);
    if (!credentials.length) return unavailable(requestId, "No Sightengine slot with an API user and secret is configured.", "model_unavailable");
    const db = await getDb();
    const rows = await db.collection<any>("credential_health").find({ provider: "sightengine", fingerprint: { $in: credentials.map((credential) => credential.fingerprint) } }).toArray();
    health = new Map(rows.map((row) => [row.fingerprint, row]));
  } catch {
    return unavailable(requestId, "Moderation routing state is temporarily unavailable.", "dependency_unavailable");
  }

  const now = Date.now();
  const candidates = credentials.filter((credential) => {
    const h = health.get(credential.fingerprint);
    return !h?.paused && h?.authStatus !== "invalid" && !coolingDown(h?.cooldownUntil, now);
  });
  if (!candidates.length) return unavailable(requestId, "No healthy Sightengine slot is currently available.", "model_unavailable");

  // One gateway-wide and per-client admission for the whole request, so a batch counts once.
  const requestScopes = ["global", `client:${clientId}`];
  const requestLease = `${requestId}:${model.id}`;
  try {
    const admission = await checkAdmission(requestScopes, requestLease);
    if (!admission.allowed) return { ok: false, response: jsonError(429, "Too many concurrent or recent requests for this key.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 2) };
  } catch {
    return unavailable(requestId, "Moderation routing state is temporarily unavailable.", "dependency_unavailable");
  }

  try {
    const ordered = rotate(candidates, await nextCursor(model.id));
    const cooledNow = new Set<string>();
    const results: SightengineTextResult[] = [];
    for (const text of inputs) {
      if (input.signal?.aborted) {
        await recordModeration({ requestId, clientId, model, startedAt, status: "cancelled", operations: moderationOperations(results) });
        return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
      }
      const outcome = await moderateOne({ requestId, clientId, model, text, lang, ordered, cooledNow, deadlineAt, signal: input.signal });
      if (!outcome.ok) {
        await recordModeration({ requestId, clientId, model, startedAt, status: "failed", upstreamStatus: outcome.response.status, operations: moderationOperations(results) });
        return outcome;
      }
      results.push(outcome.value);
    }
    await recordModeration({ requestId, clientId, model, startedAt, status: "completed", operations: moderationOperations(results) });
    return { ok: true, results };
  } finally {
    await releaseAdmission(requestScopes, requestLease).catch(() => undefined);
  }
}

async function sleep(ms: number, signal?: AbortSignal) {
  if (ms <= 0) return;
  await new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true });
  });
}

/** Waits until this slot's one-a-second window is free, within the deadline. False when the deadline would pass first. */
async function awaitPace(slot: number, deadlineAt: number, signal?: AbortSignal) {
  const key = `fr:v1:pace:sightengine:${slot}`;
  for (let tries = 0; tries < 20; tries += 1) {
    const wait = await claimPace(key, MODERATION_MIN_INTERVAL_MS);
    if (wait === 0) return true;
    if (Date.now() + wait >= deadlineAt || signal?.aborted) return false;
    await sleep(Math.min(wait, MODERATION_MIN_INTERVAL_MS), signal);
  }
  return false;
}

async function moderateOne(input: {
  requestId: string;
  clientId: string;
  model: ModerationModelProfile;
  text: string;
  lang: string;
  ordered: ProviderCredential[];
  cooledNow: Set<string>;
  deadlineAt: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; value: SightengineTextResult } | { ok: false; response: Response }> {
  const { requestId, model, text, lang, ordered, cooledNow, deadlineAt } = input;
  const failures: Failure[] = [];
  let attempts = 0;
  let busy = false;

  for (const credential of ordered) {
    if (attempts >= MODERATION_MAX_ATTEMPTS) break;
    if (cooledNow.has(credential.fingerprint)) continue;
    if (deadlineAt - Date.now() <= 0) {
      failures.push({ status: 504 });
      break;
    }

    const lease = `${requestId}:${model.id}:${credential.slot}`;
    const scopes = [`provider:sightengine:account:${credential.slot}`, `binding:${model.id}:${credential.slot}`];
    let admitted = false;
    let reservation: QuotaReservation | undefined;
    let outcome: SettlementOutcome = "failed";
    let usage: { total?: number } | undefined;
    try {
      const admission = await checkAdmission(scopes, lease, SLOT_LIMITS);
      if (!admission.allowed) {
        busy = true;
        continue;
      }
      admitted = true;

      const quota = await reserveQuota({ profile: moderationQuotaProfile(model), slot: credential.slot, estimate: sightengineOperations(text), attemptId: lease });
      if (!quota.allowed) {
        return { ok: false, response: jsonError(429, "Provider quota is temporarily exhausted.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)) };
      }
      reservation = quota.reservation;

      if (!await awaitPace(credential.slot, deadlineAt, input.signal)) {
        busy = true;
        continue;
      }
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        failures.push({ status: 504 });
        break;
      }

      attempts += 1;
      const timeout = AbortSignal.timeout(Math.min(MODERATION_ATTEMPT_MS, remainingMs));
      const value = await checkSightengineText({
        text,
        lang,
        apiUser: credential.fields.apiUser,
        apiSecret: credential.secret,
        signal: input.signal ? AbortSignal.any([timeout, input.signal]) : timeout,
      });
      usage = { total: value.operations };
      outcome = "completed";
      const finished = new Date();
      // A health write that fails must not turn a completed (and counted) check into an error.
      await getDb().then((db) => db.collection<any>("credential_health").updateOne(
        { provider: "sightengine", fingerprint: credential.fingerprint },
        { $set: { authStatus: "healthy", lastSuccessAt: finished, lastSuccessModel: model.upstream, updatedAt: finished }, $unset: { cooldownUntil: "", lastErrorStatus: "" } },
        { upsert: true },
      )).catch(() => undefined);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof ModerationProviderError) {
        if (!error.failover) return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, error.status === 400 ? error.param : null, error.retryAfter) };
        failures.push({ status: error.status, retryAfter: error.retryAfter, code: error.code });
        cooledNow.add(credential.fingerprint);
        await markCredential(credential.fingerprint, error);
        continue;
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        if (input.signal?.aborted) return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
        failures.push({ status: 504 });
        cooledNow.add(credential.fingerprint);
        await markCredential(credential.fingerprint, new ModerationProviderError(504, "gateway_timeout", "timeout", { benchSeconds: 30 }));
        continue;
      }
      return unavailable(requestId, "Moderation routing state is temporarily unavailable.", "dependency_unavailable");
    } finally {
      if (reservation) await settleQuota(reservation, { outcome, usage }).catch(() => false);
      if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    }
  }

  if (!failures.length && busy) return { ok: false, response: jsonError(429, "All Sightengine slots are busy.", "rate_limit_exceeded", requestId, null, 2) };
  const quotaExhausted = failures.some((failure) => failure.code === "upstream_quota_exhausted");
  const status = failures.some((failure) => failure.status === 429) ? 429
    : failures.some((failure) => failure.status === 504) ? 504
    : failures.some((failure) => failure.status >= 500 || failure.status === 401) ? 503 : 502;
  const retryAfter = Math.max(1, ...failures.map((failure) => failure.retryAfter || 30));
  const message = status === 429 ? (quotaExhausted ? "Sightengine's free-plan limit is used up on every available slot." : "Sightengine is rate limited for this account.")
    : status === 504 ? "Moderation provider request timed out."
    : status === 503 ? "Moderation provider is temporarily unavailable."
    : "Moderation provider request failed.";
  const code = status === 429 ? (quotaExhausted ? "provider_quota_exhausted" : "rate_limit_exceeded") : status === 504 ? "gateway_timeout" : status === 503 ? "provider_unavailable" : "upstream_error";
  return { ok: false, response: jsonError(status, message, code, requestId, null, Math.min(3_600, retryAfter)) };
}

async function markCredential(fingerprint: string, error: ModerationProviderError) {
  const now = new Date();
  const update: Record<string, unknown> = { lastErrorStatus: error.status, lastErrorCode: error.code, updatedAt: now };
  if (error.invalidCredential) update.authStatus = "invalid";
  if (error.benchSeconds) update.cooldownUntil = new Date(Date.now() + error.benchSeconds * 1_000);
  await getDb().then((db) => db.collection<any>("credential_health").updateOne({ provider: "sightengine", fingerprint }, { $set: update }, { upsert: true })).catch(() => undefined);
}

async function recordModeration(input: { requestId: string; clientId: string; model: ModerationModelProfile; startedAt: number; status: string; upstreamStatus?: number; operations: number }) {
  const elapsed = Date.now() - input.startedAt;
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: input.model.id,
      model: input.model.id,
      provider: "sightengine",
      protocol: "moderation",
      status: input.status,
      ...(input.upstreamStatus ? { upstreamStatus: input.upstreamStatus } : {}),
      usage: input.operations > 0 ? { total: input.operations } : undefined,
      ...(input.status === "completed" ? { latencyMs: elapsed } : { durationMs: elapsed }),
      createdAt: new Date(input.startedAt),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
