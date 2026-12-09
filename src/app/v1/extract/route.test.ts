import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchJinaExtract: vi.fn() }));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/extract-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/extract-routing"), dispatchJinaExtract: mocks.dispatchJinaExtract }));

import { POST } from "./route";

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://freerouter.test/v1/extract", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const page = { url: "https://example.com/", finalUrl: "https://example.com/", title: "Example Domain", description: "", content: "# Example Domain", truncated: false };

describe("POST /v1/extract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.dispatchJinaExtract.mockResolvedValue({ ok: true, page });
  });

  it("authenticates with the extract scope, reads the normalised URL and returns the page", async () => {
    const response = await POST(request({ url: " https://example.com " }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("jina/reader");
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "extract", "jina/reader");
    expect(mocks.dispatchJinaExtract).toHaveBeenCalledWith(expect.objectContaining({ clientId: "client-1", url: "https://example.com/" }));
    expect(await response.json()).toMatchObject({ object: "extract", model: "jina/reader", title: "Example Domain", content: "# Example Domain", truncated: false });
  });

  it("refuses private addresses and malformed bodies before any provider call", async () => {
    expect((await POST(request({ url: "http://127.0.0.1/admin" }))).status).toBe(400);
    expect((await POST(request({ url: "https://example.com", extra: 1 }))).status).toBe(400);
    expect((await POST(request("{not json"))).status).toBe(400);
    expect(mocks.dispatchJinaExtract).not.toHaveBeenCalled();
  });

  it("returns model_not_found for aliases and unknown extract models", async () => {
    const response = await POST(request({ url: "https://example.com", model: "fr-auto" }));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "model_not_found" } });
    expect(mocks.dispatchJinaExtract).not.toHaveBeenCalled();
  });

  it("maps invalid keys to 401 and missing scopes to 403 without a provider call", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    expect((await POST(request({ url: "https://example.com" }))).status).toBe(401);
    mocks.authenticateClient.mockResolvedValueOnce({ error: "insufficient_scope" });
    expect((await POST(request({ url: "https://example.com" }))).status).toBe(403);
    expect(mocks.dispatchJinaExtract).not.toHaveBeenCalled();
  });

  it("returns the dispatcher's rate-limit response unchanged", async () => {
    const limited = Response.json({ error: { code: "rate_limit_exceeded" } }, { status: 429, headers: { "retry-after": "9" } });
    mocks.dispatchJinaExtract.mockResolvedValue({ ok: false, response: limited });
    const response = await POST(request({ url: "https://example.com" }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("9");
  });
});
