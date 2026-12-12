import { getDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import { getProviderCredentials, type ProviderCredential } from "@/lib/providers/credentials";
import { AudioProviderError } from "@/lib/providers/errors";
import { checkAdmission, getKv, releaseAdmission } from "@/lib/coordination";

export const PROVIDER_MAX_ATTEMPTS = 9;
export const PROVIDER_ATTEMPT_MS = 280_000;
export const PROVIDER_TOTAL_MS = 290_000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type HealthRow = { paused?: boolean; authStatus?: string; cooldownUntil?: Date | string | null };
type BindingRow = { status?: string; cooldownUntil?: Date | string | null };

function coolingDown(value: Date | string | null | undefined, now: number) {
  return Boolean(value && new Date(value).getTime() > now);
}

/** Keeps only credentials that are unpaused, not known-invalid, and outside a cooldown for this model. */
export function selectAudioCandidates<T extends { fingerprint: string }>(credentials: T[], health: Map<string, HealthRow>, bindings: Map<string, BindingRow>, now = Date.now()) {
  return credentials.filter((credential) => {
    const h = health.get(credential.fingerprint);
    const b = bindings.get(credential.fingerprint);
    return !h?.paused && h?.authStatus !== "invalid" && !coolingDown(h?.cooldownUntil, now)
      && b?.status !== "unavailable" && !coolingDown(b?.cooldownUntil, now);
  });
}

/** Starts each request one credential further along, so load spreads across every healthy slot. */
export function rotateFrom<T>(items: T[], cursor: number): T[] {
  if (items.length < 2) return items;
  const offset = ((cursor % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

export async function nextRotationCursor(modelId: string) {
  try {
    return Number(await getKv().incr(`fr:v1:audio:cursor:${modelId}`));
  } catch {
    return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
  }
}

export function parseRetryAfterSeconds(value?: string) {
  if (!value) return undefined;
  const numeric = Number(value);
  const seconds = Number.isFinite(numeric) && numeric > 0 ? numeric : (Date.parse(value) - Date.now()) / 1_000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(300, Math.ceil(seconds)) : undefined;
}

export interface AudioFailureDecision {
  /** Whether another credential may be tried for the same request. */
  retry: boolean;
  invalidKey: boolean;
  bindingUnavailable: boolean;
  cooldownMs: number;
}

/**
 * 401 invalidates the key until it is retested. 402 and 403 bench the key for
 * this model for an hour, since credit can be topped up. 429 honours Retry-After
 * within bounds. Other 4xx responses describe the request, so retrying is pointless.
 */
export function classifyAudioFailure(status: number, retryAfter?: string): AudioFailureDecision {
  if (status === 401) return { retry: true, invalidKey: true, bindingUnavailable: true, cooldownMs: 0 };
  if (status === 402 || status === 403) return { retry: true, invalidKey: false, bindingUnavailable: false, cooldownMs: HOUR };
  if (status === 404) return { retry: true, invalidKey: false, bindingUnavailable: false, cooldownMs: 10 * MINUTE };
  if (status === 429) {
    const seconds = parseRetryAfterSeconds(retryAfter) ?? 30;
    return { retry: true, invalidKey: false, bindingUnavailable: false, cooldownMs: Math.min(5 * MINUTE, Math.max(10_000, seconds * 1_000)) };
  }
  if (status === 408 || status >= 500) return { retry: true, invalidKey: false, bindingUnavailable: false, cooldownMs: 30_000 };
  return { retry: false, invalidKey: false, bindingUnavailable: false, cooldownMs: 0 };
}

export interface ProviderModelRef {
  id: string;
  provider: "fish" | "chandra" | "elevenlabs" | "openrouter" | "cloudflare";
  upstream: string;
}

export type ProviderRequestProtocol = "audio.speech" | "audio.transcriptions" | "documents.ocr" | "decisions.openrouter" | "images.generations";

export interface ProviderDispatchSuccess<T> {
  ok: true;
  value: T;
  credential: ProviderCredential;
  /** Releases the admission lease. Streamed responses call this only when the body finishes or is cancelled. */
  release: () => Promise<void>;
}

export type ProviderDispatch<T> = ProviderDispatchSuccess<T> | { ok: false; response: Response };

interface DispatchInput<T> {
  requestId: string;
  clientId: string;
  protocol: ProviderRequestProtocol;
  model: ProviderModelRef;
  call: (credential: ProviderCredential, signal: AbortSignal) => Promise<T>;
}

function unavailable(requestId: string, message: string, code: string) {
  return { ok: false as const, response: jsonError(503, message, code, requestId, null, 60) };
}

async function recordSuccess(db: any, model: ProviderModelRef, credential: ProviderCredential, startedAt: number, requestId: string, clientId: string, protocol: ProviderRequestProtocol) {
  const finished = new Date();
  await Promise.all([
    db.collection("credential_health").updateOne({ provider: model.provider, fingerprint: credential.fingerprint }, { $set: { authStatus: "healthy", lastSuccessAt: finished, lastSuccessModel: model.upstream, lastErrorStatus: null, updatedAt: finished } }, { upsert: true }),
    db.collection("audio_bindings").updateOne({ provider: model.provider, model: model.upstream, fingerprint: credential.fingerprint }, { $set: { status: "healthy", lastSuccessAt: finished, latencyMs: Date.now() - startedAt, updatedAt: finished }, $unset: { cooldownUntil: "", reason: "" } }, { upsert: true }),
    db.collection("requests").insertOne({ requestId, keyId: clientId, requestedModel: model.id, model: model.id, provider: model.provider, protocol, status: "completed", latencyMs: Date.now() - startedAt, createdAt: new Date(startedAt), expiresAt: new Date(Date.now() + 7 * 86_400_000) }),
  ]).catch(() => undefined);
}

async function recordFailure(db: any, model: ProviderModelRef, fingerprint: string, decision: AudioFailureDecision, status: number, reason: string) {
  const now = new Date();
  const update: Record<string, unknown> = { lastErrorStatus: status, reason, updatedAt: now };
  const unset: Record<string, ""> = {};
  if (decision.bindingUnavailable) update.status = "unavailable";
  if (decision.cooldownMs > 0) update.cooldownUntil = new Date(Date.now() + decision.cooldownMs);
  else unset.cooldownUntil = "";
  await db.collection("audio_bindings").updateOne({ provider: model.provider, model: model.upstream, fingerprint }, { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { upsert: true }).catch(() => undefined);
  if (decision.invalidKey) await db.collection("credential_health").updateOne({ provider: model.provider, fingerprint }, { $set: { authStatus: "invalid", lastErrorStatus: status, updatedAt: now } }, { upsert: true }).catch(() => undefined);
}

/**
 * Tries healthy Fish credentials in rotated order for one audio request. Each
 * attempt holds that credential's admission lease; failover happens only before a
 * response is returned, so a stream never restarts after audio has been sent.
 */
export async function dispatchProviderRequest<T>(input: DispatchInput<T>): Promise<ProviderDispatch<T>> {
  const { requestId, clientId, protocol, model } = input;
  const startedAt = Date.now();
  const deadlineAt = startedAt + PROVIDER_TOTAL_MS;

  let credentials: ProviderCredential[];
  try { credentials = await getProviderCredentials(model.provider); }
  catch { return unavailable(requestId, "Provider credentials are temporarily unavailable.", "provider_unavailable"); }
  if (!credentials.length) return unavailable(requestId, "No provider credential is currently configured for this model.", "model_unavailable");

  let db: any, healthRows: any[], bindingRows: any[];
  try {
    db = await getDb();
    [healthRows, bindingRows] = await Promise.all([
      db.collection("credential_health").find({ provider: model.provider, fingerprint: { $in: credentials.map((c) => c.fingerprint) } }).toArray(),
      db.collection("audio_bindings").find({ provider: model.provider, model: model.upstream, fingerprint: { $in: credentials.map((c) => c.fingerprint) } }).toArray(),
    ]);
  } catch { return unavailable(requestId, "Audio routing state is temporarily unavailable.", "dependency_unavailable"); }

  const candidates = selectAudioCandidates(credentials, new Map(healthRows.map((row) => [row.fingerprint, row])), new Map(bindingRows.map((row) => [row.fingerprint, row])));
  if (!candidates.length) return unavailable(requestId, "No healthy credential is currently available for this model.", "model_unavailable");

  const ordered = rotateFrom(candidates, await nextRotationCursor(model.id));
  const failures: Array<{ status: number; retryAfter?: number }> = [];
  let busy = false;

  for (const credential of ordered) {
    if (failures.length >= PROVIDER_MAX_ATTEMPTS) break;
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) { failures.push({ status: 504 }); break; }

    const lease = `${requestId}:${model.id}:${credential.slot}`;
    const scopes = ["global", `client:${clientId}`, `provider:${model.provider}:account:${credential.slot}`, `binding:${model.id}:${credential.slot}`];
    let admission: Awaited<ReturnType<typeof checkAdmission>>;
    try { admission = await checkAdmission(scopes, lease); }
    catch { return unavailable(requestId, "Audio routing state is temporarily unavailable.", "dependency_unavailable"); }
    if (!admission.allowed) { busy = true; continue; }

    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await releaseAdmission(scopes, lease).catch(() => undefined);
    };

    try {
      const value = await input.call(credential, AbortSignal.timeout(Math.min(PROVIDER_ATTEMPT_MS, remainingMs)));
      await recordSuccess(db, model, credential, startedAt, requestId, clientId, protocol);
      return { ok: true, value, credential, release };
    } catch (error) {
      await release();
      if (error instanceof AudioProviderError) {
        const decision = classifyAudioFailure(error.status, error.retryAfter);
        if (!decision.retry) {
          const clientStatus = error.status === 413 ? 413 : 400;
          const message = error.providerMessage ? `The provider rejected the request: ${error.providerMessage}` : "The provider rejected the request parameters for this model.";
          return { ok: false, response: jsonError(clientStatus, message, clientStatus === 413 ? "request_too_large" : "invalid_audio_request", requestId, null, 60) };
        }
        await recordFailure(db, model, credential.fingerprint, decision, error.status, error.code);
        failures.push({ status: error.status, retryAfter: parseRetryAfterSeconds(error.retryAfter) });
        continue;
      }
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        await recordFailure(db, model, credential.fingerprint, classifyAudioFailure(504), 504, "upstream_timeout");
        failures.push({ status: 504 });
        continue;
      }
      await recordFailure(db, model, credential.fingerprint, classifyAudioFailure(502), 502, "upstream_unreachable");
      failures.push({ status: 502 });
    }
  }

  if (!failures.length && busy) return { ok: false, response: jsonError(429, "All provider accounts for this model are busy.", "rate_limit_exceeded", requestId, null, 2) };
  const status = failures.some((f) => f.status === 429) ? 429 : failures.some((f) => f.status === 504) ? 504 : failures.some((f) => f.status >= 500 || [401, 402, 403, 404].includes(f.status)) ? 503 : 502;
  const retryAfter = Math.max(1, ...failures.map((f) => f.retryAfter || 30));
  await db.collection("requests").insertOne({ requestId, keyId: clientId, requestedModel: model.id, model: model.id, provider: model.provider, protocol, status: "failed", upstreamStatus: status, durationMs: Date.now() - startedAt, createdAt: new Date(startedAt), expiresAt: new Date(Date.now() + 7 * 86_400_000) }).catch(() => undefined);
  const message = status === 429 ? "Provider is rate limited for this model." : status === 504 ? "Audio provider request timed out." : status === 503 ? "Audio provider is temporarily unavailable." : "Audio provider request failed.";
  const code = status === 429 ? "rate_limit_exceeded" : status === 504 ? "gateway_timeout" : status === 503 ? "provider_unavailable" : "upstream_error";
  return { ok: false, response: jsonError(status, message, code, requestId, null, retryAfter) };
}

/** Passes upstream bytes through as they arrive, and releases the lease only when the stream ends. */
export function streamWithRelease(body: ReadableStream<Uint8Array>, release: () => Promise<void>) {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { controller.close(); await release(); return; }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        await release();
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      await release();
    },
  }, { highWaterMark: 0 });
}
