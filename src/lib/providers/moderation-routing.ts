import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import type { ModerationModelProfile } from "@/lib/models/moderation-catalog";
import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { ModerationProviderError, checkSightengineText, type SightengineTextResult } from "@/lib/providers/sightengine-moderation";
import { checkAdmission, getRedis, releaseAdmission } from "@/lib/redis";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

export const MODERATION_MAX_ATTEMPTS = 3;
export const MODERATION_ATTEMPT_MS = 20_000;
/** Sightengine's free plan allows one request a second per account. */
export const MODERATION_MIN_INTERVAL_MS = 1_100;

export type ModerationDispatch = { ok: true; results: SightengineTextResult[] } | { ok: false; response: Response };

type Failure = { status: number; retryAfter?: number };

function coolingDown(value: Date | string | null | undefined, now: number) {
  return Boolean(value && new Date(value).getTime() > now);
}

function parseRetryAfterSeconds(value?: string) {
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(300, Math.ceil(seconds)) : undefined;
}

function rotate<T>(items: T[], cursor: number): T[] {
  if (items.length < 2) return items;
  const offset = ((cursor % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

async function nextCursor(modelId: string) {
  try {
    return Number(await getRedis().incr(`fr:v1:moderation:cursor:${modelId}`));
  } catch {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  }
}

/** Quota is keyed by model and slot. Moderation charges one operation per text. */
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

/**
 * Moderates each text on healthy Sightengine slots. Every attempt holds its own
 * admission lease and quota reservation. Only credential, rate-limit and
 * transient failures fail over; a text Sightengine rejects is returned at once.
 */
export async function dispatchSightengineModeration(input: {
  requestId: string;
  clientId: string;
  model: ModerationModelProfile;
  inputs: string[];
  lang: string;
}): Promise<ModerationDispatch> {
  const { requestId, clientId, model, inputs, lang } = input;
  const startedAt = Date.now();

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

  const ordered = rotate(candidates, await nextCursor(model.id));
  const cooledNow = new Set<string>();
  const results: SightengineTextResult[] = [];
  let lastCallAt = 0;

  for (const text of inputs) {
    const wait = lastCallAt ? MODERATION_MIN_INTERVAL_MS - (Date.now() - lastCallAt) : 0;
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    const outcome = await moderateOne({ requestId, clientId, model, text, lang, ordered, cooledNow, onCall: () => { lastCallAt = Date.now(); } });
    if (!outcome.ok) {
      await recordModeration({ requestId, clientId, model, status: "failed", durationMs: Date.now() - startedAt, operations: results.reduce((sum, item) => sum + item.operations, 0) });
      return outcome;
    }
    results.push(outcome.value);
  }

  await recordModeration({ requestId, clientId, model, status: "completed", durationMs: Date.now() - startedAt, operations: results.reduce((sum, item) => sum + item.operations, 0) });
  return { ok: true, results };
}

async function moderateOne(input: {
  requestId: string;
  clientId: string;
  model: ModerationModelProfile;
  text: string;
  lang: string;
  ordered: ProviderCredential[];
  cooledNow: Set<string>;
  onCall: () => void;
}): Promise<{ ok: true; value: SightengineTextResult } | { ok: false; response: Response }> {
  const { requestId, clientId, model, text, lang, ordered, cooledNow } = input;
  const failures: Failure[] = [];
  let attempts = 0;
  let busy = false;

  for (const credential of ordered) {
    if (attempts >= MODERATION_MAX_ATTEMPTS) break;
    if (cooledNow.has(credential.fingerprint)) continue;

    const lease = `${requestId}:${model.id}:${credential.slot}`;
    const scopes = ["global", `client:${clientId}`, `provider:sightengine:account:${credential.slot}`, `binding:${model.id}:${credential.slot}`];
    let admitted = false;
    let reservation: QuotaReservation | undefined;
    let outcome: SettlementOutcome = "failed";
    let usage: { total?: number } | undefined;
    try {
      const admission = await checkAdmission(scopes, lease);
      if (!admission.allowed) {
        busy = true;
        continue;
      }
      admitted = true;

      const quota = await reserveQuota({ profile: moderationQuotaProfile(model), slot: credential.slot, estimate: 1, attemptId: lease });
      if (!quota.allowed) {
        return { ok: false, response: jsonError(429, "Provider quota is temporarily exhausted.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)) };
      }
      reservation = quota.reservation;

      attempts += 1;
      input.onCall();
      const value = await checkSightengineText({
        text,
        lang,
        apiUser: credential.fields.apiUser,
        apiSecret: credential.secret,
        signal: AbortSignal.timeout(MODERATION_ATTEMPT_MS),
      });
      usage = { total: value.operations };
      outcome = "completed";
      const finished = new Date();
      await (await getDb()).collection<any>("credential_health").updateOne(
        { provider: "sightengine", fingerprint: credential.fingerprint },
        { $set: { authStatus: "healthy", lastSuccessAt: finished, lastSuccessModel: model.upstream, updatedAt: finished }, $unset: { cooldownUntil: "" } },
        { upsert: true },
      ).catch(() => undefined);
      return { ok: true, value };
    } catch (error) {
      if (error instanceof ModerationProviderError) {
        if (error.status === 400) return { ok: false, response: jsonError(400, error.message, error.code, requestId, "input", 60) };
        const retryAfter = parseRetryAfterSeconds(error.retryAfter);
        failures.push({ status: error.status, retryAfter });
        cooledNow.add(credential.fingerprint);
        await markCredential(credential.fingerprint, error.status, retryAfter);
        continue;
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        failures.push({ status: 504 });
        cooledNow.add(credential.fingerprint);
        await markCredential(credential.fingerprint, 504);
        continue;
      }
      return unavailable(requestId, "Moderation provider is temporarily unavailable.", "provider_unavailable");
    } finally {
      if (reservation) await settleQuota(reservation, { outcome, usage }).catch(() => false);
      if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    }
  }

  if (!failures.length && busy) return { ok: false, response: jsonError(429, "All Sightengine slots are busy.", "rate_limit_exceeded", requestId, null, 2) };
  const status = failures.some((failure) => failure.status === 429) ? 429
    : failures.some((failure) => failure.status === 504) ? 504
    : failures.some((failure) => failure.status >= 500 || failure.status === 401) ? 503 : 502;
  const retryAfter = Math.max(1, ...failures.map((failure) => failure.retryAfter || 30));
  const message = status === 429 ? "Sightengine is rate limited for this account."
    : status === 504 ? "Moderation provider request timed out."
    : status === 503 ? "Moderation provider is temporarily unavailable."
    : "Moderation provider request failed.";
  const code = status === 429 ? "rate_limit_exceeded" : status === 504 ? "gateway_timeout" : status === 503 ? "provider_unavailable" : "upstream_error";
  return { ok: false, response: jsonError(status, message, code, requestId, null, retryAfter) };
}

async function markCredential(fingerprint: string, status: number, retryAfter?: number) {
  const now = new Date();
  const update: Record<string, unknown> = { lastErrorStatus: status, updatedAt: now };
  if (status === 401) update.authStatus = "invalid";
  else if (status === 429) update.cooldownUntil = new Date(Date.now() + Math.max(10, retryAfter ?? 60) * 1_000);
  else update.cooldownUntil = new Date(Date.now() + 30_000);
  await (await getDb()).collection<any>("credential_health").updateOne({ provider: "sightengine", fingerprint }, { $set: update }, { upsert: true }).catch(() => undefined);
}

async function recordModeration(input: { requestId: string; clientId: string; model: ModerationModelProfile; status: string; durationMs: number; operations: number }) {
  const now = new Date();
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: input.model.id,
      model: input.model.id,
      provider: "sightengine",
      protocol: "moderation",
      status: input.status,
      usage: input.operations > 0 ? { total: input.operations } : undefined,
      durationMs: input.durationMs,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
