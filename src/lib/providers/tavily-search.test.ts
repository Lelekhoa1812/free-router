import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyTavilyError, mapTavilyResults, probeTavilyCredential, searchTavily, tavilySearchBody } from "@/lib/providers/tavily-search";
import type { SearchRequest } from "@/lib/search-requests";

const base: SearchRequest = { model: "tavily/search", query: "rust async", numResults: 3, contents: "highlights" };
function respond(body: unknown, init: ResponseInit = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init }));
}
afterEach(() => vi.restoreAllMocks());

describe("Tavily request body", () => {
  it("asks for basic depth (one credit) and maps domains and ISO dates to day strings", () => {
    expect(tavilySearchBody({ ...base, includeDomains: ["docs.rs"], startPublishedDate: "2026-01-01T00:00:00.000Z", endPublishedDate: "2026-06-30T00:00:00.000Z" })).toEqual({
      query: "rust async", search_depth: "basic", topic: "general", max_results: 3, include_favicon: true, include_published_date: true, include_usage: true,
      include_domains: ["docs.rs"], start_date: "2026-01-01", end_date: "2026-06-30",
    });
    expect(tavilySearchBody({ ...base, contents: "text" }).include_raw_content).toBe("text");
    expect(tavilySearchBody({ ...base, excludeDomains: ["x.com"] })).toMatchObject({ exclude_domains: ["x.com"] });
    expect(tavilySearchBody(base)).not.toHaveProperty("include_raw_content");
  });
});

describe("Tavily error mapping", () => {
  it("benches a slot when the plan limit is hit (432, 433, 402) without marking it invalid", () => {
    for (const status of [402, 432, 433]) expect(classifyTavilyError(status)).toMatchObject({ status: 429, code: "upstream_quota_exhausted", failover: true, invalidCredential: false });
    expect(classifyTavilyError(432).benchSeconds).toBeGreaterThan(0);
  });

  it("marks 401 and 403 invalid, honours Retry-After on 429, fails over on 5xx and 434, and returns 400 and 422 at once", () => {
    expect(classifyTavilyError(401)).toMatchObject({ invalidCredential: true, failover: true });
    expect(classifyTavilyError(403)).toMatchObject({ invalidCredential: true, failover: true });
    expect(classifyTavilyError(429, "7")).toMatchObject({ status: 429, code: "rate_limit_exceeded", retryAfter: 7, benchSeconds: 7, failover: true });
    expect(classifyTavilyError(429).retryAfter).toBe(10);
    expect(classifyTavilyError(500)).toMatchObject({ status: 503, failover: true });
    expect(classifyTavilyError(434)).toMatchObject({ status: 503, failover: true });
    expect(classifyTavilyError(504)).toMatchObject({ status: 504, failover: true });
    expect(classifyTavilyError(400)).toMatchObject({ status: 400, code: "invalid_request", failover: false });
    expect(classifyTavilyError(422)).toMatchObject({ status: 400, failover: false });
  });
});

describe("Tavily search call", () => {
  const body = {
    query: "rust async",
    results: [
      { title: "Tokio", url: "https://docs.rs/tokio", content: "An async runtime.", score: 0.8, raw_content: "Full page text", published_date: "Tue, 08 Dec 2026 07:39:57 GMT", favicon: "https://docs.rs/favicon.ico" },
      { title: "bad", url: "javascript:alert(1)", content: "x" },
      { title: "No date", url: "https://example.com/x", content: "snippet", published_date: "not a date", favicon: "data:x" },
    ],
    response_time: 1.67,
    usage: { credits: 1 },
    request_id: "req-1",
  };

  it("sends the key as a Bearer token and maps snippets, dates (RFC 1123 to ISO), credits and time, dropping unsafe URLs", async () => {
    const spy = respond(body);
    const value = await searchTavily({ request: base, apiKey: "tvly-k", signal: AbortSignal.timeout(5_000) });
    const init = spy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tvly-k");
    expect(spy.mock.calls[0][0]).toBe("https://api.tavily.com/search");
    expect(value.results).toHaveLength(2);
    expect(value.results[0]).toEqual({ title: "Tokio", url: "https://docs.rs/tokio", publishedDate: "2026-12-08T07:39:57.000Z", author: null, favicon: "https://docs.rs/favicon.ico", highlights: ["An async runtime."] });
    expect(value.results[1]).toMatchObject({ publishedDate: null, favicon: null });
    expect(value).toMatchObject({ costUsd: null, credits: 1, searchTimeMs: 1_670, requestId: "req-1" });
  });

  it("returns page text for contents text, falling back to the snippet, and links only for none", async () => {
    respond(body);
    const text = await searchTavily({ request: { ...base, contents: "text" }, apiKey: "k", signal: AbortSignal.timeout(5_000) });
    expect(text.results[0].text).toBe("Full page text");
    expect(text.results[1].text).toBe("snippet");
    const none = await searchTavily({ request: { ...base, contents: "none" }, apiKey: "k", signal: AbortSignal.timeout(5_000) });
    expect(none.results[0]).not.toHaveProperty("text");
    expect(none.results[0]).not.toHaveProperty("highlights");
  });

  it("throws the classified error on a failure, an unreadable-response error on a bad body, and a failover error on a network failure", async () => {
    respond({ detail: { error: "Unauthorized: missing or invalid API key." } }, { status: 401 });
    await expect(searchTavily({ request: base, apiKey: "bad", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ invalidCredential: true });
    vi.restoreAllMocks();
    respond({ nothing: true });
    await expect(searchTavily({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ code: "invalid_upstream_response" });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(searchTavily({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ status: 503, failover: true, benchSeconds: 30 });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await expect(searchTavily({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("maps results without usage to null credits", () => {
    expect(mapTavilyResults({ results: [] }, "highlights")).toMatchObject({ results: [], credits: null, searchTimeMs: null });
  });

  it("probes a key on the credit-free usage endpoint", async () => {
    const spy = respond({ key: { usage: 1 } });
    expect(await probeTavilyCredential("tvly-k")).toMatchObject({ status: 200, ok: true });
    expect(spy.mock.calls[0][0]).toBe("https://api.tavily.com/usage");
    vi.restoreAllMocks();
    respond({ detail: { error: "Unauthorized" } }, { status: 401 });
    expect(await probeTavilyCredential("bad")).toMatchObject({ status: 401, ok: false });
    vi.restoreAllMocks();
    respond({}, { status: 429 });
    expect(await probeTavilyCredential("k")).toMatchObject({ status: 429, ok: false });
  });
});
