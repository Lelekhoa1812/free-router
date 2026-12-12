import type { Redis } from "@upstash/redis";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startUpstashRedisFixture, type UpstashRedisFixture } from "./upstash-redis-fixture";

const execFileAsync = promisify(execFile);
const envKeys = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"] as const;
const previousEnv: Record<string, string | undefined> = {};
let fixture: UpstashRedisFixture | undefined;
let redis: Redis | undefined;
let lib: typeof import("@/lib/redis");

const scopes = ["global", "client:k1", "provider:google:account:1", "binding:google/gemini:1"];
const now = Date.UTC(2026, 11, 12, 1, 0, 30);

async function cli(...args: string[]) {
  const { stdout } = await execFileAsync("redis-cli", ["-p", String(fixture!.redisPort), ...args]);
  return stdout;
}

/** Commands Redis ran (scripted ones included), leaving out EVAL itself, the stats commands and the HELLO each redis-cli connection sends (Upstash bills none of HELLO, INFO or CONFIG). */
async function commandsRun(work: () => Promise<unknown>) {
  await cli("CONFIG", "RESETSTAT");
  await work();
  const stats = await cli("INFO", "commandstats");
  if (process.env.SHOW_STATS) console.error(stats);
  let total = 0;
  for (const match of stats.matchAll(/cmdstat_([a-z|]+):calls=(\d+)/g)) {
    if (!["eval", "evalsha", "config|resetstat", "info", "hello"].includes(match[1])) total += Number(match[2]);
  }
  return total;
}

beforeAll(async () => {
  for (const key of envKeys) previousEnv[key] = process.env[key];
  const externalPort = process.env.QUOTA_REDIS_TEST_PORT ? Number(process.env.QUOTA_REDIS_TEST_PORT) : undefined;
  fixture = await startUpstashRedisFixture({ redisPort: externalPort });
  process.env.UPSTASH_REDIS_REST_URL = fixture.url;
  process.env.UPSTASH_REDIS_REST_TOKEN = "local-fixture";
  lib = await import("@/lib/redis");
  redis = lib.getRedis();
}, 30_000);

afterAll(async () => {
  if (redis) await redis.flushdb().catch(() => undefined);
  await fixture?.close();
  for (const key of envKeys) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
});

beforeEach(async () => {
  await redis!.flushdb();
});

describe("admission against real Redis", () => {
  it("admits within the minute limits and refuses the call over them", async () => {
    const limits = { providerPerMinute: 3, bindingPerMinute: 3, providerConcurrency: 10 };
    for (let i = 0; i < 3; i++) {
      const result = await lib.checkAdmission(scopes, `lease-${i}`, limits, now + i, false);
      expect(result.allowed).toBe(true);
      await lib.releaseAdmission(scopes, `lease-${i}`);
    }
    const refused = await lib.checkAdmission(scopes, "lease-x", limits, now + 10, false);
    expect(refused).toEqual({ allowed: false, retryAfter: 30 });
    // The refusal rolls its increments back, and leaves no lease behind.
    const minute = Math.floor(now / 60_000);
    expect(await redis!.get(`fr:v1:rate:client:k1:${minute}`)).toBe("3");
    expect(await redis!.zcard("fr:v1:leases:client:k1")).toBe(0);
    // The next minute is a fresh window.
    expect((await lib.checkAdmission(scopes, "lease-y", limits, now + 60_000, false)).allowed).toBe(true);
  });

  it("refuses a second call in flight and admits it once the lease is released", async () => {
    expect((await lib.checkAdmission(scopes, "a", {}, now, false)).allowed).toBe(true);
    expect(await lib.checkAdmission(scopes, "b", {}, now + 1, false)).toEqual({ allowed: false, retryAfter: 2 });
    // The concurrency refusal spends no rate allowance.
    expect(await redis!.get(`fr:v1:rate:client:k1:${Math.floor(now / 60_000)}`)).toBe("1");
    await lib.releaseAdmission(scopes, "a");
    expect((await lib.checkAdmission(scopes, "b", {}, now + 2, false)).allowed).toBe(true);
  });

  it("ignores an expired lease, and the sweep removes it", async () => {
    expect((await lib.checkAdmission(scopes, "stale", {}, now, false)).allowed).toBe(true);
    const later = now + 331_000;
    expect((await lib.checkAdmission(scopes, "fresh", {}, later, false)).allowed).toBe(true);
    await lib.releaseAdmission(scopes, "fresh");
    expect(await redis!.zcard("fr:v1:leases:global")).toBe(1);
    expect((await lib.checkAdmission(scopes, "swept", {}, later + 1, true)).allowed).toBe(true);
    expect(await redis!.zrange("fr:v1:leases:global", 0, -1)).toEqual(["swept"]);
  });

  it("keeps a chat attempt's admission and release to at most 16 Redis commands", async () => {
    await lib.checkAdmission(scopes, "warm", {}, now, false);
    await lib.releaseAdmission(scopes, "warm");
    // Steady state: the minute's rate keys already exist, so no EXPIRE on them.
    const admit = await commandsRun(() => lib.checkAdmission(scopes, "measured", {}, now + 5, false));
    const release = await commandsRun(() => lib.releaseAdmission(scopes, "measured"));
    expect(admit).toBe(13); // 3 ZCOUNT, 4 INCR, 3 ZADD, 3 EXPIRE
    expect(release).toBe(3);
  });
});
