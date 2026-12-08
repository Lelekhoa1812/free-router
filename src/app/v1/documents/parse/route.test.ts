import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(), getProviderCredentials: vi.fn(), getDb: vi.fn(),
  checkAdmission: vi.fn(), releaseAdmission: vi.fn(), getRedis: vi.fn(), reserveQuota: vi.fn(), settleQuota: vi.fn(), upstreamParse: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: mocks.getRedis }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/providers/nvidia-retrieval", async () => {
  const actual = await vi.importActual<any>("@/lib/providers/nvidia-retrieval");
  return { ...actual, upstreamParse: mocks.upstreamParse };
});

import { POST } from "./route";
import { RetrievalProviderError } from "@/lib/providers/nvidia-retrieval";

const MODEL = "nvidia/nvidia/nemotron-3.5-parse";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function multipart(fields: Record<string, string | Uint8Array | undefined>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (value instanceof Uint8Array) form.append(key, new File([value as BlobPart], "page.png", { type: "image/png" }));
    else form.append(key, value);
  }
  return new Request("https://freerouter.test/v1/documents/parse", { method: "POST", headers: { authorization: "Bearer sk-fr-test", ...headers }, body: form });
}

describe("POST /v1/documents/parse", () => {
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
    mocks.upstreamParse.mockResolvedValue({ object: "document.parse", model: MODEL, content: "# Page", finish_reason: "stop", usage: { output_tokens: 7 } });
  });

  it("parses a PNG page with the documents scope and returns the provider envelope", async () => {
    const response = await POST(multipart({ model: MODEL, file: PNG, max_output_tokens: "2048" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "documents", MODEL);
    expect(await response.json()).toEqual({ object: "document.parse", model: MODEL, content: "# Page", finish_reason: "stop", usage: { output_tokens: 7 } });
    expect(mocks.upstreamParse).toHaveBeenCalledWith(expect.objectContaining({ upstream: "nvidia/nemotron-3.5-parse" }), { secret: "secret1" }, expect.objectContaining({ mime: "image/png", maxOutputTokens: 2048 }), expect.any(AbortSignal));
    expect(mocks.reserveQuota).toHaveBeenCalledWith(expect.objectContaining({ estimate: 2048 }));
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "r" }, { outcome: "completed", usage: { total: 7 } });
  });

  it("defaults max_output_tokens to the parser's documented ceiling", async () => {
    await POST(multipart({ model: MODEL, file: PNG }));
    expect(mocks.upstreamParse).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ maxOutputTokens: 9000 }), expect.anything());
  });

  it("rejects non-multipart bodies, unknown fields and invalid token budgets", async () => {
    const json = await POST(new Request("https://freerouter.test/v1/documents/parse", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(json.status).toBe(415);
    expect((await POST(multipart({ model: MODEL, file: PNG, prompt: "x" }))).status).toBe(400);
    expect((await POST(multipart({ model: MODEL, file: PNG, max_output_tokens: "0" }))).status).toBe(400);
    expect((await POST(multipart({ model: MODEL, file: PNG, max_output_tokens: "9001" }))).status).toBe(400);
    expect((await POST(multipart({ model: MODEL }))).status).toBe(400);
    expect(mocks.upstreamParse).not.toHaveBeenCalled();
  });

  it("rejects files that are not PNG or JPEG by their bytes, whatever the declared type", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 not an image");
    const response = await POST(multipart({ model: MODEL, file: pdf }));
    expect(response.status).toBe(415);
    expect(mocks.upstreamParse).not.toHaveBeenCalled();
  });

  it("rejects bodies over 4 MiB before parsing them", async () => {
    const response = await POST(multipart({ model: MODEL, file: PNG }, { "content-length": String(5 * 1024 * 1024) }));
    expect(response.status).toBe(413);
    expect(mocks.upstreamParse).not.toHaveBeenCalled();
  });

  it("returns 413 when the provider reports the document is too large", async () => {
    mocks.upstreamParse.mockRejectedValueOnce(new RetrievalProviderError("too big", 413, "upstream_retrieval_error"));
    const response = await POST(multipart({ model: MODEL, file: PNG }));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "request_too_large" } });
  });

  it("returns a scope error without reaching a provider", async () => {
    mocks.authenticateClient.mockResolvedValue({ error: "insufficient_scope" });
    expect((await POST(multipart({ model: MODEL, file: PNG }))).status).toBe(403);
    expect(mocks.upstreamParse).not.toHaveBeenCalled();
  });
});
