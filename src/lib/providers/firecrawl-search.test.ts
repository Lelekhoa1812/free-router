import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyFirecrawlError, firecrawlSearchBody, mapFirecrawlResults, probeFirecrawlCredential, searchFirecrawl, validateFirecrawlRequest } from "@/lib/providers/firecrawl-search";
import type { SearchRequest } from "@/lib/search-requests";

const base: SearchRequest = { model: "firecrawl/search", query: "rust async", numResults: 3, contents: "highlights" };
function respond(body: unknown, init: ResponseInit = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init }));
}
afterEach(() => vi.restoreAllMocks());

describe("Firecrawl request body", () => {
  it("asks for the web source with at most ten results and never for Firecrawl's long markdown excerpt", () => {
    expect(firecrawlSearchBody(base)).toEqual({ query: "rust async", limit: 3, sources: ["web"], highlights: false });
    expect(firecrawlSearchBody({ ...base, contents: "none" }).highlights).toBe(false);
    expect(firecrawlSearchBody({ ...base, numResults: 10 }).limit).toBe(10);
  });

  it("maps one domain list and ISO dates to Firecrawl's MM/DD/YYYY custom range, with either bound alone", () => {
    expect(firecrawlSearchBody({ ...base, includeDomains: ["docs.rs"] })).toMatchObject({ includeDomains: ["docs.rs"] });
    expect(firecrawlSearchBody({ ...base, excludeDomains: ["x.com"] })).toMatchObject({ excludeDomains: ["x.com"] });
    expect(firecrawlSearchBody({ ...base, startPublishedDate: "2026-01-05T00:00:00.000Z", endPublishedDate: "2026-06-30T00:00:00.000Z" }).tbs).toBe("cdr:1,cd_min:01/05/2026,cd_max:06/30/2026");
    expect(firecrawlSearchBody({ ...base, startPublishedDate: "2026-11-01T00:00:00.000Z" }).tbs).toBe("cdr:1,cd_min:11/01/2026");
    expect(firecrawlSearchBody({ ...base, endPublishedDate: "2026-11-01T00:00:00.000Z" }).tbs).toBe("cdr:1,cd_max:11/01/2026");
    expect(firecrawlSearchBody(base)).not.toHaveProperty("tbs");
  });

  it("refuses page text and over-long queries before any call", () => {
    expect(validateFirecrawlRequest({ ...base, contents: "text" })).toMatchObject({ status: 400, code: "unsupported_parameter", param: "contents", failover: false });
    expect(validateFirecrawlRequest({ ...base, query: "x".repeat(501) })).toMatchObject({ status: 400, code: "invalid_query", param: "query" });
    expect(validateFirecrawlRequest(base)).toBeNull();
  });
});

describe("Firecrawl error mapping", () => {
  it("benches a slot on 402 (free credits spent) without marking it invalid", () => {
    expect(classifyFirecrawlError(402)).toMatchObject({ status: 429, code: "upstream_quota_exhausted", failover: true, invalidCredential: false });
    expect(classifyFirecrawlError(402).benchSeconds).toBeGreaterThan(0);
  });

  it("marks 401 and 403 invalid, honours Retry-After on 429, fails over on timeouts and 5xx, and returns 400 at once", () => {
    expect(classifyFirecrawlError(401)).toMatchObject({ invalidCredential: true, failover: true });
    expect(classifyFirecrawlError(403)).toMatchObject({ invalidCredential: true, failover: true });
    expect(classifyFirecrawlError(429, "9")).toMatchObject({ status: 429, code: "rate_limit_exceeded", retryAfter: 9, failover: true });
    expect(classifyFirecrawlError(408)).toMatchObject({ status: 504, failover: true });
    expect(classifyFirecrawlError(503)).toMatchObject({ status: 503, failover: true });
    expect(classifyFirecrawlError(400)).toMatchObject({ status: 400, code: "invalid_request", failover: false });
  });
});

describe("Firecrawl search call", () => {
  const body = {
    success: true,
    data: { web: [
      { url: "https://docs.rs/tokio", title: "tokio - Rust", description: "# Crate tokio\nA runtime for reliable network applications.", position: 1 },
      { url: "javascript:alert(1)", title: "bad", description: "x", position: 2 },
      { url: "https://example.com/x", title: "", description: "", position: 3 },
    ] },
    id: "job-1",
    creditsUsed: 2,
  };

  it("sends the key as a Bearer token and maps excerpts, credits and the job id, dropping unsafe URLs", async () => {
    const spy = respond(body);
    const value = await searchFirecrawl({ request: base, apiKey: "fc-k", signal: AbortSignal.timeout(5_000) });
    const init = spy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer fc-k");
    expect(spy.mock.calls[0][0]).toBe("https://api.firecrawl.dev/v2/search");
    expect(value.results).toHaveLength(2);
    expect(value.results[0]).toEqual({ title: "tokio - Rust", url: "https://docs.rs/tokio", publishedDate: null, author: null, favicon: null, highlights: ["# Crate tokio\nA runtime for reliable network applications."] });
    expect(value.results[1]).toMatchObject({ title: null, highlights: [] });
    expect(value).toMatchObject({ costUsd: null, credits: 2, searchTimeMs: null, requestId: "job-1" });
  });

  it("caps long excerpts and omits them for links only", () => {
    const long = { success: true, data: { web: [{ url: "https://a.com/", title: "A", description: "y".repeat(5_000) }] }, creditsUsed: 2 };
    expect(mapFirecrawlResults(long, "highlights").results[0].highlights![0]).toHaveLength(2_000);
    expect(mapFirecrawlResults(long, "none").results[0]).not.toHaveProperty("highlights");
  });

  it("rejects page text without calling Firecrawl", async () => {
    const spy = respond(body);
    await expect(searchFirecrawl({ request: { ...base, contents: "text" }, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ code: "unsupported_parameter" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("throws the classified error on a failure, an unreadable-response error on a bad body, and a failover error on a network failure", async () => {
    respond({ success: false, error: "Unauthorized: Invalid token" }, { status: 401 });
    await expect(searchFirecrawl({ request: base, apiKey: "bad", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ invalidCredential: true });
    vi.restoreAllMocks();
    respond({ success: false });
    await expect(searchFirecrawl({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ code: "invalid_upstream_response" });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(searchFirecrawl({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ status: 503, failover: true });
  });

  it("probes a key on the credit-free usage endpoint, which a keyless call cannot pass", async () => {
    const spy = respond({ success: true, data: { remainingCredits: 1000 } });
    expect(await probeFirecrawlCredential("fc-k")).toMatchObject({ status: 200, ok: true });
    expect(spy.mock.calls[0][0]).toBe("https://api.firecrawl.dev/v2/team/credit-usage");
    vi.restoreAllMocks();
    respond({ success: false, error: "Unauthorized: Invalid token" }, { status: 401 });
    expect(await probeFirecrawlCredential("bad")).toMatchObject({ status: 401, ok: false });
  });
});
