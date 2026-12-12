import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { RetrievalProviderError, RetrievalRequestError, type RetrievalCredential } from "@/lib/providers/nvidia-retrieval";
import { checkAdmission, getKv, releaseAdmission } from "@/lib/coordination";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";
import { tokenCounts, type TokenCounts } from "@/lib/usage/tokens";

export const RETRIEVAL_MAX_ATTEMPTS = 3;
export const RETRIEVAL_ATTEMPT_MS = 120_000;
export const RETRIEVAL_TOTAL_MS = 280_000;

export type RetrievalProtocol = "rerank" | "documents.parse";

export interface RetrievalModelRef {
  id: string;
  provider: "nvidia";
  upstream: string;
  label: string;
  maxOutput?: number;
}

export interface RetrievalDispatchInput<T> {
  requestId: string;
  clientId: string;
  protocol: RetrievalProtocol;
  model: RetrievalModelRef;
  /** Tokens reserved in the quota ledger before the upstream call. */
  estimate: number;
  call: (credential: RetrievalCredential, signal: AbortSignal) => Promise<T>;
  /** Provider-reported tokens used to settle the reservation; undefined keeps the estimate. */
  usageTotal: (value: T) => number | undefined;
  /** Provider-reported token split recorded with the request; omit when the response carries no usable split. */
  usageTokens?: (value: T) => TokenCounts | undefined;
}

export type RetrievalDispatch<T> = { ok: true; value: T; credential: ProviderCredential } | { ok: false; response: Response };

type Failure = { status: number; retryAfter?: number };

function coolingDown(value: Date | string | null | undefined, now: number) {
  return Boolean(value && new Date(value).getTime() > now);
}

function parseRetryAfterSeconds(value?: string) {
  if (!value) return undefined;
  const numeric = Number(value);
  const seconds = Number.isFinite(numeric) && numeric > 0 ? numeric : (Date.parse(value) - Date.now()) / 1_000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(300, Math.ceil(seconds)) : undefined;
}

function rotate<T>(items: T[], cursor: number): T[] {
  if (items.length < 2) return items;
  const offset = ((cursor % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

async function nextCursor(modelId: string) {
  try {
    return Number(await getKv().incr(`fr:v1:retrieval:cursor:${modelId}`));
  } catch {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  }
}

/** Quota is keyed by model, so the retrieval profile only needs the fields the ledger reads. */
export function retrievalQuotaProfile(model: RetrievalModelRef): ModelProfile {
  return {
    id: model.id,
    provider: model.provider,
    upstream: model.upstream,
    label: model.label,
    context: null,
    maxOutput: model.maxOutput ?? null,
    text: "passed",
    tools: "unsupported",
    schema: "unsupported",
    vision: "unsupported",
    latency: "standard",
    status: "ready",
  };
}

function unavailable<T>(requestId: string, message: string, code: string): RetrievalDispatch<T> {
  return { ok: false, response: jsonError(503, message, code, requestId, null, 60) };
}

/**
 * Runs one retrieval request on healthy NVIDIA credentials. Each attempt holds
 * its own admission lease and quota reservation, which settle whether the
 * upstream call succeeds or fails. Only pre-response failures fail over.
 */
export async function dispatchNvidiaRetrieval<T>(input: RetrievalDispatchInput<T>): Promise<RetrievalDispatch<T>> {
  const { requestId, clientId, protocol, model } = input;
  const startedAt = Date.now();
  const deadlineAt = startedAt + RETRIEVAL_TOTAL_MS;

  let credentials: ProviderCredential[];
  try {
    credentials = await getProviderCredentials("nvidia");
  } catch {
    return unavailable(requestId, "Provider credentials are temporarily unavailable.", "provider_unavailable");
  }
  if (!credentials.length) return unavailable(requestId, "No provider credential is currently configured for this model.", "model_unavailable");

  let db: Awaited<ReturnType<typeof getDb>>;
  let healthRows: any[], bindingRows: any[];
  try {
    db = await getDb();
    const fingerprints = credentials.map((credential) => credential.fingerprint);
    [healthRows, bindingRows] = await Promise.all([
      db.collection<any>("credential_health").find({ provider: "nvidia", fingerprint: { $in: fingerprints } }).toArray(),
      db.collection<any>("retrieval_bindings").find({ provider: "nvidia", model: model.upstream, fingerprint: { $in: fingerprints } }).toArray(),
    ]);
  } catch {
    return unavailable(requestId, "Retrieval routing state is temporarily unavailable.", "dependency_unavailable");
  }
  const health = new Map(healthRows.map((row) => [row.fingerprint, row]));
  const bindings = new Map(bindingRows.map((row) => [row.fingerprint, row]));
  const now = Date.now();
  const candidates = credentials.filter((credential) => {
    const h = health.get(credential.fingerprint);
    const b = bindings.get(credential.fingerprint);
    return !h?.paused && h?.authStatus !== "invalid" && !coolingDown(h?.cooldownUntil, now)
      && b?.status !== "unavailable" && !coolingDown(b?.cooldownUntil, now);
  });
  if (!candidates.length) return unavailable(requestId, "No healthy credential is currently available for this model.", "model_unavailable");

  const ordered = rotate(candidates, await nextCursor(model.id));
  const failures: Failure[] = [];
  let attempts = 0;
  let busy = false;

  for (const credential of ordered) {
    if (attempts >= RETRIEVAL_MAX_ATTEMPTS) break;
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      failures.push({ status: 504 });
      break;
    }

    const lease = `${requestId}:${model.id}:${credential.slot}`;
    const scopes = ["global", `client:${clientId}`, `provider:nvidia:account:${credential.slot}`, `binding:${model.id}:${credential.slot}`];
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

      const quota = await reserveQuota({ profile: retrievalQuotaProfile(model), slot: credential.slot, estimate: input.estimate, attemptId: lease });
      if (!quota.allowed) {
        return {
          ok: false,
          response: jsonError(429, "Provider quota is temporarily exhausted.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)),
        };
      }
      reservation = quota.reservation;

      attempts += 1;
      const value = await input.call({ secret: credential.secret }, AbortSignal.timeout(Math.min(RETRIEVAL_ATTEMPT_MS, remainingMs)));
      const total = input.usageTotal(value);
      if (total !== undefined) usage = { total: Math.max(0, Math.round(total)) };
      outcome = "completed";

      const finished = new Date();
      await Promise.all([
        db.collection<any>("credential_health").updateOne({ provider: "nvidia", fingerprint: credential.fingerprint }, { $set: { authStatus: "healthy", lastSuccessAt: finished, lastSuccessModel: model.upstream, updatedAt: finished } }, { upsert: true }),
        db.collection<any>("retrieval_bindings").updateOne({ provider: "nvidia", model: model.upstream, fingerprint: credential.fingerprint }, { $set: { status: "healthy", lastSuccessAt: finished, latencyMs: Date.now() - startedAt, updatedAt: finished }, $unset: { cooldownUntil: "", reason: "" } }, { upsert: true }),
        db.collection<any>("requests").insertOne({ requestId, keyId: clientId, requestedModel: model.id, model: model.id, provider: "nvidia", protocol, status: "completed", usage, tokens: input.usageTokens?.(value) ?? null, latencyMs: Date.now() - startedAt, createdAt: new Date(startedAt), expiresAt: new Date(Date.now() + 7 * 86_400_000) }),
      ]).catch(() => undefined);
      return { ok: true, value, credential };
    } catch (error) {
      if (error instanceof RetrievalRequestError) {
        return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, null, 60) };
      }
      if (error instanceof RetrievalProviderError) {
        const retryAfter = parseRetryAfterSeconds(error.retryAfter);
        if (error.status === 413) return { ok: false, response: jsonError(413, "The document exceeds the provider's size limit.", "request_too_large", requestId, null, 60) };
        if (error.status === 400 || error.status === 422) {
          return { ok: false, response: jsonError(400, "The provider rejected the request parameters for this model.", "invalid_retrieval_request", requestId, null, 60) };
        }
        failures.push({ status: error.status, retryAfter });
        const nowDate = new Date();
        const update: Record<string, unknown> = { updatedAt: nowDate, lastErrorStatus: error.status, reason: error.providerCode ?? "upstream_retrieval_error" };
        if ([401, 402, 403, 404, 410].includes(error.status)) update.status = "unavailable";
        else if (error.status === 429 || error.status >= 500) update.cooldownUntil = new Date(Date.now() + (error.status === 429 ? Math.min(300_000, Math.max(10_000, (retryAfter ?? 30) * 1_000)) : 30_000));
        await db.collection<any>("retrieval_bindings").updateOne({ provider: "nvidia", model: model.upstream, fingerprint: credential.fingerprint }, { $set: update }, { upsert: true }).catch(() => undefined);
        if (error.status === 401) await db.collection<any>("credential_health").updateOne({ provider: "nvidia", fingerprint: credential.fingerprint }, { $set: { authStatus: "invalid", lastErrorStatus: 401, updatedAt: nowDate } }, { upsert: true }).catch(() => undefined);
        continue;
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        failures.push({ status: 504 });
        continue;
      }
      return unavailable(requestId, "Retrieval provider is temporarily unavailable.", "provider_unavailable");
    } finally {
      if (reservation) await settleQuota(reservation, { outcome, usage }).catch(() => false);
      if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    }
  }

  if (!failures.length && busy) return { ok: false, response: jsonError(429, "All provider accounts for this model are busy.", "rate_limit_exceeded", requestId, null, 2) };
  const status = failures.some((failure) => failure.status === 429) ? 429
    : failures.some((failure) => failure.status === 504) ? 504
    : failures.some((failure) => failure.status >= 500 || [401, 402, 403, 404, 410].includes(failure.status)) ? 503 : 502;
  const retryAfter = Math.max(1, ...failures.map((failure) => failure.retryAfter || 30));
  await db.collection<any>("requests").insertOne({ requestId, keyId: clientId, requestedModel: model.id, model: model.id, provider: "nvidia", protocol, status: "failed", upstreamStatus: status, durationMs: Date.now() - startedAt, createdAt: new Date(startedAt), expiresAt: new Date(Date.now() + 7 * 86_400_000) }).catch(() => undefined);
  const message = status === 429 ? "Provider is rate limited for this model."
    : status === 504 ? "Retrieval provider request timed out."
    : status === 503 ? "Retrieval provider is temporarily unavailable."
    : "Retrieval provider request failed.";
  const code = status === 429 ? "rate_limit_exceeded" : status === 504 ? "gateway_timeout" : status === 503 ? "provider_unavailable" : "upstream_error";
  return { ok: false, response: jsonError(status, message, code, requestId, null, retryAfter) };
}
