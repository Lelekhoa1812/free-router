import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  searchExa: vi.fn(),
  searchTavily: vi.fn(),
  searchFirecrawl: vi.fn(),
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
vi.mock("@/lib/providers/tavily-search", async () => ({ ...await vi.importActual<any>("@/lib/providers/tavily-search"), searchTavily: mocks.searchTavily }));
vi.mock("@/lib/providers/firecrawl-search", async () => ({ ...await vi.importActual<any>("@/lib/providers/firecrawl-search"), searchFirecrawl: mocks.searchFirecrawl }));
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getKv: () => ({ incr: async () => 0 }) }));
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

import { dispatchSearch, searchPayload } from "@/lib/providers/search-routing";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { SearchProviderError, classifyExaError } from "@/lib/providers/exa-search";
import { classifyTavilyError } from "@/lib/providers/tavily-search";
import { classifyFirecrawlError } from "@/lib/providers/firecrawl-search";

const model = { ...SEARCH_MODEL_BY_ID.get("exa/search")!, status: "ready" as const };
const slot = (n: number) => ({ provider: "exa", slot: n, label: `s${n}`, fingerprint: `fp${n}`, secret: `key${n}`, fields: {} });
const ok = { requestId: "r", results: [{ title: "T", url: "https://a.example/", publishedDate: null, author: null, favicon: null, highlights: ["h"] }], costUsd: 0.007, searchTimeMs: 500 };
const run = (extra: { signal?: AbortSignal; deadlineAt?: number } = {}) => dispatchSearch({ requestId: "fr_s", clientId: "k1", model, request: { model: model.id, query: "q", numResults: 3, contents: "highlights" }, ...extra });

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
      usage: { cost_usd: 0.007, credits: null, search_time_ms: 500 },
    });
    expect(searchPayload({ ...model, id: "tavily/search", provider: "tavily" }, { ...ok, costUsd: null, credits: 1 }).usage).toEqual({ cost_usd: null, credits: 1, search_time_ms: 500 });
  });
});

describe("Tavily and Firecrawl dispatch", () => {
  const tavily = { ...SEARCH_MODEL_BY_ID.get("tavily/search")!, status: "ready" as const };
  const firecrawl = { ...SEARCH_MODEL_BY_ID.get("firecrawl/search")!, status: "ready" as const };
  const tslot = (provider: string, n: number) => ({ provider, slot: n, label: `s${n}`, fingerprint: `${provider}${n}`, secret: `key${n}`, fields: {} });
  const credits = { requestId: "r", results: [{ title: "T", url: "https://a.example/", publishedDate: null, author: null, favicon: null, highlights: ["h"] }], costUsd: null, credits: 1, searchTimeMs: null };
  const go = (model: typeof tavily, contents: "none" | "highlights" | "text" = "highlights") => dispatchSearch({ requestId: "fr_t", clientId: "k1", model, request: { model: model.id, query: "q", numResults: 3, contents } });

  it("loads the model's own provider slots, tags the request record with it and settles one request", async () => {
    mocks.getProviderCredentials.mockResolvedValue([tslot("tavily", 1)]);
    mocks.searchTavily.mockResolvedValue(credits);
    const result = await go(tavily);
    expect(result.ok).toBe(true);
    expect(mocks.getProviderCredentials).toHaveBeenCalledWith("tavily");
    expect(mocks.searchTavily.mock.calls[0][0].apiKey).toBe("key1");
    expect(mocks.checkAdmission.mock.calls.some((call) => call[0].includes("provider:tavily:account:1"))).toBe(true);
    expect(mocks.inserts[0]).toMatchObject({ provider: "tavily", protocol: "search", model: "tavily/search" });
    expect(mocks.updates.some((entry) => entry.filter.provider === "tavily" && entry.update.$set.authStatus === "healthy")).toBe(true);
  });

  it("benches a Tavily slot whose plan is spent, then answers every-slot-spent with a Tavily-named 429", async () => {
    mocks.getProviderCredentials.mockResolvedValue([tslot("tavily", 1)]);
    mocks.searchTavily.mockRejectedValue(classifyTavilyError(432));
    const result = await go(tavily);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      const body = await result.response.json();
      expect(body.error.code).toBe("provider_quota_exhausted");
      expect(body.error.message).toContain("Tavily");
    }
    expect(mocks.updates.some((entry) => entry.filter.provider === "tavily" && entry.update.$set.cooldownUntil)).toBe(true);
  });

  it("refuses Firecrawl page text before any slot, admission or quota is touched", async () => {
    mocks.getProviderCredentials.mockResolvedValue([tslot("firecrawl", 1)]);
    const result = await go(firecrawl, "text");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      expect((await result.response.json()).error).toMatchObject({ code: "unsupported_parameter", param: "contents" });
    }
    expect(mocks.getProviderCredentials).not.toHaveBeenCalled();
    expect(mocks.reserveQuota).not.toHaveBeenCalled();
    expect(mocks.searchFirecrawl).not.toHaveBeenCalled();
  });

  it("fails over between Firecrawl slots and keeps its tighter per-slot admission limits", async () => {
    mocks.getProviderCredentials.mockResolvedValue([tslot("firecrawl", 1), tslot("firecrawl", 2)]);
    mocks.searchFirecrawl.mockRejectedValueOnce(classifyFirecrawlError(402)).mockResolvedValueOnce(credits);
    const result = await go(firecrawl);
    expect(result.ok).toBe(true);
    expect(mocks.searchFirecrawl).toHaveBeenCalledTimes(2);
    expect(mocks.checkAdmission.mock.calls.some((call) => call[2]?.providerPerMinute === 8)).toBe(true);
  });
});
