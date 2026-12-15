/**
 * Shared coordination state: minute rate windows, concurrency leases, daily
 * budgets, sign-in windows, pacing, locks and small expiring values.
 *
 * It lives in one MongoDB collection, `coordination`, rather than Upstash
 * Redis. The free Upstash plan allows 500,000 commands a month, and one busy
 * client spent that in under a day (12 December 2026). MongoDB Atlas has no
 * per-command allowance; its free cluster limits throughput (about 100
 * operations a second) and storage, and every document here expires.
 *
 * Each document is `{ _id, n?, v?, leases?, expiresAt? }`. A TTL index removes
 * expired documents, but only about once a minute, so every read and update
 * treats a document whose `expiresAt` has passed as absent.
 */
import type { Collection } from "mongodb";
import { getDb } from "@/lib/db";

interface Lease { id: string; exp: number }
interface CoordinationDoc { _id: string; n?: number; v?: string; leases?: Lease[]; expiresAt?: Date | null }

export const COORDINATION_COLLECTION = "coordination";

async function coordination(): Promise<Collection<CoordinationDoc>> {
  return (await getDb()).collection<CoordinationDoc>(COORDINATION_COLLECTION);
}

function isDuplicateKey(error: unknown) {
  return typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;
}

/** Two upserts racing on a new `_id` can fail with a duplicate key; the retry then finds the document. */
async function upsertRetry<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) { if (!isDuplicateKey(error)) throw error; return work(); }
}

const alive = (now: Date) => ({ $gt: ["$expiresAt", now] });

/**
 * Adds `by` to a counter whose window starts at its first increment and lasts
 * `ttlMs`; an expired counter restarts at `by`. Returns the new value.
 */
async function bump(key: string, by: number, ttlMs: number, now = Date.now()): Promise<number> {
  const at = new Date(now);
  const c = await coordination();
  const doc = await upsertRetry(() => c.findOneAndUpdate(
    { _id: key },
    [{ $set: {
      n: { $cond: [alive(at), { $add: [{ $ifNull: ["$n", 0] }, by] }, by] },
      expiresAt: { $cond: [alive(at), "$expiresAt", new Date(now + ttlMs)] },
    } }],
    { upsert: true, returnDocument: "after" },
  ));
  return Number(doc?.n ?? by);
}

/** Takes back an increment after a refusal. */
async function unbump(keys: Array<{ key: string; by: number }>) {
  if (!keys.length) return;
  const c = await coordination();
  await c.bulkWrite(keys.map(({ key, by }) => ({ updateOne: { filter: { _id: key }, update: { $inc: { n: -by } } } })), { ordered: false });
}

/**
 * Batch bump multiple counters in a single bulkWrite operation.
 * Returns an array of new values for each key.
 */
async function bumpBatch(items: Array<{ key: string; by: number; ttlMs: number }>, now = Date.now()): Promise<number[]> {
  if (!items.length) return [];
  const at = new Date(now);
  const c = await coordination();
  
  const operations = items.map(({ key, by, ttlMs }) => ({
    updateOne: {
      filter: { _id: key },
      update: [
        { $set: {
          n: { $cond: [alive(at), { $add: [{ $ifNull: ["$n", 0] }, by] }, by] },
          expiresAt: { $cond: [alive(at), "$expiresAt", new Date(now + ttlMs)] },
        } },
      ],
      upsert: true,
    }
  }));
  
  try {
    await c.bulkWrite(operations, { ordered: false });
    // Fetch the updated values
    const keys = items.map(item => item.key);
    const docs = await c.find({ _id: { $in: keys } }).toArray();
    const docMap = new Map(docs.map(d => [d._id, Number(d.n ?? 0)]));
    return keys.map(key => docMap.get(key) ?? 0);
  } catch (error) {
    // Fallback to individual bumps
    return Promise.all(items.map(item => bump(item.key, item.by, item.ttlMs, now)));
  }
}

/**
 * Sets `v` to `value` unless a live document already holds the key. Returns the
 * holder afterwards and when its hold ends.
 */
async function claim(key: string, value: string, ttlMs: number, now = Date.now()) {
  const at = new Date(now);
  const c = await coordination();
  const doc = await upsertRetry(() => c.findOneAndUpdate(
    { _id: key },
    [{ $set: {
      v: { $cond: [alive(at), "$v", { $literal: value }] },
      expiresAt: { $cond: [alive(at), "$expiresAt", new Date(now + ttlMs)] },
    } }],
    { upsert: true, returnDocument: "after" },
  ));
  return { holder: doc?.v ?? null, until: doc?.expiresAt?.getTime() ?? now };
}

function coordinationKeys(scopes: string[]) {
  return [...(scopes.includes("global") ? ["fr:v1:leases:global"] : []), ...scopes.filter(s => s.startsWith("client:")).map(s => `fr:v1:leases:${s}`), ...scopes.filter(s => s.startsWith("provider:")).map(s => `fr:v1:leases:${s}`)];
}

/**
 * Per-call overrides for providers whose real limits differ from the defaults
 * (5 calls a minute and one call in flight per provider account and binding).
 */
export interface AdmissionLimits { providerPerMinute?: number; bindingPerMinute?: number; providerConcurrency?: number }
export function admissionLimits(scopes: string[], limits: AdmissionLimits = {}) {
  const rate = scopes.map(s => s === "global" ? 60 : s.startsWith("client:") ? 30 : s.startsWith("provider:") ? (limits.providerPerMinute ?? 5) : s.startsWith("binding:") ? (limits.bindingPerMinute ?? 5) : 5);
  const concurrency = coordinationKeys(scopes).map(k => k === "fr:v1:leases:global" ? 8 : k.startsWith("fr:v1:leases:client:") ? 3 : (limits.providerConcurrency ?? 1));
  return { rate, concurrency };
}
export function rateWindowKeys(scopes: string[], now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  return scopes.map(s => `fr:v1:rate:${s}:${minute}`);
}

/** A lease is held for at most 330 s; its set lives 30 s longer. */
const LEASE_MS = 330_000;

/** Adds `lease` to the set at `key` if fewer than `limit` unexpired leases hold it. Expired leases are dropped in the same update. */
async function acquireLease(key: string, lease: string, limit: number, now: number) {
  const c = await coordination();
  const live = { $filter: { input: { $ifNull: ["$leases", []] }, cond: { $gt: ["$$this.exp", now] } } };
  const doc = await upsertRetry(() => c.findOneAndUpdate(
    { _id: key },
    [
      { $set: { leases: live } },
      { $set: {
        leases: { $cond: [{ $lt: [{ $size: "$leases" }, limit] }, { $concatArrays: ["$leases", [{ $literal: { id: lease, exp: now + LEASE_MS } }]] }, "$leases"] },
        expiresAt: new Date(now + LEASE_MS + 30_000),
      } },
    ],
    { upsert: true, returnDocument: "after" },
  ));
  return Boolean(doc?.leases?.some(l => l.id === lease));
}

/**
 * Batch acquire multiple leases in a single bulkWrite operation.
 * Returns an array of booleans indicating which leases were acquired.
 * If any lease fails, previously acquired leases are released.
 */
async function acquireLeasesBatch(leaseKeys: string[], lease: string, limits: number[], now: number): Promise<boolean[]> {
  const c = await coordination();
  const live = { $filter: { input: { $ifNull: ["$leases", []] }, cond: { $gt: ["$$this.exp", now] } } };
  
  // Build bulk operations - each lease acquisition is an updateOne with pipeline
  const operations = leaseKeys.map((key, index) => ({
    updateOne: {
      filter: { _id: key },
      update: [
        { $set: { leases: live } },
        { $set: {
          leases: { 
            $cond: [{ $lt: [{ $size: "$leases" }, limits[index]] }, 
              { $concatArrays: ["$leases", [{ $literal: { id: lease, exp: now + LEASE_MS } }]] }, 
              "$leases"] 
          },
          expiresAt: new Date(now + LEASE_MS + 30_000),
        } },
      ],
      upsert: true,
    }
  }));
  
  try {
    const result = await c.bulkWrite(operations, { ordered: false });
    // We need to check which leases were actually acquired
    // Since bulkWrite doesn't return individual document results for updateOne with pipeline,
    // we need to fetch the documents to verify
    const docs = await c.find({ _id: { $in: leaseKeys } }).toArray();
    const docMap = new Map(docs.map(d => [d._id, d]));
    
    return leaseKeys.map(key => {
      const doc = docMap.get(key);
      return Boolean(doc?.leases?.some(l => l.id === lease));
    });
  } catch (error) {
    // If bulkWrite fails, try individual upserts as fallback
    const results: boolean[] = [];
    for (let i = 0; i < leaseKeys.length; i++) {
      results.push(await acquireLease(leaseKeys[i], lease, limits[i], now));
    }
    return results;
  }
}

/**
 * Admits a call when every concurrency scope has room and every minute window
 * is under its limit. Leases are taken first, so a call refused for
 * concurrency spends no rate allowance; a refusal undoes what it took.
 */
export async function checkAdmission(scopes: string[], leaseId: string, limits: AdmissionLimits = {}, now = Date.now()) {
  const leaseKeys = coordinationKeys(scopes);
  const { rate, concurrency } = admissionLimits(scopes, limits);
  
  // Batch acquire all leases in a single bulkWrite operation
  const acquired = await acquireLeasesBatch(leaseKeys, leaseId, concurrency, now);
  const held = leaseKeys.filter((_, index) => acquired[index]);
  
  if (held.length !== leaseKeys.length) {
    // Some leases failed, release any that were acquired
    await dropLeases(held, leaseId);
    return { allowed: false, retryAfter: 2 };
  }
  
  const rateKeys = rateWindowKeys(scopes, now);
  const rateItems = rateKeys.map((key, index) => ({ key, by: 1, ttlMs: 120_000 }));
  const counts = await bumpBatch(rateItems, now);
  if (counts.some((count, index) => count > rate[index])) {
    await unbump(rateKeys.map(key => ({ key, by: 1 })));
    await dropLeases(held, leaseId);
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((60_000 - (now % 60_000)) / 1000)) };
  }
  return { allowed: true, retryAfter: 1 };
}

async function dropLeases(keys: string[], leaseId: string) {
  if (!keys.length) return;
  await (await coordination()).updateMany({ _id: { $in: keys } }, { $pull: { leases: { id: leaseId } } });
}

/** Frees a request's concurrency leases in one bulk update. */
export async function releaseAdmission(scopes: string[], leaseId: string) {
  const keys = coordinationKeys(scopes);
  if (!keys.length) return;
  await (await coordination()).updateMany({ _id: { $in: keys } }, { $pull: { leases: { id: leaseId } } });
}

/** Claims a per-key spacing window. Returns 0 when the caller may go now, or the milliseconds to wait. */
export async function claimPace(key: string, intervalMs: number, now = Date.now()) {
  const token = `${now}:${Math.random().toString(36).slice(2)}`;
  const { holder, until } = await claim(key, token, intervalMs, now);
  return holder === token ? 0 : Math.max(1, until - now);
}

export async function useDailyBudget(id: string, limit: number) { return useDailyBudgets([{ id, limit }]); }
export async function useDailyBudgets(scopes: Array<{ id: string; limit: number }>, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const keys = scopes.map(s => `fr:v1:jev:daily:${day}:${s.id}`);
  const counts = await Promise.all(keys.map(key => bump(key, 1, 172_800_000, now)));
  if (counts.some((count, index) => count > scopes[index].limit)) {
    await unbump(keys.map(key => ({ key, by: 1 })));
    return false;
  }
  return true;
}

/** Claims one attempt in each window and refuses, undoing both, when either is over its limit. */
export async function takeWindows(windows: Array<{ key: string; limit: number; ttlMs: number }>, now = Date.now()) {
  const counts = await Promise.all(windows.map(w => bump(w.key, 1, w.ttlMs, now)));
  if (counts.some((count, index) => count > windows[index].limit)) {
    await unbump(windows.map(w => ({ key: w.key, by: 1 })));
    return false;
  }
  return true;
}

/** Atomically claim one sign-in attempt against the per-source and shared windows. */
export async function beginLoginAttempt(ip: string) {
  return takeWindows([
    { key: `fr:v1:login:${ip}`, limit: 5, ttlMs: 900_000 },
    { key: "fr:v1:login:global", limit: 50, ttlMs: 900_000 },
  ]);
}
/** Clear the per-source window after a successful sign-in; the shared window expires on its own. */
export async function clearLoginFailures(ip: string) { await getKv().del(`fr:v1:login:${ip}`); }

/** Takes a named lock held by `owner` for `ttlMs`; returns false when someone else holds it. */
export async function acquireLock(key: string, owner: string, ttlMs: number) {
  return (await claim(key, owner, ttlMs)).holder === owner;
}
/** Releases a lock only if `owner` still holds it. */
export async function releaseLock(key: string, owner: string) {
  await (await coordination()).deleteOne({ _id: key, v: owner });
}
/** Asks the holder of lock `key` to stop: flags its owner for `ttlMs`. Returns the owner, or null when no one holds it. */
export async function flagLockHolderToStop(key: string, ttlMs: number) {
  const kv = getKv();
  const owner = await kv.get(key);
  if (!owner) return null;
  await kv.set(`${key}:stop:${owner}`, "1", { px: ttlMs });
  return String(owner);
}
/** Whether someone asked `owner`, the holder of lock `key`, to stop. */
export async function stopRequested(key: string, owner: string) {
  return Boolean(await getKv().get(`${key}:stop:${owner}`));
}

export interface Kv {
  /** Adds one to a counter that never expires (round-robin cursors). */
  incr(key: string): Promise<number>;
  /** Adds one to a counter whose window starts at its first increment. */
  incrWindow(key: string, ttlSeconds: number): Promise<number>;
  get(key: string): Promise<string | number | null>;
  set(key: string, value: string, options?: { ex?: number; px?: number; nx?: boolean }): Promise<"OK" | null>;
  del(key: string): Promise<number>;
  /** Seconds left: -2 when the key is absent, -1 when it never expires. */
  ttl(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/** Small key-value operations over the coordination collection. */
export function getKv(): Kv {
  return {
    async incr(key) {
      const c = await coordination();
      const doc = await upsertRetry(() => c.findOneAndUpdate({ _id: key }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after" }));
      return Number(doc?.n ?? 1);
    },
    incrWindow: (key, ttlSeconds) => bump(key, 1, ttlSeconds * 1000),
    async get(key) {
      const doc = await (await coordination()).findOne({ _id: key });
      if (!doc || (doc.expiresAt && doc.expiresAt.getTime() <= Date.now())) return null;
      return doc.v ?? doc.n ?? null;
    },
    async set(key, value, options = {}) {
      const ttlMs = options.px ?? (options.ex !== undefined ? options.ex * 1000 : undefined);
      if (options.nx) return (await claim(key, value, ttlMs ?? 10 * 365 * 86_400_000)).holder === value ? "OK" : null;
      await (await coordination()).updateOne(
        { _id: key },
        { $set: { v: value, expiresAt: ttlMs !== undefined ? new Date(Date.now() + ttlMs) : null }, $unset: { n: "", leases: "" } },
        { upsert: true },
      );
      return "OK";
    },
    async del(key) {
      return (await (await coordination()).deleteOne({ _id: key })).deletedCount;
    },
    async ttl(key) {
      const doc = await (await coordination()).findOne({ _id: key });
      if (!doc) return -2;
      if (!doc.expiresAt) return -1;
      const left = doc.expiresAt.getTime() - Date.now();
      return left <= 0 ? -2 : Math.ceil(left / 1000);
    },
    async expire(key, seconds) {
      return (await (await coordination()).updateOne({ _id: key }, { $set: { expiresAt: new Date(Date.now() + seconds * 1000) } })).modifiedCount;
    },
  };
}

/** Counters for the quota ledger: adds each `by` in its own window, returning the new values. */
export async function bumpCounters(items: Array<{ key: string; by: number; ttlMs: number }>, now = Date.now()) {
  return Promise.all(items.map(item => bump(item.key, item.by, item.ttlMs, now)));
}
export { unbump as unbumpCounters };

/** Current values of live counters, 0 for absent or expired ones. */
export async function readCounters(keys: string[], now = Date.now()) {
  const docs = await (await coordination()).find({ _id: { $in: keys } }).toArray();
  const byId = new Map(docs.filter(d => !d.expiresAt || d.expiresAt.getTime() > now).map(d => [d._id, Number(d.n ?? 0)]));
  return keys.map(key => byId.get(key) ?? 0);
}

/**
 * Records `key` once for `ttlMs`. Returns false when a live record already exists,
 * which makes quota settlement idempotent.
 */
export async function markOnce(key: string, ttlMs: number, now = Date.now()) {
  const token = `${now}:${Math.random().toString(36).slice(2)}`;
  return (await claim(key, token, ttlMs, now)).holder === token;
}

/** Adds `delta` to live counters, never below zero, keeping each counter's window (or starting one of `ttlMs`). */
export async function adjustCounters(keys: string[], delta: number, ttlMs: number, now = Date.now()) {
  const at = new Date(now);
  const c = await coordination();
  await c.bulkWrite(keys.map(key => ({ updateOne: {
    filter: { _id: key },
    update: [{ $set: {
      n: { $max: [0, { $add: [{ $cond: [alive(at), { $ifNull: ["$n", 0] }, 0] }, delta] }] },
      expiresAt: { $cond: [alive(at), "$expiresAt", new Date(now + ttlMs)] },
    } }],
    upsert: true,
  } })), { ordered: false });
}
