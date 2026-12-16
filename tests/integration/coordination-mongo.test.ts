// Coordination state against a real MongoDB: the atomic lease and window
// updates use pipeline operators a fake collection cannot check.
//   MONGO_TEST_URI=mongodb://127.0.0.1:27017 pnpm test:coordination
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MODEL_BY_ID } from "@/lib/models/catalog";

const URI = process.env.MONGO_TEST_URI;
const dbName = `freerouter_coord_${randomUUID().slice(0, 8)}`;
const profile = MODEL_BY_ID.get("google/gemini-3.6-flash")!;
const scopes = ["global", "client:k1", "provider:google:account:1", "binding:google/gemini:1"];
// Thirty seconds into the current minute: reads compare expiry with the real
// clock, so the test clock must stay close to it.
const fixedNow = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 30_000);
const now = fixedNow.getTime();

let lib: typeof import("@/lib/coordination");
let ledger: typeof import("@/lib/quota/ledger");
let db: import("mongodb").Db;
let ensureIndexes: () => Promise<void>;

describe.skipIf(!URI)("coordination against MongoDB", () => {
  beforeAll(async () => {
    process.env.MONGO_DB_CONNECTION_STRING = URI;
    process.env.MONGODB_DB = dbName;
    process.env.QUOTA_MODE = "enforce";
    process.env.QUOTA_CONFIG_JSON = JSON.stringify({ providers: { google: { models: { "google/gemini-3.6-flash": { rpm: 5, rpd: 100, tpm: 1_000, tpd: 100_000 } } } } });
    lib = await import("@/lib/coordination");
    ledger = await import("@/lib/quota/ledger");
    const dbModule = await import("@/lib/db");
    db = await dbModule.getDb();
    ensureIndexes = dbModule.ensureIndexes;
    // Ensure indexes are created before running tests
    await ensureIndexes();
  }, 30_000);

  afterAll(async () => {
    await db?.dropDatabase().catch(() => undefined);
    const client = await globalThis._freeRouterMongo;
    await client?.close();
  });

  beforeEach(async () => {
    await db.collection(lib.COORDINATION_COLLECTION).deleteMany({});
  });

  it("creates the TTL index that removes expired documents", async () => {
    const indexes = await db.collection(lib.COORDINATION_COLLECTION).indexes();
    expect(indexes.find(index => index.name === "coordination_ttl")).toMatchObject({ key: { expiresAt: 1 }, expireAfterSeconds: 0 });
  });

  describe("admission", () => {
    it("admits within the minute limits and refuses the call over them, undoing what it took", async () => {
      const limits = { providerPerMinute: 3, bindingPerMinute: 3, providerConcurrency: 10 };
      for (let i = 0; i < 3; i++) {
        expect((await lib.checkAdmission(scopes, `lease-${i}`, limits, now + i)).allowed).toBe(true);
        await lib.releaseAdmission(scopes, `lease-${i}`);
      }
      expect(await lib.checkAdmission(scopes, "lease-x", limits, now + 10)).toEqual({ allowed: false, retryAfter: 30 });
      const minute = Math.floor(now / 60_000);
      expect(await lib.getKv().get(`fr:v1:rate:client:k1:${minute}`)).toBe(3);
      const leases = await db.collection<{ _id: string; leases?: unknown[] }>(lib.COORDINATION_COLLECTION).findOne({ _id: "fr:v1:leases:client:k1" });
      expect(leases?.leases).toEqual([]);
      expect((await lib.checkAdmission(scopes, "lease-y", limits, now + 60_000)).allowed).toBe(true);
    });

    it("refuses a second call in flight without spending rate allowance, and admits it after release", async () => {
      expect((await lib.checkAdmission(scopes, "a", {}, now)).allowed).toBe(true);
      expect(await lib.checkAdmission(scopes, "b", {}, now + 1)).toEqual({ allowed: false, retryAfter: 2 });
      expect(await lib.getKv().get(`fr:v1:rate:client:k1:${Math.floor(now / 60_000)}`)).toBe(1);
      // A refused provider lease gives back the global and client leases it took first.
      const global = await db.collection<{ _id: string; leases: Array<{ id: string }> }>(lib.COORDINATION_COLLECTION).findOne({ _id: "fr:v1:leases:global" });
      expect(global?.leases.map(lease => lease.id)).toEqual(["a"]);
      await lib.releaseAdmission(scopes, "a");
      expect((await lib.checkAdmission(scopes, "b", {}, now + 2)).allowed).toBe(true);
    });

    it("ignores and drops a lease that outlived its hold", async () => {
      expect((await lib.checkAdmission(scopes, "stale", {}, now)).allowed).toBe(true);
      expect((await lib.checkAdmission(scopes, "fresh", {}, now + 331_000)).allowed).toBe(true);
      const doc = await db.collection<{ _id: string; leases: Array<{ id: string }> }>(lib.COORDINATION_COLLECTION).findOne({ _id: "fr:v1:leases:provider:google:account:1" });
      expect(doc?.leases.map(lease => lease.id)).toEqual(["fresh"]);
    });

    it("admits exactly one of a concurrent burst when one call may be in flight", async () => {
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => lib.checkAdmission(scopes, `burst-${i}`, { providerPerMinute: 50, bindingPerMinute: 50 }, now)));
      expect(results.filter(result => result.allowed)).toHaveLength(1);
      expect(await lib.getKv().get(`fr:v1:rate:binding:google/gemini:1:${Math.floor(now / 60_000)}`)).toBe(1);
    });

    it("admits exactly the minute limit under a concurrent burst", async () => {
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => lib.checkAdmission(["provider:p:account:1"], `rate-${i}`, { providerPerMinute: 5, providerConcurrency: 50 }, now)));
      expect(results.filter(result => result.allowed)).toHaveLength(5);
      expect(await lib.getKv().get(`fr:v1:rate:provider:p:account:1:${Math.floor(now / 60_000)}`)).toBe(5);
    });
  });

  describe("quota ledger", () => {
    const reserve = (estimate: number, attemptId = `q:${randomUUID()}`) => ledger.reserveQuota({ profile, slot: 1, estimate, attemptId, now: fixedNow });

    it("admits exactly the request limit under a concurrent burst and rolls refusals back", async () => {
      const results = await Promise.all(Array.from({ length: 10 }, () => reserve(10)));
      expect(results.filter(result => result.allowed)).toHaveLength(5);
      expect(results.filter(result => result.reason === "request_minute" && !result.allowed)).toHaveLength(5);
      const snapshot = await ledger.getQuotaSnapshot(results.find(result => result.allowed)!.reservation!.target, fixedNow);
      expect(snapshot.used).toEqual({ requestsDay: 5, requestsMinute: 5, tokensDay: 50, tokensMinute: 50 });
    });

    it("admits exactly the token budget under a concurrent burst", async () => {
      const results = await Promise.all(Array.from({ length: 4 }, () => reserve(400)));
      expect(results.filter(result => result.allowed)).toHaveLength(2);
      expect(results.filter(result => !result.allowed).every(result => result.reason === "token_minute")).toBe(true);
    });

    it("settles once, clamps at zero and keeps each counter's expiry", async () => {
      const result = await reserve(100, "settle-me");
      const reservation = result.reservation!;
      await expect(ledger.settleQuota(reservation, { outcome: "completed", usage: { total: 60 } })).resolves.toBe(true);
      await expect(ledger.settleQuota(reservation, { outcome: "completed", usage: { total: 60 } })).resolves.toBe(false);
      expect((await ledger.getQuotaSnapshot(reservation.target, fixedNow)).used.tokensMinute).toBe(60);
      await ledger.settleQuota({ ...reservation, id: "other" }, { outcome: "failed", usage: { total: 0 } });
      await ledger.settleQuota({ ...reservation, id: "third" }, { outcome: "failed", usage: { total: 0 } });
      const after = await ledger.getQuotaSnapshot(reservation.target, fixedNow);
      expect(after.used.tokensMinute).toBe(0);
      expect(after.used.requestsMinute).toBe(1);
      const docs = await db.collection<{ _id: string; expiresAt?: Date }>(lib.COORDINATION_COLLECTION).find({ _id: { $in: reservation.keys } }).toArray();
      expect(docs).toHaveLength(4);
      for (const doc of docs) expect(doc.expiresAt).toBeInstanceOf(Date);
    });
  });

  describe("windows, pacing, locks and values", () => {
    it("allows five sign-in attempts from one source, then refuses until cleared", async () => {
      for (let i = 0; i < 5; i++) expect(await lib.beginLoginAttempt("192.0.2.9")).toBe(true);
      expect(await lib.beginLoginAttempt("192.0.2.9")).toBe(false);
      expect(await lib.beginLoginAttempt("192.0.2.10")).toBe(true);
      await lib.clearLoginFailures("192.0.2.9");
      expect(await lib.beginLoginAttempt("192.0.2.9")).toBe(true);
    });

    it("restarts a window once it has expired, even before the TTL monitor removes it", async () => {
      expect(await lib.takeWindows([{ key: "w", limit: 1, ttlMs: 1_000 }], now)).toBe(true);
      expect(await lib.takeWindows([{ key: "w", limit: 1, ttlMs: 1_000 }], now + 500)).toBe(false);
      expect(await lib.takeWindows([{ key: "w", limit: 1, ttlMs: 1_000 }], now + 1_001)).toBe(true);
    });

    it("spends a daily budget and refuses once any scope is full", async () => {
      expect(await lib.useDailyBudgets([{ id: "a", limit: 2 }, { id: "b", limit: 1 }], now)).toBe(true);
      expect(await lib.useDailyBudgets([{ id: "a", limit: 2 }, { id: "b", limit: 1 }], now)).toBe(false);
      expect(await lib.useDailyBudgets([{ id: "a", limit: 2 }], now)).toBe(true);
      expect(await lib.useDailyBudgets([{ id: "a", limit: 2 }], now)).toBe(false);
    });

    it("spaces paced calls and lets exactly one of a burst go now", async () => {
      const waits = await Promise.all(Array.from({ length: 6 }, () => lib.claimPace("pace:x", 1_000, now)));
      expect(waits.filter(wait => wait === 0)).toHaveLength(1);
      expect(waits.filter(wait => wait === 1_000)).toHaveLength(5);
      expect(await lib.claimPace("pace:x", 1_000, now + 400)).toBe(600);
      expect(await lib.claimPace("pace:x", 1_000, now + 1_000)).toBe(0);
    });

    it("holds a lock for one owner, flags it to stop and frees it only for that owner", async () => {
      expect(await lib.acquireLock("lock:r", "run-1", 60_000)).toBe(true);
      expect(await lib.acquireLock("lock:r", "run-2", 60_000)).toBe(false);
      expect(await lib.stopRequested("lock:r", "run-1")).toBe(false);
      expect(await lib.flagLockHolderToStop("lock:r", 30_000)).toBe("run-1");
      expect(await lib.stopRequested("lock:r", "run-1")).toBe(true);
      await lib.releaseLock("lock:r", "run-2");
      expect(await lib.acquireLock("lock:r", "run-2", 60_000)).toBe(false);
      await lib.releaseLock("lock:r", "run-1");
      expect(await lib.acquireLock("lock:r", "run-2", 60_000)).toBe(true);
      expect(await lib.flagLockHolderToStop("lock:none", 30_000)).toBeNull();
    });

    it("stores expiring values and counters", async () => {
      const kv = lib.getKv();
      expect(await kv.ttl("v")).toBe(-2);
      await kv.set("v", "fast", { ex: 900 });
      expect(await kv.get("v")).toBe("fast");
      expect(await kv.ttl("v")).toBeGreaterThan(898);
      expect(await kv.set("v", "other", { ex: 900, nx: true })).toBeNull();
      expect(await kv.del("v")).toBe(1);
      expect(await kv.get("v")).toBeNull();
      expect(await Promise.all([kv.incr("cursor"), kv.incr("cursor"), kv.incr("cursor")])).toEqual(expect.arrayContaining([1, 2, 3]));
      expect(await kv.ttl("cursor")).toBe(-1);
      expect(await kv.incrWindow("email", 900)).toBe(1);
      expect(await kv.incrWindow("email", 900)).toBe(2);
    });
  });
});
