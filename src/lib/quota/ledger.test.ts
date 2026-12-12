import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_BY_ID } from "@/lib/models/catalog";

// An in-memory stand-in for the coordination counters. The real MongoDB
// behaviour is covered by tests/integration/coordination-mongo.test.ts.
const store = vi.hoisted(() => ({ counters: new Map<string, number>(), marks: new Set<string>(), down: false }));
const mocks = vi.hoisted(() => {
  const check = () => { if (store.down) throw new Error("store down"); };
  return {
    bumpCounters: vi.fn(async (items: Array<{ key: string; by: number }>) => { check(); return items.map(({ key, by }) => { const n = (store.counters.get(key) ?? 0) + by; store.counters.set(key, n); return n; }); }),
    unbumpCounters: vi.fn(async (items: Array<{ key: string; by: number }>) => { for (const { key, by } of items) store.counters.set(key, (store.counters.get(key) ?? 0) - by); }),
    readCounters: vi.fn(async (keys: string[]) => { check(); return keys.map(key => store.counters.get(key) ?? 0); }),
    markOnce: vi.fn(async (key: string) => { check(); if (store.marks.has(key)) return false; store.marks.add(key); return true; }),
    adjustCounters: vi.fn(async (keys: string[], delta: number) => { for (const key of keys) store.counters.set(key, Math.max(0, (store.counters.get(key) ?? 0) + delta)); }),
  };
});

vi.mock("@/lib/coordination", () => mocks);

import { loadQuotaConfig } from "./config";
import {
  getQuotaSnapshot,
  quotaFailure,
  quotaTargetFor,
  quotaVerdict,
  reserveQuota,
  settleQuota,
} from "./ledger";

const profile = MODEL_BY_ID.get("google/gemini-3.6-flash")!;
const now = new Date("2026-11-03T12:00:00.000Z");
let previousMode: string | undefined;
let previousConfig: string | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  store.counters.clear();
  store.marks.clear();
  store.down = false;
  previousMode = process.env.QUOTA_MODE;
  previousConfig = process.env.QUOTA_CONFIG_JSON;
  process.env.QUOTA_MODE = "enforce";
});

afterEach(() => {
  if (previousMode === undefined) delete process.env.QUOTA_MODE;
  else process.env.QUOTA_MODE = previousMode;
  if (previousConfig === undefined) delete process.env.QUOTA_CONFIG_JSON;
  else process.env.QUOTA_CONFIG_JSON = previousConfig;
});

const reserve = (attemptId: string, estimate = 100) => reserveQuota({ profile, slot: 1, estimate, attemptId, now });

describe("quota ledger", () => {
  it("reserves the request and token windows", async () => {
    const result = await reserve("fr_test:1");
    expect(result.allowed).toBe(true);
    expect(result.reservation?.keys).toHaveLength(4);
    const keys = result.reservation!.keys;
    expect(keys[0]).toContain("fr:v1:quota:req:d:google:default");
    expect(keys.map(key => store.counters.get(key))).toEqual([1, 1, 100, 100]);
  });

  it("refuses the call over the minute limit, rolls it back and says when to retry", async () => {
    for (let i = 0; i < 5; i++) expect((await reserve(`fr_test:2:${i}`)).allowed).toBe(true);
    const refused = await reserve("fr_test:2:x");
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toBe("request_minute");
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
    expect(refused.reservation).toBeUndefined();
    const target = quotaTargetFor(loadQuotaConfig().config, profile, 1);
    expect((await getQuotaSnapshot(target, now)).used.requestsMinute).toBe(5);
  });

  it("refuses the daily window with the time to the provider's reset", async () => {
    process.env.QUOTA_CONFIG_JSON = JSON.stringify({ providers: { google: { models: { "google/gemini-3.6-flash": { rpd: 1, rpm: 50 } } } } });
    expect((await reserve("fr_test:3a")).allowed).toBe(true);
    const refused = await reserve("fr_test:3b");
    expect(refused.reason).toBe("request_day");
    expect(refused.retryAfterMs).toBe(20 * 3_600_000);
  });

  it("keeps observation allowed while reporting what would have been denied", async () => {
    process.env.QUOTA_MODE = "observe";
    for (let i = 0; i < 5; i++) await reserve(`fr_test:4:${i}`);
    const result = await reserve("fr_test:4:x");
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("request_minute");
    expect(result.reservation).toBeDefined();
  });

  it("does not take observation down when the store is unreachable", async () => {
    process.env.QUOTA_MODE = "observe";
    store.down = true;
    await expect(reserve("fr_test:5")).resolves.toMatchObject({ allowed: true, unavailable: true });
  });

  it("fails closed in enforce mode when the store is unreachable", async () => {
    store.down = true;
    await expect(reserve("fr_test:6")).rejects.toThrow("store down");
  });

  it("fails closed in enforce mode when the config is invalid", async () => {
    process.env.QUOTA_CONFIG_JSON = "{not-json";
    await expect(reserve("fr_test:7")).rejects.toThrow("quota_config_invalid");
    expect(mocks.bumpCounters).not.toHaveBeenCalled();
  });

  it("settles an attempt once and adjusts the token reservation", async () => {
    const result = await reserve("fr_test:8");
    await expect(settleQuota(result.reservation, { outcome: "completed", usage: { total: 80 } })).resolves.toBe(true);
    expect(mocks.markOnce).toHaveBeenCalledWith(expect.stringContaining("fr:v1:quota:settled:fr_test:8"), 3_600_000);
    expect(result.reservation!.keys.map(key => store.counters.get(key))).toEqual([1, 1, 80, 80]);
    await expect(settleQuota(result.reservation, { outcome: "completed", usage: { total: 10 } })).resolves.toBe(false);
    expect(store.counters.get(result.reservation!.keys[2])).toBe(80);
  });

  it("releases a failed attempt's tokens but keeps its request count", async () => {
    const result = await reserve("fr_test:9");
    await expect(settleQuota(result.reservation, { outcome: "failed" })).resolves.toBe(true);
    expect(result.reservation!.keys.map(key => store.counters.get(key))).toEqual([1, 1, 0, 0]);
  });

  it("skips the store when the actual usage matches the reservation", async () => {
    const result = await reserve("fr_test:10");
    await expect(settleQuota(result.reservation, { outcome: "completed" })).resolves.toBe(true);
    await expect(settleQuota(result.reservation, { outcome: "completed", usage: { total: 100 } })).resolves.toBe(true);
    expect(mocks.markOnce).not.toHaveBeenCalled();
  });

  it("reads remaining headroom and reset time", async () => {
    const target = quotaTargetFor(loadQuotaConfig().config, profile, 1);
    for (let i = 0; i < 2; i++) await reserve(`fr_test:11:${i}`, 150);
    const snapshot = await getQuotaSnapshot(target, now);
    expect(snapshot.available).toBe(true);
    expect(snapshot.used.requestsDay).toBe(2);
    expect(snapshot.used.tokensDay).toBe(300);
    expect(snapshot.remaining.requestsMinute).toBe(3);
    expect(snapshot.remaining.requestsDay).toBeNull();
    expect(snapshot.resetAt).toContain("2026-11-04T08:00:00.000Z");
  });

  it("applies model limits only when the provider uses model scope", () => {
    process.env.QUOTA_CONFIG_JSON = JSON.stringify({
      providers: {
        google: { models: { "google/gemini-3.6-flash": { rpd: 20 } } },
        openrouter: { models: { "openrouter/nvidia/nemotron-3.5-super-vl:free": { rpd: 100 } } },
      },
    });
    const config = loadQuotaConfig().config;
    expect(quotaTargetFor(config, profile, 1).limits.rpd).toBe(20);
    const openrouter = MODEL_BY_ID.get("openrouter/nvidia/nemotron-3.5-super-vl:free")!;
    expect(quotaTargetFor(config, openrouter, 1).limits.rpd).toBe(50);
  });

  it("exposes quota failures distinctly from upstream 429s", () => {
    const verdict = quotaVerdict("request_day", 60_000);
    expect(verdict).toMatchObject({ status: 429, quotaExhausted: true, retryAfterMs: 60_000 });
    expect(quotaFailure([verdict])).toBe(verdict);
    expect(quotaFailure([])).toBeUndefined();
  });
});
