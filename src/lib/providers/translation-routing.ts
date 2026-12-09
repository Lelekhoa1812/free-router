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
/** MyMemory publishes no request rate; 30 calls a minute and 2 in flight, counted per MyMemory call, keep the gateway's shared IP polite. */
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
 * Translates each text in order. The request holds one gateway and per-client admission lease; each
 * MyMemory call then holds its own provider lease and quota reservation (in characters), so the
 * 30-a-minute window counts MyMemory calls, not requests. Everything runs inside one deadline that
 * ends before the route's maxDuration. MyMemory has no credential to rotate, so each text makes one
 * attempt and the first failure ends the request.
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
  const results: TranslationResult[] = [];
  const finish = async (status: string, outcome: TranslationDispatch, upstreamStatus?: number) => {
    await recordTranslation({ requestId, clientId, startedAt, status, upstreamStatus, characters: results.reduce((sum, result) => sum + result.characters, 0) });
    return outcome;
  };

  const benched = await exhaustedFor();
  if (benched) return { ok: false, response: jsonError(429, "MyMemory's free daily translation quota for this gateway is used up.", "provider_quota_exhausted", requestId, null, benched) };

  const requestScopes = ["global", `client:${clientId}`];
  const requestLease = `${requestId}:${TRANSLATION_MODEL_ID}`;
  try {
    const admission = await checkAdmission(requestScopes, requestLease);
    if (!admission.allowed) return { ok: false, response: jsonError(429, "Too many concurrent or recent requests for this key.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 2) };
  } catch {
    return { ok: false, response: jsonError(503, "Translation routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) };
  }

  try {
    for (const [index, text] of inputs.entries()) {
      if (input.signal?.aborted) return finish("cancelled", { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) });
      const outcome = await translateOne({ requestId, index, text, source, target, deadlineAt, signal: input.signal });
      if (!outcome.ok) {
        // A refusal before any MyMemory call (admission, ledger, routing state) is not recorded, as in extract,
        // unless earlier texts in this request were already translated.
        if (outcome.preflight && !results.length) return outcome;
        return finish(outcome.response.status === 499 ? "cancelled" : "failed", outcome, outcome.response.status === 499 ? undefined : outcome.response.status);
      }
      results.push(outcome.value);
    }
    return finish("completed", { ok: true, results });
  } finally {
    await releaseAdmission(requestScopes, requestLease).catch(() => undefined);
  }
}

type OneOutcome = { ok: true; value: TranslationResult } | { ok: false; response: Response; preflight?: boolean };

async function translateOne(input: { requestId: string; index: number; text: string; source: string; target: string; deadlineAt: number; signal?: AbortSignal }): Promise<OneOutcome> {
  const { requestId, text } = input;
  const lease = `${requestId}:${TRANSLATION_MODEL_ID}:keyless:${input.index}`;
  const scopes = ["provider:mymemory:account:keyless", `binding:${TRANSLATION_MODEL_ID}:keyless`];
  const characters = codePoints(text);
  let admitted = false;
  let reservation: QuotaReservation | undefined;
  let outcome: SettlementOutcome = "failed";
  let used = 0;
  try {
    let admission: Awaited<ReturnType<typeof checkAdmission>>;
    try { admission = await checkAdmission(scopes, lease, KEYLESS_LIMITS); }
    catch { return { ok: false, preflight: true, response: jsonError(503, "Translation routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!admission.allowed) return { ok: false, preflight: true, response: jsonError(429, "MyMemory is busy for this gateway. Retry shortly.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 3) };
    admitted = true;

    let quota: Awaited<ReturnType<typeof reserveQuota>>;
    try { quota = await reserveQuota({ profile: keylessProfile(), slot: 0, estimate: characters, attemptId: lease }); }
    catch { return { ok: false, preflight: true, response: jsonError(503, "Translation routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!quota.allowed) {
      const retryAfter = Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000);
      // The local 5,000-character day mirrors MyMemory's own, so a spent day reads the same whichever side trips first.
      return quota.reason === "token_day"
        ? { ok: false, preflight: true, response: jsonError(429, "Today's MyMemory translation allowance is used up.", "provider_quota_exhausted", requestId, null, retryAfter) }
        : { ok: false, preflight: true, response: jsonError(429, "The gateway's translation rate limit is reached. Retry shortly.", "rate_limit_exceeded", requestId, null, retryAfter) };
    }
    reservation = quota.reservation;

    const remainingMs = input.deadlineAt - Date.now();
    if (remainingMs <= 1_000) return { ok: false, response: jsonError(504, "MyMemory timed out.", "gateway_timeout", requestId, null, 30) };
    const timeout = AbortSignal.timeout(Math.min(TRANSLATION_ATTEMPT_MS, remainingMs));
    const value = await translateMyMemory({ text, source: input.source, target: input.target, email: env.myMemoryEmail || undefined, signal: input.signal ? AbortSignal.any([timeout, input.signal]) : timeout });
    outcome = "completed";
    used = value.characters;
    return { ok: true, value };
  } catch (error) {
    if (error instanceof TranslationProviderError) {
      if (error.options.quotaExhausted) {
        await getRedis().set(MYMEMORY_EXHAUSTED_KEY, "1", { ex: Math.max(60, Math.min(86_400, error.options.retryAfter ?? 3_600)) }).catch(() => undefined);
      }
      return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, error.options.param ?? null, error.options.retryAfter ?? 60) };
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      // The text was already sent, so MyMemory has most likely counted it: keep the reservation as used.
      outcome = "completed";
      used = characters;
      if (input.signal?.aborted) return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
      return { ok: false, response: jsonError(504, "MyMemory timed out.", "gateway_timeout", requestId, null, 30) };
    }
    return { ok: false, response: jsonError(503, "MyMemory is temporarily unavailable.", "provider_unavailable", requestId, null, 30) };
  } finally {
    if (reservation) await settleQuota(reservation, { outcome, usage: { total: used } }).catch(() => false);
    if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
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
