import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ del: vi.fn(), eval: vi.fn() }));

vi.mock("@upstash/redis", () => ({ Redis: class { del = mocks.del; eval = mocks.eval; } }));
vi.mock("@/lib/env", () => ({ env: { redisUrl: "https://redis.test", redisToken: "token" } }));

import { admissionLimits, beginLoginAttempt, checkAdmission, claimPace, clearLoginFailures } from "./redis";

describe("sign-in windows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.del.mockResolvedValue(1);
    mocks.eval.mockResolvedValue(1);
  });

  it("claims the per-source and shared windows in one atomic eval", async () => {
    await expect(beginLoginAttempt("192.0.2.9")).resolves.toBe(true);

    expect(mocks.eval).toHaveBeenCalledTimes(1);
    const [script, keys, args] = mocks.eval.mock.calls[0];
    expect(script).toContain("INCR");
    expect(keys).toEqual(["fr:v1:login:192.0.2.9", "fr:v1:login:global"]);
    expect(args).toEqual([5, 50]);
  });

  it("rejects an attempt when the shared window is exhausted", async () => {
    mocks.eval.mockResolvedValue(0);

    await expect(beginLoginAttempt("192.0.2.9")).resolves.toBe(false);
  });

  it("clears only the per-source window after a successful sign-in", async () => {
    await clearLoginFailures("192.0.2.9");

    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(mocks.del).toHaveBeenCalledWith("fr:v1:login:192.0.2.9");
  });
});

describe("admission limits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.eval.mockResolvedValue([1, 0]);
  });

  const scopes = ["global", "client:k1", "provider:jina:account:keyless", "binding:jina/reader:keyless"];

  it("keeps the defaults: 60/30/5/5 a minute, and 8, 3 and 1 in flight", () => {
    expect(admissionLimits(scopes)).toEqual({ rate: [60, 30, 5, 5], concurrency: [8, 3, 1] });
  });

  it("applies per-provider overrides to provider and binding scopes only", () => {
    expect(admissionLimits(scopes, { providerPerMinute: 20, bindingPerMinute: 20, providerConcurrency: 4 })).toEqual({ rate: [60, 30, 20, 20], concurrency: [8, 3, 4] });
  });

  it("limits a provider lease to one in flight even without a client scope", () => {
    expect(admissionLimits(["global", "admin:playground", "provider:x:account:1"])).toEqual({ rate: [60, 5, 5], concurrency: [8, 1] });
  });

  it("holds no global lease when the scopes leave out global", () => {
    expect(admissionLimits(["provider:sightengine:account:2", "binding:m:2"], { providerPerMinute: 60, bindingPerMinute: 60 })).toEqual({ rate: [60, 60], concurrency: [1] });
  });

  it("passes every rate and concurrency limit to the script in key order", async () => {
    const now = Date.UTC(2026, 11, 12, 1, 0, 45);
    const minute = Math.floor(now / 60_000);
    await checkAdmission(scopes, "lease-1", { providerPerMinute: 20, bindingPerMinute: 20, providerConcurrency: 4 }, now, false);
    const [, keys, args] = mocks.eval.mock.calls[0];
    expect(keys).toEqual([
      `fr:v1:rate:global:${minute}`, `fr:v1:rate:client:k1:${minute}`, `fr:v1:rate:provider:jina:account:keyless:${minute}`, `fr:v1:rate:binding:jina/reader:keyless:${minute}`,
      "fr:v1:leases:global", "fr:v1:leases:client:k1", "fr:v1:leases:provider:jina:account:keyless",
    ]);
    // rate key count, seconds left in the minute, no lease sweep, then the limits.
    expect(args.slice(2)).toEqual(["4", "15", "0", "60", "30", "20", "20", "8", "3", "4"]);
  });
});

describe("pace windows", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 0 when the window was free and the wait when it was held", async () => {
    mocks.eval.mockResolvedValueOnce(0).mockResolvedValueOnce(640);
    await expect(claimPace("fr:v1:pace:x", 1_100)).resolves.toBe(0);
    await expect(claimPace("fr:v1:pace:x", 1_100)).resolves.toBe(640);
    expect(mocks.eval.mock.calls[0][1]).toEqual(["fr:v1:pace:x"]);
    expect(mocks.eval.mock.calls[0][2]).toEqual(["1100"]);
  });
});
