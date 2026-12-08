import { describe, expect, it, vi } from "vitest";

const LIVE_KEY = process.env.FREEROUTER_LIVE_NVIDIA_KEY;
const PAGE_SAMPLE = "https://assets.ngc.nvidia.com/products/api-catalog/nemoretriever-parse/example_1.jpg";

const mocks = vi.hoisted(() => ({
  getAdminSession: vi.fn(), getProviderCredentials: vi.fn(), getDb: vi.fn(), checkAdmission: vi.fn(), releaseAdmission: vi.fn(), getRedis: vi.fn(), reserveQuota: vi.fn(), settleQuota: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: mocks.getRedis }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));

import { POST as rerankPost } from "./rerank/route";
import { POST as documentsPost } from "./documents/route";

function setup() {
  mocks.getAdminSession.mockResolvedValue({ email: "admin@example.com" });
  mocks.getProviderCredentials.mockResolvedValue([{ provider: "nvidia", slot: 1, label: "live", fingerprint: "live-fp", secret: LIVE_KEY }]);
  const collection = { find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })), updateOne: vi.fn().mockResolvedValue({}), insertOne: vi.fn().mockResolvedValue({}) };
  mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection) });
  mocks.getRedis.mockReturnValue({ incr: vi.fn().mockResolvedValue(1) });
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "live" } });
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.settleQuota.mockResolvedValue(true);
}

const ORIGIN = "https://freerouter.test";

describe.skipIf(!LIVE_KEY)("admin playground retrieval against NVIDIA", () => {
  it("ranks passages through the Playground rerank route", async () => {
    setup();
    const response = await rerankPost(new Request(`${ORIGIN}/api/admin/playground/rerank`, {
      method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ model: "nvidia/nvidia/nemotron-3.5-rerank-8b", query: "What is the capital of France?", documents: ["Bananas are yellow.", "Paris is the capital of France.", "Lyon is a city."], return_documents: true }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results[0].index).toBe(1);
    expect(body.results[0].document.text).toBe("Paris is the capital of France.");
    expect(body.request_id).toMatch(/^fr_/);
  }, 180_000);

  it("parses a page through the Playground documents route", async () => {
    setup();
    const image = new Uint8Array(await (await fetch(PAGE_SAMPLE)).arrayBuffer());
    const form = new FormData();
    form.append("model", "nvidia/nvidia/nemotron-3.5-parse");
    form.append("file", new File([image], "page.jpg", { type: "image/jpeg" }));
    const response = await documentsPost(new Request(`${ORIGIN}/api/admin/playground/documents`, { method: "POST", headers: { origin: ORIGIN }, body: form }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.content).toMatch(/Compute Capability/);
    expect(body.finish_reason).toBe("stop");
  }, 240_000);
});
