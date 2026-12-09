import { getDb } from "@/lib/db";
import { env } from "@/lib/env";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import { TRANSLATION_MODEL_ID, codePoints } from "@/lib/translation-requests";
import { TranslationProviderError, translateMyMemory, type TranslationResult } from "@/lib/providers/mymemory-translate";
import { checkAdmission, getRedis, releaseAdmission, type AdmissionLimits } from "@/lib/redis";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

/** Total budget from the start of the route, below its 60 s maxDuration, so the lease, quota and record always settle. */
export const TRANSLATION_TOTAL_MS = 50_000;
export const TRANSLATION_ATTEMPT_MS = 15_000;
/** Set when MyMemory reports the daily quota used up, so later requests fail fast instead of spending calls. */
export const MYMEMORY_EXHAUSTED_KEY = "fr:v1:mymemory:exhausted";
/** MyMemory publishes no request rate; 30 calls a minute and 2 in flight keep the gateway's shared IP polite. */
const KEYLESS_LIMITS: AdmissionLimits = { providerPerMinute: 30, bindingPerMinute: 30, providerConcurrency: 2 };

export type TranslationDispatch = { ok: true; results: TranslationResult[] } | { ok: false; response: Response };

/** Quota is keyed by model: MyMemory has no account slot, so the keyless route uses slot 0, in characters. */
function keylessProfile(): ModelProfile {
  return {
    id: TRANSLATION_MODEL_ID,
    provider: "mymemory",
    upstream: "get",
    label: "MyMemory translation (keyless)",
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

export function translationPayload(results: TranslationResult[], source: string, target: string) {
  return {
    object: "list",
    model: TRANSLATION_MODEL_ID,
    source,
    target,
    data: results.map((result, index) => ({ object: "translation", index, text: result.text, match: result.match })),
    usage: { characters: results.reduce((sum, result) => sum + result.characters, 0) },
  };
}

async function exhaustedFor(): Promise<number> {
  try {
    const ttl = Number(await getRedis().ttl(MYMEMORY_EXHAUSTED_KEY));
    return ttl > 0 ? ttl : 0;
  } catch {
    return 0;
  }
}

/**
 * Translates each text in order under one admission lease and one quota reservation (in characters),
 * inside one deadline that ends before the route's maxDuration. MyMemory has no credential to rotate,
 * so each text makes one attempt; the first failure ends the request.
 */
export async function dispatchMyMemoryTranslation(input: {
  requestId: string;
  clientId: string;
  inputs: string[];
  source: string;
  target: string;
  signal?: AbortSignal;
  deadlineAt?: number;
}): Promise<TranslationDispatch> {
  const { requestId, clientId, inputs, source, target } = input;
  const startedAt = Date.now();
  const deadlineAt = input.deadlineAt ?? startedAt + TRANSLATION_TOTAL_MS;
  const lease = `${requestId}:${TRANSLATION_MODEL_ID}:keyless`;
  const scopes = ["global", `client:${clientId}`, "provider:mymemory:account:keyless", `binding:${TRANSLATION_MODEL_ID}:keyless`];
  const estimate = inputs.reduce((sum, text) => sum + codePoints(text), 0);
  let admitted = false;
  let reservation: QuotaReservation | undefined;
  let outcome: SettlementOutcome = "failed";
  const results: TranslationResult[] = [];
  let record: { status: string; upstreamStatus?: number } | undefined;
  try {
    const benched = await exhaustedFor();
    if (benched) return { ok: false, response: jsonError(429, "MyMemory's free daily translation quota for this gateway is used up.", "provider_quota_exhausted", requestId, null, benched) };

    let admission: Awaited<ReturnType<typeof checkAdmission>>;
    try { admission = await checkAdmission(scopes, lease, KEYLESS_LIMITS); }
    catch { return { ok: false, response: jsonError(503, "Translation routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!admission.allowed) return { ok: false, response: jsonError(429, "MyMemory is busy for this gateway. Retry shortly.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 3) };
    admitted = true;

    let quota: Awaited<ReturnType<typeof reserveQuota>>;
    try { quota = await reserveQuota({ profile: keylessProfile(), slot: 0, estimate, attemptId: lease }); }
    catch { return { ok: false, response: jsonError(503, "Translation routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!quota.allowed) return { ok: false, response: jsonError(429, "The gateway's daily translation quota is used up.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)) };
    reservation = quota.reservation;

    for (const text of inputs) {
      if (input.signal?.aborted) {
        record = { status: "cancelled" };
        return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
      }
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 1_000) {
        record = { status: "failed", upstreamStatus: 504 };
        return { ok: false, response: jsonError(504, "MyMemory timed out.", "gateway_timeout", requestId, null, 30) };
      }
      const timeout = AbortSignal.timeout(Math.min(TRANSLATION_ATTEMPT_MS, remainingMs));
      results.push(await translateMyMemory({ text, source, target, email: env.myMemoryEmail || undefined, signal: input.signal ? AbortSignal.any([timeout, input.signal]) : timeout }));
    }
    outcome = "completed";
    record = { status: "completed" };
    return { ok: true, results };
  } catch (error) {
    if (error instanceof TranslationProviderError) {
      record = { status: "failed", upstreamStatus: error.status };
      if (error.options.quotaExhausted) {
        await getRedis().set(MYMEMORY_EXHAUSTED_KEY, "1", { ex: Math.max(60, Math.min(86_400, error.options.retryAfter ?? 3_600)) }).catch(() => undefined);
      }
      return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, error.options.param ?? null, error.options.retryAfter ?? 60) };
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      if (input.signal?.aborted) {
        record = { status: "cancelled" };
        return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
      }
      record = { status: "failed", upstreamStatus: 504 };
      return { ok: false, response: jsonError(504, "MyMemory timed out.", "gateway_timeout", requestId, null, 30) };
    }
    record = { status: "failed", upstreamStatus: 503 };
    return { ok: false, response: jsonError(503, "MyMemory is temporarily unavailable.", "provider_unavailable", requestId, null, 30) };
  } finally {
    const used = results.reduce((sum, result) => sum + result.characters, 0);
    // Texts translated before a failure still used MyMemory's quota, so they are settled as used.
    if (reservation) await settleQuota(reservation, { outcome: used > 0 ? "completed" : outcome, usage: { total: used } }).catch(() => false);
    if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    if (record) await recordTranslation({ requestId, clientId, startedAt, ...record, characters: used });
  }
}

async function recordTranslation(input: { requestId: string; clientId: string; startedAt: number; status: string; upstreamStatus?: number; characters: number }) {
  const elapsed = Date.now() - input.startedAt;
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: TRANSLATION_MODEL_ID,
      model: TRANSLATION_MODEL_ID,
      provider: "mymemory",
      protocol: "translation",
      status: input.status,
      ...(input.upstreamStatus ? { upstreamStatus: input.upstreamStatus } : {}),
      usage: input.characters > 0 ? { total: input.characters } : undefined,
      ...(input.status === "completed" ? { latencyMs: elapsed } : { durationMs: elapsed }),
      createdAt: new Date(input.startedAt),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
