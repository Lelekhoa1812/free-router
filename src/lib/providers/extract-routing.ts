import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import type { ModelProfile } from "@/lib/models/catalog";
import { EXTRACT_MODEL_ID } from "@/lib/extract-requests";
import { ExtractProviderError, fetchJinaReader, type ReaderPage } from "@/lib/providers/jina-reader";
import { checkAdmission, releaseAdmission, type AdmissionLimits } from "@/lib/coordination";
import { reserveQuota, settleQuota, type QuotaReservation, type SettlementOutcome } from "@/lib/quota/ledger";

/** Total budget from the start of the route, below its 60 s maxDuration, so the lease, quota and request record always settle. */
export const EXTRACT_ATTEMPT_MS = 50_000;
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

/** Reader's keyless limit is 20 calls a minute per outgoing IP; a few slow pages may be in flight at once. */
const KEYLESS_LIMITS: AdmissionLimits = { providerPerMinute: 20, bindingPerMinute: 20, providerConcurrency: 4 };

/** The public response body for an extracted page. */
export function extractPayload(page: ReaderPage) {
  return {
    url: page.url,
    final_url: page.finalUrl,
    title: page.title,
    description: page.description,
    content: page.content,
    truncated: page.truncated,
    ...(page.publishedTime ? { published_time: page.publishedTime } : {}),
    ...(page.warning ? { warning: page.warning } : {}),
  };
}

/**
 * Runs one Reader call under a per-attempt admission lease and quota reservation, inside one
 * deadline that ends before the route's maxDuration so the lease, quota and record always settle.
 * Reader has no credential to rotate, so each request makes at most one attempt.
 */
export async function dispatchJinaExtract(input: { requestId: string; clientId: string; url: string; signal?: AbortSignal; deadlineAt?: number }): Promise<ExtractDispatch> {
  const { requestId, clientId, url } = input;
  const startedAt = Date.now();
  const deadlineAt = input.deadlineAt ?? startedAt + EXTRACT_ATTEMPT_MS;
  const lease = `${requestId}:${EXTRACT_MODEL_ID}:keyless`;
  const scopes = ["global", `client:${clientId}`, "provider:jina:account:keyless", `binding:${EXTRACT_MODEL_ID}:keyless`];
  let admitted = false;
  let reservation: QuotaReservation | undefined;
  let outcome: SettlementOutcome = "failed";
  let usage: { total?: number } | undefined;
  let record: { status: string; upstreamStatus?: number } | undefined;
  try {
    let admission: Awaited<ReturnType<typeof checkAdmission>>;
    try { admission = await checkAdmission(scopes, lease, KEYLESS_LIMITS); }
    catch { return { ok: false, response: jsonError(503, "Extract routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!admission.allowed) return { ok: false, response: jsonError(429, "Reader is busy for this gateway. Retry shortly.", "rate_limit_exceeded", requestId, null, admission.retryAfter || 3) };
    admitted = true;

    let quota: Awaited<ReturnType<typeof reserveQuota>>;
    try { quota = await reserveQuota({ profile: keylessProfile(), slot: 0, estimate: EXTRACT_ESTIMATE_TOKENS, attemptId: lease }); }
    catch { return { ok: false, response: jsonError(503, "Extract routing state is temporarily unavailable.", "dependency_unavailable", requestId, null, 30) }; }
    if (!quota.allowed) {
      return { ok: false, response: jsonError(429, "Provider quota is temporarily exhausted.", "rate_limit_exceeded", requestId, null, Math.ceil((quota.retryAfterMs ?? 60_000) / 1_000)) };
    }
    reservation = quota.reservation;

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 1_000) {
      record = { status: "failed", upstreamStatus: 504 };
      return { ok: false, response: jsonError(504, "Reader timed out fetching this URL.", "gateway_timeout", requestId, null, 30) };
    }
    const timeout = AbortSignal.timeout(remainingMs);
    const page = await fetchJinaReader(url, input.signal ? AbortSignal.any([timeout, input.signal]) : timeout);
    if (page.tokens !== undefined) usage = { total: page.tokens };
    outcome = "completed";
    record = { status: "completed" };
    return { ok: true, page };
  } catch (error) {
    if (error instanceof ExtractProviderError) {
      record = { status: "failed", upstreamStatus: error.status };
      const retryAfter = Math.min(300, Math.max(1, Number(error.retryAfter) || 60));
      const param = error.status === 422 ? "url" : null;
      return { ok: false, response: jsonError(error.status, error.message, error.code, requestId, param, retryAfter) };
    }
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      if (input.signal?.aborted) {
        record = { status: "cancelled" };
        return { ok: false, response: jsonError(499, "The client closed the request.", "client_closed_request", requestId) };
      }
      record = { status: "failed", upstreamStatus: 504 };
      return { ok: false, response: jsonError(504, "Reader timed out fetching this URL.", "gateway_timeout", requestId, null, 30) };
    }
    record = { status: "failed", upstreamStatus: 503 };
    return { ok: false, response: jsonError(503, "Reader is temporarily unavailable.", "provider_unavailable", requestId, null, 30) };
  } finally {
    if (reservation) await settleQuota(reservation, { outcome, usage }).catch(() => false);
    if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined);
    if (record) await recordExtract({ requestId, clientId, startedAt, ...record, tokens: usage?.total });
  }
}

async function recordExtract(input: { requestId: string; clientId: string; startedAt: number; status: string; upstreamStatus?: number; tokens?: number }) {
  const elapsed = Date.now() - input.startedAt;
  await getDb()
    .then((db) => db.collection<any>("requests").insertOne({
      requestId: input.requestId,
      keyId: input.clientId,
      requestedModel: EXTRACT_MODEL_ID,
      model: EXTRACT_MODEL_ID,
      provider: "jina",
      protocol: "extract",
      status: input.status,
      ...(input.upstreamStatus ? { upstreamStatus: input.upstreamStatus } : {}),
      usage: input.tokens !== undefined ? { total: input.tokens } : undefined,
      ...(input.status === "completed" ? { latencyMs: elapsed } : { durationMs: elapsed }),
      createdAt: new Date(input.startedAt),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    }))
    .catch(() => undefined);
}
