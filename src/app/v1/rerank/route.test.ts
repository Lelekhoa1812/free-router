import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(), getProviderCredentials: vi.fn(), getDb: vi.fn(),
  checkAdmission: vi.fn(), releaseAdmission: vi.fn(), getRedis: vi.fn(), reserveQuota: vi.fn(), settleQuota: vi.fn(), upstreamRerank: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: mocks.getRedis }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/providers/nvidia-retrieval", async () => {
  const actual = await vi.importActual<any>("@/lib/providers/nvidia-retrieval");
  return { ...actual, upstreamRerank: mocks.upstreamRerank };
});

import { POST } from "./route";
import { RetrievalProviderError } from "@/lib/providers/nvidia-retrieval";

const MODEL = "nvidia/nvidia/nemotron-3.5-rerank-8b";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/rerank", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: JSON.stringify(body) });
}

const valid = { model: MODEL, query: "capital of France", documents: ["Paris is the capital.", "Bananas are yellow."] };

describe("POST /v1/rerank", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "nvidia", slot: 1, label: "one", fingerprint: "fp1", secret: "secret1" }]);
    const collection = { find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })), updateOne: vi.fn().mockResolvedValue({}), insertOne: vi.fn().mockResolvedValue({}) };
    mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection) });
    mocks.getRedis.mockReturnValue({ incr: vi.fn().mockResolvedValue(1) });
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "r" } });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.settleQuota.mockResolvedValue(true);
    mocks.upstreamRerank.mockResolvedValue({ object: "list", model: MODEL, results: [{ index: 0, relevance_score: 0.9 }], usage: { total_tokens: 30 } });
  });

  it("authenticates with the rerank scope and returns a Cohere-style list", async () => {
    const response = await POST(request(valid));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-freerouter-resolved-model")).toBe(MODEL);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "rerank", MODEL);
    expect(await response.json()).toEqual({ object: "list", model: MODEL, results: [{ index: 0, relevance_score: 0.9 }], usage: { total_tokens: 30 } });
    expect(mocks.upstreamRerank).toHaveBeenCalledWith(expect.objectContaining({ upstream: "nvidia/nemotron-3.5-rerank-8b" }), { secret: "secret1" }, expect.objectContaining({ truncate: "NONE", return_documents: false }), expect.any(AbortSignal));
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "r" }, { outcome: "completed", usage: { total: 30 } });
    expect(mocks.releaseAdmission).toHaveBeenCalledOnce();
  });

  it("rejects unknown fields, empty queries, oversized batches and invalid top_n", async () => {
    expect((await POST(request({ ...valid, user: "x" }))).status).toBe(400);
    expect((await POST(request({ ...valid, query: "   " }))).status).toBe(400);
    expect((await POST(request({ ...valid, documents: [] }))).status).toBe(400);
    expect((await POST(request({ ...valid, documents: Array.from({ length: 101 }, () => "d") }))).status).toBe(400);
    expect((await POST(request({ ...valid, documents: ["ok", ""] }))).status).toBe(400);
    expect((await POST(request({ ...valid, top_n: 3 }))).status).toBe(400);
    expect((await POST(request({ ...valid, top_n: 0 }))).status).toBe(400);
    expect((await POST(request({ ...valid, truncate: "START" }))).status).toBe(400);
    expect((await POST(request({ ...valid, return_documents: "yes" }))).status).toBe(400);
    expect(mocks.upstreamRerank).not.toHaveBeenCalled();
  });

  it("rejects a passage over the pair window with truncate NONE and trims it with END", async () => {
    const long = "w".repeat(120_000);
    const rejected = await POST(request({ ...valid, documents: [long] }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ error: { code: "input_too_large", param: "documents" } });
    expect(mocks.upstreamRerank).not.toHaveBeenCalled();

    const trimmed = await POST(request({ ...valid, documents: [long], truncate: "END" }));
    expect(trimmed.status).toBe(200);
    const sent = mocks.upstreamRerank.mock.calls[0][2];
    expect(sent.documents[0].length).toBeLessThan(long.length);
    expect(sent.documents[0].length + valid.query.length).toBeLessThanOrEqual(10240 * 3.2);
  });

  it("rejects aliases and unknown models before any provider call", async () => {
    expect((await POST(request({ ...valid, model: "fr-auto" }))).status).toBe(404);
    expect((await POST(request({ ...valid, model: "nvidia/nvidia/unknown-rerank" }))).status).toBe(404);
    expect(mocks.upstreamRerank).not.toHaveBeenCalled();
  });

  it("returns a scope error without reaching a provider", async () => {
    mocks.authenticateClient.mockResolvedValue({ error: "insufficient_scope" });
    const response = await POST(request(valid));
    expect(response.status).toBe(403);
    expect(mocks.upstreamRerank).not.toHaveBeenCalled();
  });

  it("returns a quota denial as 429 without calling the provider", async () => {
    mocks.reserveQuota.mockResolvedValue({ allowed: false, retryAfterMs: 12_000 });
    const response = await POST(request(valid));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("12");
    expect(mocks.upstreamRerank).not.toHaveBeenCalled();
    expect(mocks.releaseAdmission).toHaveBeenCalledOnce();
  });

  it("fails over after a rate limit and settles each attempt", async () => {
    mocks.getProviderCredentials.mockResolvedValue([
      { provider: "nvidia", slot: 1, label: "one", fingerprint: "fp1", secret: "secret1" },
      { provider: "nvidia", slot: 2, label: "two", fingerprint: "fp2", secret: "secret2" },
    ]);
    mocks.upstreamRerank.mockRejectedValueOnce(new RetrievalProviderError("limited", 429, "upstream_retrieval_error", undefined, "1"));
    const response = await POST(request(valid));
    expect(response.status).toBe(200);
    expect(mocks.upstreamRerank).toHaveBeenCalledTimes(2);
    expect(mocks.settleQuota).toHaveBeenCalledTimes(2);
    expect(mocks.settleQuota.mock.calls[0][1]).toEqual({ outcome: "failed", usage: undefined });
  });

  it("maps a provider 400 to a client error without retrying other credentials", async () => {
    mocks.getProviderCredentials.mockResolvedValue([
      { provider: "nvidia", slot: 1, label: "one", fingerprint: "fp1", secret: "secret1" },
      { provider: "nvidia", slot: 2, label: "two", fingerprint: "fp2", secret: "secret2" },
    ]);
    mocks.upstreamRerank.mockRejectedValueOnce(new RetrievalProviderError("bad", 400, "upstream_retrieval_error"));
    const response = await POST(request(valid));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_retrieval_request" } });
    expect(mocks.upstreamRerank).toHaveBeenCalledTimes(1);
  });

  it("invalidates a credential rejected with 401 and reports no healthy credential when none remain", async () => {
    mocks.upstreamRerank.mockRejectedValueOnce(new RetrievalProviderError("unauthorized", 401, "upstream_retrieval_error"));
    const response = await POST(request(valid));
    expect(response.status).toBe(503);
    expect(mocks.upstreamRerank).toHaveBeenCalledTimes(1);
  });
});
