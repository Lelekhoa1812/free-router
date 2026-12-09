import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchMyMemoryTranslation: vi.fn() }));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/translation-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/translation-routing"), dispatchMyMemoryTranslation: mocks.dispatchMyMemoryTranslation }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/translations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /v1/translations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.dispatchMyMemoryTranslation.mockResolvedValue({ ok: true, results: [{ text: "Bonjour", match: 1, characters: 5 }] });
  });

  it("authenticates with the translation scope, normalises languages and returns the translations", async () => {
    const response = await POST(request({ model: "mymemory/translate", input: "Hello", source: "EN", target: "fr" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("mymemory/translate");
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "translation", "mymemory/translate");
    expect(mocks.dispatchMyMemoryTranslation).toHaveBeenCalledWith(expect.objectContaining({ clientId: "client-1", inputs: ["Hello"], source: "en", target: "fr" }));
    const body = await response.json();
    expect(body.id).toMatch(/^fr_/);
    expect(body).toMatchObject({ object: "list", model: "mymemory/translate", source: "en", target: "fr", data: [{ object: "translation", index: 0, text: "Bonjour", match: 1 }], usage: { characters: 5 } });
  });

  it("refuses bad bodies before authentication or any provider call", async () => {
    expect((await POST(request({ input: "Hello", source: "en", target: "en" }))).status).toBe(400);
    expect((await POST(request({ input: "a".repeat(501), source: "en", target: "fr" }))).status).toBe(400);
    expect((await POST(request("{not json"))).status).toBe(400);
    expect(mocks.authenticateClient).not.toHaveBeenCalled();
    expect(mocks.dispatchMyMemoryTranslation).not.toHaveBeenCalled();
  });

  it("authenticates before revealing that an alias or unknown model does not exist", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    expect((await POST(request({ model: "fr-auto", input: "Hello", source: "en", target: "fr" }))).status).toBe(401);
    const response = await POST(request({ model: "fr-auto", input: "Hello", source: "en", target: "fr" }));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "model_not_found" } });
    expect(mocks.dispatchMyMemoryTranslation).not.toHaveBeenCalled();
  });

  it("maps a missing scope to 403 and passes the dispatcher's quota response through", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "insufficient_scope" });
    expect((await POST(request({ input: "Hello", source: "en", target: "fr" }))).status).toBe(403);
    mocks.dispatchMyMemoryTranslation.mockResolvedValue({ ok: false, response: Response.json({ error: { code: "provider_quota_exhausted" } }, { status: 429, headers: { "retry-after": "600" } }) });
    const response = await POST(request({ input: "Hello", source: "en", target: "fr" }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("600");
  });
});
