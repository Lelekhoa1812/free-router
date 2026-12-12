import type { ModelProfile, Provider } from "@/lib/models/catalog";
import type { UpstreamVerdict } from "@/lib/failures";
import { adjustCounters, bumpCounters, markOnce, readCounters, unbumpCounters } from "@/lib/coordination";
import { loadQuotaConfig, type QuotaConfig, type QuotaGroup, type QuotaLimit, type QuotaMode, type QuotaScope } from "./config";
import { quotaPeriod, type QuotaPeriod } from "./period";

export interface QuotaTarget {
  provider: Provider;
  group: string;
  model: string;
  scope: QuotaScope;
  limits: QuotaLimit;
  timeZone: string;
}

export interface QuotaReservation {
  id: string;
  target: QuotaTarget;
  estimate: number;
  mode: QuotaMode;
  keys: string[];
  resetAt: Date;
  minuteResetSeconds: number;
  dayResetSeconds: number;
  dayTtl: number;
}

export interface ReserveResult {
  allowed: boolean;
  reason?: string;
  retryAfterMs?: number;
  reservation?: QuotaReservation;
  unavailable?: boolean;
}

export type SettlementOutcome = "completed" | "failed" | "cancelled" | "pre_dispatch";

export interface QuotaSnapshot {
  available: boolean;
  used: {
    requestsDay: number;
    requestsMinute: number;
    tokensDay: number;
    tokensMinute: number;
  };
  remaining: {
    requestsDay: number | null;
    requestsMinute: number | null;
    tokensDay: number | null;
    tokensMinute: number | null;
  };
  resetAt: string | null;
}

function safe(value: string): string {
  return value.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 160);
}

function integer(value: number): number {
  return Math.max(0, Math.round(value));
}

function limitValue(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : -1;
}

function targetKey(target: QuotaTarget): string {
  return target.scope === "model"
    ? `${safe(target.provider)}:${safe(target.group)}:${safe(target.model)}`
    : `${safe(target.provider)}:${safe(target.group)}:all`;
}

export function quotaKeys(target: QuotaTarget, period: QuotaPeriod): string[] {
  const base = targetKey(target);
  return [
    `fr:v1:quota:req:d:${base}:${period.day}`,
    `fr:v1:quota:req:m:${base}:${period.minute}`,
    `fr:v1:quota:tok:d:${base}:${period.day}`,
    `fr:v1:quota:tok:m:${base}:${period.minute}`,
  ];
}

/** Build a target for a concrete configured group. */
export function quotaTarget(config: QuotaConfig, provider: Provider, group: QuotaGroup, model: string): QuotaTarget {
  const providerConfig = config.providers[provider];
  // A group-scoped counter is shared by every model, so a per-model ceiling
  // would make the same counter mean different things per request. Only a
  // model-scoped target can carry a model override.
  const modelLimit = providerConfig.scope === "model" && model !== "*" ? providerConfig.models?.[model] : undefined;
  return {
    provider,
    group: group.id,
    model,
    scope: providerConfig.scope,
    limits: { ...providerConfig.limits, ...(modelLimit ?? {}) },
    timeZone: providerConfig.timeZone,
  };
}

export function quotaTargetFor(config: QuotaConfig, profile: ModelProfile, slot: number): QuotaTarget {
  const group = config.groups.find((candidate) => candidate.provider === profile.provider && candidate.slots.includes(slot)) ?? {
    id: "default",
    provider: profile.provider,
    slots: [],
  };
  return quotaTarget(config, profile.provider, group, profile.id);
}

function makeReservation(
  target: QuotaTarget,
  estimate: number,
  mode: QuotaMode,
  attemptId: string,
  period: QuotaPeriod,
): QuotaReservation {
  return {
    id: attemptId,
    target,
    estimate,
    mode,
    keys: quotaKeys(target, period),
    resetAt: period.resetAt,
    minuteResetSeconds: period.minuteResetSeconds,
    dayResetSeconds: period.dayResetSeconds,
    dayTtl: Math.max(3_600, period.dayResetSeconds + 3_600),
  };
}

/**
 * Atomically check and consume the request/token windows.
 *
 * The reservation is the estimate. Settlement later adjusts the token counters
 * to the provider-reported or content-derived total. A process that dies before
 * settlement leaves the conservative estimate charged, never an undercount.
 */
export async function reserveQuota(input: {
  profile: ModelProfile;
  slot: number;
  estimate: number;
  attemptId: string;
  now?: Date;
}): Promise<ReserveResult> {
  const loaded = loadQuotaConfig();
  const mode = loaded.config.mode;
  if (mode === "off") return { allowed: true };
  if (!loaded.valid && mode === "enforce") throw new Error("quota_config_invalid");

  const target = quotaTargetFor(loaded.config, input.profile, input.slot);
  const period = quotaPeriod(target.timeZone, input.now ?? new Date());
  const estimate = integer(input.estimate);
  const keys = quotaKeys(target, period);
  try {
    const enforce = mode === "enforce";
    const dayMs = Math.max(3_600, period.dayResetSeconds + 3_600) * 1000;
    const nowMs = (input.now ?? new Date()).getTime();
    const items = [
      { key: keys[0], by: 1, ttlMs: dayMs },
      { key: keys[1], by: 1, ttlMs: 120_000 },
      ...(estimate > 0 ? [{ key: keys[2], by: estimate, ttlMs: dayMs }, { key: keys[3], by: estimate, ttlMs: 120_000 }] : []),
    ];
    const bumped = await bumpCounters(items, nowMs);
    const [dayReq, minReq] = bumped;
    const [dayTok, minTok] = estimate > 0 ? bumped.slice(2) : await readCounters([keys[2], keys[3]], nowMs);
    const over = (limit: number | undefined, value: number) => limitValue(limit) > 0 && value > limitValue(limit);
    const reason = over(target.limits.rpm, minReq) ? "request_minute"
      : over(target.limits.rpd, dayReq) ? "request_day"
      : over(target.limits.tpm, minTok) ? "token_minute"
      : over(target.limits.tpd, dayTok) ? "token_day"
      : undefined;
    const retryAfter = !reason ? 0 : reason.endsWith("_day") ? period.dayResetSeconds : period.minuteResetSeconds;
    const allowed = !(reason && enforce);
    if (!allowed) await unbumpCounters(items);
    return {
      allowed,
      ...(reason ? { reason } : {}),
      ...(retryAfter > 0 ? { retryAfterMs: retryAfter * 1_000 } : {}),
      ...(allowed ? { reservation: makeReservation(target, estimate, mode, input.attemptId, period) } : {}),
    };
  } catch (error) {
    if (mode === "enforce") throw error;
    // Observation must never take the gateway down when the coordination store is unreachable.
    return { allowed: true, unavailable: true };
  }
}

/**
 * Adjust the token reservation to the actual usage (or release it on a failed
 * attempt). The settlement marker makes stream completion, cancellation and
 * error cleanup idempotent.
 */
export async function settleQuota(
  reservation: QuotaReservation | undefined,
  settlement: { outcome: SettlementOutcome; usage?: { total?: number } | null },
): Promise<boolean> {
  if (!reservation || reservation.mode === "off") return false;
  const actual = settlement.usage?.total;
  const delta =
    actual !== undefined
      ? integer(actual) - reservation.estimate
      : settlement.outcome === "completed"
        ? 0
        : -reservation.estimate;
  // Nothing to adjust: the reservation already matches, so skip the round trip
  // (and its commands) entirely. Idempotency only matters for a nonzero delta.
  if (delta === 0) return true;
  try {
    if (!await markOnce(`fr:v1:quota:settled:${safe(reservation.id)}`, 3_600_000)) return false;
    await adjustCounters([reservation.keys[2], reservation.keys[3]], delta, reservation.dayTtl * 1000);
    return true;
  } catch {
    return false;
  }
}

export async function getQuotaSnapshot(target: QuotaTarget, now: Date = new Date()): Promise<QuotaSnapshot> {
  const period = quotaPeriod(target.timeZone, now);
  const keys = quotaKeys(target, period);
  try {
    const values = await readCounters(keys, now.getTime());
    const used = {
      requestsDay: Number(values[0] ?? 0),
      requestsMinute: Number(values[1] ?? 0),
      tokensDay: Number(values[2] ?? 0),
      tokensMinute: Number(values[3] ?? 0),
    };
    const remaining = {
      requestsDay: target.limits.rpd ? Math.max(0, target.limits.rpd - used.requestsDay) : null,
      requestsMinute: target.limits.rpm ? Math.max(0, target.limits.rpm - used.requestsMinute) : null,
      tokensDay: target.limits.tpd ? Math.max(0, target.limits.tpd - used.tokensDay) : null,
      tokensMinute: target.limits.tpm ? Math.max(0, target.limits.tpm - used.tokensMinute) : null,
    };
    return { available: true, used, remaining, resetAt: period.resetAt.toISOString() };
  } catch {
    return {
      available: false,
      used: { requestsDay: 0, requestsMinute: 0, tokensDay: 0, tokensMinute: 0 },
      remaining: { requestsDay: null, requestsMinute: null, tokensDay: null, tokensMinute: null },
      resetAt: null,
    };
  }
}

export function quotaVerdict(reason: string | undefined, retryAfterMs: number | undefined): UpstreamVerdict {
  return {
    status: 429,
    action: "continue",
    reason: `429:quota_${reason ?? "exhausted"}`,
    ...(retryAfterMs ? { retryAfterMs } : {}),
    quotaExhausted: true,
  };
}

export function quotaFailure(failures: UpstreamVerdict[]): UpstreamVerdict | undefined {
  return [...failures].reverse().find((failure) => failure.quotaExhausted);
}
