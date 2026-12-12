import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchJinaReader: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  reserveQuota: vi.fn(),
  settleQuota: vi.fn(),
  inserts: [] as any[],
}));

vi.mock("@/lib/providers/jina-reader", async () => ({ ...await vi.importActual<any>("@/lib/providers/jina-reader"), fetchJinaReader: mocks.fetchJinaReader }));
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/db", () => ({ getDb: async () => ({ collection: () => ({ insertOne: async (doc: any) => { mocks.inserts.push(doc); return {}; } }) }) }));

import { dispatchJinaExtract, extractPayload } from "@/lib/providers/extract-routing";
import { ExtractProviderError } from "@/lib/providers/jina-reader";

const page = { url: "https://example.com", finalUrl: "https://example.com/", title: "Example", description: "", content: "Body", truncated: false, tokens: 28 };
const run = (extra: { signal?: AbortSignal; deadlineAt?: number } = {}) => dispatchJinaExtract({ requestId: "fr_x", clientId: "k1", url: "https://example.com", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inserts = [];
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "q" } });
  mocks.settleQuota.mockResolvedValue(true);
  mocks.fetchJinaReader.mockResolvedValue(page);
});

describe("keyless extract dispatch", () => {
  it("admits under Reader's keyless limits, settles Reader's token count and records latency from the start", async () => {
    const before = Date.now();
    const result = await run();
    expect(result.ok).toBe(true);
    expect(mocks.checkAdmission.mock.calls[0][2]).toEqual({ providerPerMinute: 20, bindingPerMinute: 20, providerConcurrency: 4 });
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "q" }, { outcome: "completed", usage: { total: 28 } });
    expect(mocks.releaseAdmission).toHaveBeenCalledOnce();
    const record = mocks.inserts.at(-1);
    expect(record).toMatchObject({ status: "completed", provider: "jina", protocol: "extract", usage: { total: 28 } });
    expect(record.latencyMs).toBeGreaterThanOrEqual(0);
    expect(record.createdAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("gives the Reader call only the time left before the route's deadline", async () => {
    await run({ deadlineAt: Date.now() + 5_000 });
    const signal = mocks.fetchJinaReader.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);
  });

  it("returns 504 without calling Reader when the deadline has nearly passed, and still releases the lease", async () => {
    const result = await run({ deadlineAt: Date.now() + 500 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(504);
    expect(mocks.fetchJinaReader).not.toHaveBeenCalled();
    expect(mocks.releaseAdmission).toHaveBeenCalledOnce();
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "q" }, { outcome: "failed", usage: undefined });
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "failed", upstreamStatus: 504 });
  });

  it("does not record a request refused by admission or quota", async () => {
    mocks.checkAdmission.mockResolvedValueOnce({ allowed: false, retryAfter: 2 });
    const busy = await run();
    expect(busy.ok).toBe(false);
    if (!busy.ok) expect(busy.response.status).toBe(429);
    mocks.reserveQuota.mockResolvedValueOnce({ allowed: false, retryAfterMs: 9_000 });
    const quota = await run();
    if (!quota.ok) expect(quota.response.headers.get("retry-after")).toBe("9");
    expect(mocks.inserts).toEqual([]);
  });

  it("reports a Redis or quota failure as dependency_unavailable", async () => {
    mocks.checkAdmission.mockRejectedValueOnce(new Error("redis down"));
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      expect((await result.response.json()).error.code).toBe("dependency_unavailable");
    }
  });

  it("returns a target page error against the url parameter and records it", async () => {
    mocks.fetchJinaReader.mockRejectedValueOnce(new ExtractProviderError(422, "target_http_error", "The page returned HTTP 404."));
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(422);
      expect((await result.response.json()).error).toMatchObject({ code: "target_http_error", param: "url" });
    }
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "failed", upstreamStatus: 422 });
  });

  it("answers 499 and records a cancellation when the caller disconnects", async () => {
    const controller = new AbortController();
    mocks.fetchJinaReader.mockImplementationOnce(async () => { controller.abort(); throw new DOMException("aborted", "AbortError"); });
    const result = await run({ signal: controller.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(499);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "cancelled" });
  });
});

describe("extract payload", () => {
  it("adds published_time and warning only when Reader sent them", () => {
    expect(extractPayload(page)).toEqual({ url: "https://example.com", final_url: "https://example.com/", title: "Example", description: "", content: "Body", truncated: false });
    expect(extractPayload({ ...page, warning: "cached", publishedTime: "Tue" })).toMatchObject({ warning: "cached", published_time: "Tue" });
  });
});
