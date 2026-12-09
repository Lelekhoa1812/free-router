import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import { EXTRACT_MODEL_ID } from "@/lib/extract-requests";
import { ExtractProviderError, fetchJinaReader, type ReaderPage } from "@/lib/providers/jina-reader";
import { checkAdmission, releaseAdmission } from "@/lib/redis";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

export const EXTRACT_ATTEMPT_MS = 60_000;
const EXTRACT_ESTIMATE_TOKENS = 2_000;

export type ExtractDispatch = { ok: true; page: ReaderPage } | { ok: false; response: Response };

/** Quota is keyed by model: Reader has no account slot, so the keyless route uses slot 0. */
function keylessProfile(): ModelProfile {
  return {
    id: EXTRACT_MODEL_ID,
    provider: "jina",
    upstream: "reader",
    label: "Jina Reader (keyless)",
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

/**
 * Runs one Reader call under a per-attempt admission lease and quota reservation.
 * Reader has no credential to rotate, so each request makes at most one attempt.
 */
export async function dispatchJinaExtract(input: { requestId: string; clientId: string; url: string }): Promise<ExtractDispatch> {
  const { requestId, clientId, url } = input;
  const startedAt = Date.now();
  const lease = `${requestId}:${EXTRACT_MODEL_ID}:keyless`;
  const scopes = ["global", `client:${clientId}`, "provider:jina:account:keyless", `binding:${EXTRACT_MODEL_ID}:keyless`];
  let admitted = false;
  let reservation: QuotaReservation | undefined;
  let outcome: SettlementOutcome = "failed";
  let usage: { total?: number } | undefined;
  let status = "failed";
  try {
    const admission = await checkAdmission(scopes, lease);
    if (!admission.allowed) return { ok: false, response: jsonError(429, "Reader is busy for this gateway. Retry shortly.", "rate_limit_exceeded", requestId, null, 3) };
    admitted = true;

    const quota = await reserveQuota({ profile: keylessProfile(), slot: 0, estimate: EXTRACT_ESTIMATE_TOKENS, attemptId: lease });
    if (!quota.allowed) {
      return { ok: false, response: jsonError(429, "Provider quota is temporarily exhausted.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)) };
    }
    reservation = quota.reservation;

    const page = await fetchJinaReader(url, AbortSignal.timeout(EXTRACT_ATTEMPT_MS));
    if (page.tokens !== undefined) usage = { total: page.tokens };
    outcome = "completed";
    status = "completed";
    return { ok: true, page };
  } catch (error) {
    if (error instanceof ExtractProviderError) {
      const retryAfter = Math.min(300, Math.max(1, Number(error.retryAfter) || 60));
      return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, error.status === 422 ? "url" : null, retryAfter) };
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return { ok: false, response: jsonError(504, "Reader timed out fetching this URL.", "gateway_timeout", requestId, null, 30) };
    }
    return { ok: false, response: jsonError(503, "Reader is temporarily unavailable.", "provider_unavailable", requestId, null, 30) };
  } finally {
    if (reservation) await settleQuota(reservation, { outcome, usage }).catch(() => false);
    if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    await recordExtract({ requestId, clientId, status, durationMs: Date.now() - startedAt, tokens: usage?.total });
  }
}

async function recordExtract(input: { requestId: string; clientId: string; status: string; durationMs: number; tokens?: number }) {
  const now = new Date();
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: EXTRACT_MODEL_ID,
      model: EXTRACT_MODEL_ID,
      provider: "jina",
      protocol: "extract",
      status: input.status,
      usage: input.tokens !== undefined ? { total: input.tokens } : undefined,
      durationMs: input.durationMs,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
