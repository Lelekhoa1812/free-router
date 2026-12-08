import { describe, expect, it, vi } from "vitest";

const LIVE_KEY = process.env.FREEROUTER_LIVE_NVIDIA_KEY;
const PAGE_SAMPLE = "https://assets.ngc.nvidia.com/products/api-catalog/nemoretriever-parse/example_1.jpg";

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

describe.skipIf(!LIVE_KEY)("POST /v1/documents/parse against NVIDIA", () => {
  it("returns the sample page text, layout tokens and usage", async () => {
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "live-client" } } });
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "nvidia", slot: 1, label: "live", fingerprint: "live-fp", secret: LIVE_KEY }]);
    const collection = { find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })), updateOne: vi.fn().mockResolvedValue({}), insertOne: vi.fn().mockResolvedValue({}) };
    mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection) });
    mocks.getRedis.mockReturnValue({ incr: vi.fn().mockResolvedValue(1) });
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "live" } });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.settleQuota.mockResolvedValue(true);

    const image = new Uint8Array(await (await fetch(PAGE_SAMPLE)).arrayBuffer());
    const form = new FormData();
    form.append("model", "nvidia/nvidia/nemotron-3.5-parse");
    form.append("max_output_tokens", "2048");
    form.append("file", new File([image], "page.jpg", { type: "image/jpeg" }));
    const response = await POST(new Request("https://freerouter.test/v1/documents/parse", { method: "POST", headers: { authorization: "Bearer sk-fr-live" }, body: form }));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.object).toBe("document.parse");
    expect(body.content).toMatch(/CUDA/);
    expect(body.content).toMatch(/Compute Capability/);
    expect(body.content).toMatch(/<x_\d/);
    expect(body.finish_reason).toBe("stop");
    expect(body.usage.output_tokens).toBeGreaterThan(0);
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "live" }, { outcome: "completed", usage: { total: body.usage.output_tokens } });
  }, 240_000);
});
