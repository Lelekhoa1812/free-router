import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchProviderRequest: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));

import { POST } from "./route";

function request(payload: unknown) {
  return new Request("https://freerouter.test/v1/images/generations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("POST /v1/images/generations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
  });

  it("returns one base64 image through the Cloudflare pool with the slot header", async () => {
    mocks.dispatchProviderRequest.mockImplementationOnce(async (input: { protocol: string; model: { id: string; provider: string; upstream: string } }) => {
      expect(input.protocol).toBe("images.generations");
      expect(input.model).toMatchObject({ id: "cloudflare/flux-1-schnell", provider: "cloudflare", upstream: "@cf/black-forest-labs/flux-1-schnell" });
      return { ok: true, value: "aW1hZ2U=", credential: { slot: 3 }, release: vi.fn(async () => undefined) };
    });
    const response = await POST(request({ model: "cloudflare/flux-1-schnell", prompt: "a red bicycle", steps: 4 }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-account-slot")).toBe("3");
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("cloudflare/flux-1-schnell");
    const body = await response.json() as { data: Array<{ b64_json: string }> };
    expect(body.data).toEqual([{ b64_json: "aW1hZ2U=" }]);
  });

  it("rejects an unsupported parameter before any credential is used", async () => {
    const response = await POST(request({ model: "cloudflare/flux-1-schnell", prompt: "p", size: "512x512" }));
    expect(response.status).toBe(400);
    expect((await response.json() as { error: { code: string } }).error.code).toBe("unsupported_parameter");
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });

  it("returns 404 for a model that is not in the catalogue", async () => {
    const response = await POST(request({ model: "cloudflare/flux-9-future", prompt: "p" }));
    expect(response.status).toBe(404);
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });

  it("passes the upstream failure response through when dispatch fails", async () => {
    mocks.dispatchProviderRequest.mockResolvedValueOnce({ ok: false, response: new Response("busy", { status: 429 }) });
    const response = await POST(request({ model: "cloudflare/flux-2-dev", prompt: "p", size: "512x512" }));
    expect(response.status).toBe(429);
  });

  it("rejects an invalid API key without dispatching", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    const response = await POST(request({ model: "cloudflare/flux-1-schnell", prompt: "p" }));
    expect(response.status).toBe(401);
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });
});
