import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  searchExa: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  reserveQuota: vi.fn(),
  settleQuota: vi.fn(),
  health: [] as any[],
  updates: [] as Array<{ filter: any; update: any }>,
  inserts: [] as any[],
}));

vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/providers/exa-search", async () => ({ ...await vi.importActual<any>("@/lib/providers/exa-search"), searchExa: mocks.searchExa }));
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: () => ({ incr: async () => 0 }) }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/db", () => ({
  getDb: async () => ({
    collection: (name: string) => ({
      find: () => ({ toArray: async () => (name === "credential_health" ? mocks.health : []) }),
      updateOne: async (filter: any, update: any) => { mocks.updates.push({ filter, update }); return {}; },
      insertOne: async (doc: any) => { mocks.inserts.push(doc); return {}; },
    }),
  }),
}));

import { dispatchExaSearch, searchPayload } from "@/lib/providers/search-routing";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { SearchProviderError, classifyExaError } from "@/lib/providers/exa-search";

const model = { ...SEARCH_MODEL_BY_ID.get("exa/search")!, status: "ready" as const };
const slot = (n: number) => ({ provider: "exa", slot: n, label: `s${n}`, fingerprint: `fp${n}`, secret: `key${n}`, fields: {} });
const ok = { requestId: "r", results: [{ title: "T", url: "https://a.example/", publishedDate: null, author: null, favicon: null, highlights: ["h"] }], costUsd: 0.007, searchTimeMs: 500 };
const run = (extra: { signal?: AbortSignal; deadlineAt?: number } = {}) => dispatchExaSearch({ requestId: "fr_s", clientId: "k1", model, request: { model: model.id, query: "q", numResults: 3, contents: "highlights" }, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.health = [];
  mocks.updates = [];
  mocks.inserts = [];
  mocks.getProviderCredentials.mockResolvedValue([slot(1), slot(2)]);
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "q" } });
  mocks.settleQuota.mockResolvedValue(true);
  mocks.searchExa.mockResolvedValue(ok);
});

describe("Exa search dispatch", () => {
  it("searches on the first healthy slot, settles one request and records the result count", async () => {
    const result = await run();
    expect(result.ok).toBe(true);
    expect(mocks.searchExa.mock.calls[0][0]).toMatchObject({ apiKey: "key1" });
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "q" }, { outcome: "completed", usage: { total: 1 } });
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "completed", provider: "exa", protocol: "search", results: 1 });
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(2);
  });

  it("skips paused and invalid slots, and returns 503 when none is left", async () => {
    mocks.health = [{ fingerprint: "fp1", authStatus: "invalid" }, { fingerprint: "fp2", paused: true }];
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
    expect(mocks.searchExa).not.toHaveBeenCalled();
  });

  it("fails over from a slot with no credit, benching it until next month", async () => {
    mocks.searchExa.mockRejectedValueOnce(classifyExaError(402, { tag: "NO_MORE_CREDITS" })).mockResolvedValueOnce(ok);
    const result = await run();
    expect(result.ok).toBe(true);
    expect(mocks.searchExa.mock.calls[1][0]).toMatchObject({ apiKey: "key2" });
    const bench = mocks.updates.find((entry) => entry.filter.fingerprint === "fp1")!;
    expect(bench.update.$set.lastErrorCode).toBe("upstream_quota_exhausted");
    expect(bench.update.$set.cooldownUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it("returns provider_quota_exhausted when every slot is out of credit", async () => {
    mocks.searchExa.mockRejectedValue(classifyExaError(402, { tag: "NO_MORE_CREDITS" }));
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect((await result.response.json()).error.code).toBe("provider_quota_exhausted");
    }
  });

  it("marks a rejected key invalid and fails over", async () => {
    mocks.searchExa.mockRejectedValueOnce(classifyExaError(401, { tag: "INVALID_API_KEY" })).mockResolvedValueOnce(ok);
    expect((await run()).ok).toBe(true);
    expect(mocks.updates.find((entry) => entry.filter.fingerprint === "fp1")!.update.$set.authStatus).toBe("invalid");
  });

  it("tells the caller when to return once every slot is benched for spent credit, instead of 503", async () => {
    const until = new Date(Date.now() + 7_200_000);
    mocks.health = [{ fingerprint: "fp1", cooldownUntil: until, lastErrorCode: "upstream_quota_exhausted" }, { fingerprint: "fp2", cooldownUntil: until, lastErrorCode: "upstream_quota_exhausted" }];
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect(result.response.headers.get("retry-after")).toBe("3600");
      expect((await result.response.json()).error.code).toBe("provider_quota_exhausted");
    }
    mocks.health = [{ fingerprint: "fp1", cooldownUntil: new Date(Date.now() + 9_000), lastErrorCode: "rate_limit_exceeded" }, { fingerprint: "fp2", authStatus: "invalid" }];
    const cooling = await run();
    if (!cooling.ok) {
      expect(cooling.response.status).toBe(429);
      expect(Number(cooling.response.headers.get("retry-after"))).toBeLessThanOrEqual(9);
    }
    expect(mocks.searchExa).not.toHaveBeenCalled();
  });

  it("uses the short rate-limit wait, not the monthly reset, when only some slots are out of credit", async () => {
    mocks.searchExa.mockRejectedValueOnce(classifyExaError(402, { tag: "NO_MORE_CREDITS" })).mockRejectedValueOnce(classifyExaError(429, { tag: "RATE_LIMIT_EXCEEDED" }, "2"));
    const result = await run();
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect(result.response.headers.get("retry-after")).toBe("2");
      expect((await result.response.json()).error.code).toBe("rate_limit_exceeded");
    }
  });

  it("returns a refused query at once without trying another slot", async () => {
    mocks.searchExa.mockRejectedValue(new SearchProviderError(400, "invalid_request", "bad", { param: "num_results" }));
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(await result.response.json()).toMatchObject({ error: { code: "invalid_request", param: "num_results" } });
    expect(mocks.searchExa).toHaveBeenCalledOnce();
  });

  it("returns 429 when every slot is busy, 499 when the caller left and 504 past the deadline", async () => {
    mocks.checkAdmission.mockImplementation(async (scopes: string[]) => ({ allowed: scopes.includes("global") }));
    let result = await run();
    if (!result.ok) expect(result.response.status).toBe(429);
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    const aborter = new AbortController();
    aborter.abort();
    result = await run({ signal: aborter.signal });
    if (!result.ok) expect(result.response.status).toBe(499);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "cancelled" });
    result = await run({ deadlineAt: Date.now() + 500 });
    if (!result.ok) expect(result.response.status).toBe(504);
    expect(mocks.searchExa).not.toHaveBeenCalled();
  });

  it("shapes the public payload in snake_case", () => {
    expect(searchPayload(model, ok)).toEqual({
      object: "search", model: "exa/search",
      data: [{ index: 0, title: "T", url: "https://a.example/", published_date: null, author: null, favicon: null, highlights: ["h"] }],
      usage: { cost_usd: 0.007, search_time_ms: 500 },
    });
  });
});
