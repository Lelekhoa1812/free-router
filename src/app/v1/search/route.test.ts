import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchSearch: vi.fn(), readSearchResults: vi.fn(), status: "ready" as "ready" | "unavailable" }));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/search-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/search-routing"), dispatchSearch: mocks.dispatchSearch }));
vi.mock("@/lib/providers/search-reading", () => ({ readSearchResults: mocks.readSearchResults }));
vi.mock("@/lib/models/search-catalog", async () => {
  const actual = await vi.importActual<any>("@/lib/models/search-catalog");
  const byId = new Map(actual.SEARCH_MODELS.map((model: any) => [model.id, new Proxy(model, { get: (target, key) => key === "status" ? mocks.status : target[key] })]));
  return { ...actual, SEARCH_MODEL_BY_ID: byId };
});

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/search", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const value = { results: [{ title: "Tokio", url: "https://docs.rs/tokio", publishedDate: null, author: null, favicon: null, highlights: ["async"] }], costUsd: 0.007, searchTimeMs: 400 };

describe("POST /v1/search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status = "ready";
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" }, scopes: ["search", "extract"] } });
    mocks.dispatchSearch.mockResolvedValue({ ok: true, value });
  });

  it("authenticates with the search scope, passes the validated request and returns snake_case results", async () => {
    const response = await POST(request({ query: " tokio ", num_results: 3, include_domains: ["https://Docs.rs"] }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("exa/search");
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "search", "exa/search");
    expect(mocks.dispatchSearch.mock.calls[0][0].request).toEqual({ model: "exa/search", query: "tokio", numResults: 3, includeDomains: ["docs.rs"], contents: "highlights" });
    expect(await response.json()).toMatchObject({ object: "search", model: "exa/search", data: [{ index: 0, url: "https://docs.rs/tokio", highlights: ["async"] }], usage: { cost_usd: 0.007, search_time_ms: 400 } });
  });

  it("serves the named Tavily and Firecrawl models through the same route and reports credits", async () => {
    mocks.dispatchSearch.mockResolvedValue({ ok: true, value: { ...value, costUsd: null, credits: 2 } });
    for (const id of ["tavily/search", "firecrawl/search"]) {
      const response = await POST(request({ model: id, query: "tokio" }));
      expect(response.status).toBe(200);
      expect(response.headers.get("x-freerouter-resolved-model")).toBe(id);
      expect(mocks.authenticateClient).toHaveBeenLastCalledWith(expect.any(Request), "search", id);
      expect(mocks.dispatchSearch.mock.calls.at(-1)![0].model.provider).toBe(id.split("/")[0]);
      expect(await response.json()).toMatchObject({ model: id, usage: { cost_usd: null, credits: 2 } });
    }
  });

  it("reads the top result pages when read_results is set and reports pages_read", async () => {
    mocks.readSearchResults.mockResolvedValue([{ index: 0, page: { final_url: "https://docs.rs/tokio", title: "Tokio", content: "# Tokio", truncated: false } }]);
    const response = await POST(request({ query: "tokio", read_results: 1, read_max_chars: 2_000 }));
    expect(response.status).toBe(200);
    expect(mocks.readSearchResults).toHaveBeenCalledWith(expect.objectContaining({ clientId: "client-1", count: 1, maxChars: 2_000 }));
    expect(await response.json()).toMatchObject({ data: [{ index: 0, page: { content: "# Tokio" } }], usage: { pages_read: 1 } });
  });

  it("refuses result reading for a key without the extract scope, and skips reading when not asked", async () => {
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" }, scopes: ["search"] } });
    const refused = await POST(request({ query: "tokio", read_results: 2 }));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "insufficient_scope", param: "read_results" } });
    expect(mocks.dispatchSearch).not.toHaveBeenCalled();
    expect((await POST(request({ query: "tokio" }))).status).toBe(200);
    expect(mocks.readSearchResults).not.toHaveBeenCalled();
  });

  it("refuses bad bodies before any provider call", async () => {
    expect((await POST(request({ query: "" }))).status).toBe(400);
    expect((await POST(request({ query: "q", num_results: 11 }))).status).toBe(400);
    expect((await POST(request({ query: "q", include_domains: ["a.com"], exclude_domains: ["b.com"] }))).status).toBe(400);
    expect(mocks.dispatchSearch).not.toHaveBeenCalled();
  });

  it("returns model_not_found while exa/search is not enabled, after authentication", async () => {
    mocks.status = "unavailable";
    const response = await POST(request({ query: "q" }));
    expect(response.status).toBe(404);
    expect(mocks.authenticateClient).toHaveBeenCalledOnce();
    expect(mocks.dispatchSearch).not.toHaveBeenCalled();
  });

  it("maps invalid keys to 401 and passes dispatcher failures through", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    expect((await POST(request({ query: "q" }))).status).toBe(401);
    mocks.dispatchSearch.mockResolvedValue({ ok: false, response: Response.json({ error: { code: "model_unavailable" } }, { status: 503 }) });
    expect((await POST(request({ query: "q" }))).status).toBe(503);
  });
});
