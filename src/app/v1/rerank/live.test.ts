import { describe, expect, it, vi } from "vitest";

const LIVE_KEY = process.env.FREEROUTER_LIVE_NVIDIA_KEY;

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(), getProviderCredentials: vi.fn(), getDb: vi.fn(),
  checkAdmission: vi.fn(), releaseAdmission: vi.fn(), getRedis: vi.fn(), reserveQuota: vi.fn(), settleQuota: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: mocks.getRedis }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));

import { POST } from "./route";

const QUERY = "What is the capital of France?";
const DOCS = [
  "Bananas are a good source of potassium and are grown in tropical climates.",
  "Paris is the capital and largest city of France, on the Seine river.",
  "The Eiffel Tower was completed in 1889 for the World Fair in Paris.",
  "Lyon is famous for its cuisine and its Roman-era history.",
];

function setup() {
  mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "live-client" } } });
  mocks.getProviderCredentials.mockResolvedValue([{ provider: "nvidia", slot: 1, label: "live", fingerprint: "live-fp", secret: LIVE_KEY }]);
  const collection = { find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })), updateOne: vi.fn().mockResolvedValue({}), insertOne: vi.fn().mockResolvedValue({}) };
  mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection) });
  mocks.getRedis.mockReturnValue({ incr: vi.fn().mockResolvedValue(1) });
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "live" } });
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.settleQuota.mockResolvedValue(true);
}

function post(body: unknown) {
  return POST(new Request("https://freerouter.test/v1/rerank", { method: "POST", headers: { authorization: "Bearer sk-fr-live", "content-type": "application/json" }, body: JSON.stringify(body) }));
}

describe.skipIf(!LIVE_KEY)("POST /v1/rerank against NVIDIA", () => {
  for (const model of ["nvidia/nvidia/nemotron-3.5-rerank-8b", "nvidia/nvidia/nemotron-3.5-rerank-1b"]) {
    it(`${model} orders Paris first and bananas last, with document text on request`, async () => {
      setup();
      const response = await post({ model, query: QUERY, documents: DOCS, return_documents: true });
      expect(response.status).toBe(200);
      const body = await response.json();
      const order = body.results.map((row: { index: number }) => row.index);
      expect(order[0]).toBe(1);
      expect(order[order.length - 1]).toBe(0);
      expect(order).toHaveLength(DOCS.length);
      expect(new Set(order).size).toBe(DOCS.length);
      const scores = body.results.map((row: { relevance_score: number }) => row.relevance_score);
      expect(scores.every((score: number) => score > 0 && score < 1)).toBe(true);
      expect(scores).toEqual([...scores].sort((a: number, b: number) => b - a));
      expect(body.results[0].document.text).toBe(DOCS[1]);
      expect(body.usage.total_tokens).toBeGreaterThan(0);
    }, 180_000);
  }

  it("applies top_n to the live ranking", async () => {
    setup();
    const response = await post({ model: "nvidia/nvidia/nemotron-3.5-rerank-8b", query: QUERY, documents: DOCS, top_n: 2 });
    const body = await response.json();
    expect(body.results.map((row: { index: number }) => row.index)).toEqual([1, 2]);
  }, 180_000);
});
