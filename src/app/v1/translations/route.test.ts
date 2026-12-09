import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  requestLibreTranslation: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/libre-translate", () => ({ requestLibreTranslation: mocks.requestLibreTranslation }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/translations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/translations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.requestLibreTranslation.mockResolvedValue({ translatedText: "Bonjour le monde" });
  });

  it("authenticates with translation scope and returns translated text", async () => {
    const res = await POST(request({ q: "Hello world", target: "fr" }));
    expect(res.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "translation");
    expect(await res.json()).toEqual({ translatedText: "Bonjour le monde" });
  });

  it("validates missing or invalid body params", async () => {
    const res1 = await POST(request({ q: "" }));
    expect(res1.status).toBe(400);

    const res2 = await POST(request({ target: "fr" }));
    expect(res2.status).toBe(400);
  });

  it("returns auth error when key is invalid or lacks scope", async () => {
    mocks.authenticateClient.mockResolvedValue({ error: "invalid_api_key" });
    const res = await POST(request({ q: "Hello", target: "es" }));
    expect(res.status).toBe(401);
  });
});
