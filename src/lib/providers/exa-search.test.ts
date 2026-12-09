import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyExaError, exaSearchBody, mapExaResults, probeExaCredential, searchExa, secondsUntilNextMonthUtc } from "@/lib/providers/exa-search";
import type { SearchRequest } from "@/lib/search-requests";

const base: SearchRequest = { model: "exa/search", query: "rust async", numResults: 3, contents: "highlights" };
function respond(body: unknown, init: ResponseInit = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init }));
}
afterEach(() => vi.restoreAllMocks());

describe("Exa request body", () => {
  it("maps the gateway request to Exa's camelCase fields with type auto", () => {
    expect(exaSearchBody({ ...base, includeDomains: ["docs.rs"], startPublishedDate: "2026-01-01T00:00:00.000Z" })).toEqual({
      query: "rust async", type: "auto", numResults: 3, includeDomains: ["docs.rs"], startPublishedDate: "2026-01-01T00:00:00.000Z", contents: { highlights: true },
    });
    expect(exaSearchBody({ ...base, contents: "text" }).contents).toEqual({ text: { maxCharacters: 4_000 } });
    expect(exaSearchBody({ ...base, contents: "none" })).not.toHaveProperty("contents");
  });
});

describe("Exa error mapping", () => {
  it("branches 402 on the tag: no key is a credential problem, no credit benches the slot until next month", () => {
    expect(classifyExaError(402, { tag: "X402_PAYMENT_REQUIRED" })).toMatchObject({ status: 503, invalidCredential: true, failover: true });
    const noCredit = classifyExaError(402, { tag: "NO_MORE_CREDITS" });
    expect(noCredit).toMatchObject({ status: 429, code: "upstream_quota_exhausted", failover: true, invalidCredential: false });
    expect(noCredit.benchSeconds).toBeGreaterThan(0);
    expect(classifyExaError(402, { tag: "API_KEY_BUDGET_EXCEEDED" }).code).toBe("upstream_quota_exhausted");
  });

  it("marks 401 invalid, fails over on 429 and 5xx, and returns 400 and content refusals without failover", () => {
    expect(classifyExaError(401, { tag: "INVALID_API_KEY" })).toMatchObject({ invalidCredential: true, failover: true });
    expect(classifyExaError(429, { tag: "RATE_LIMIT_EXCEEDED" }, "7")).toMatchObject({ status: 429, retryAfter: 7, benchSeconds: 7, failover: true });
    expect(classifyExaError(503, { tag: "SERVICE_OVERLOADED" })).toMatchObject({ status: 503, failover: true });
    expect(classifyExaError(504, null)).toMatchObject({ status: 504, failover: true });
    expect(classifyExaError(400, { tag: "NUM_RESULTS_EXCEEDED" })).toMatchObject({ status: 400, param: "num_results", failover: false });
    expect(classifyExaError(403, { tag: "PROHIBITED_CONTENT" })).toMatchObject({ status: 400, code: "content_filtered", failover: false });
    expect(classifyExaError(403, { tag: "TEAM_BLOCKED" })).toMatchObject({ invalidCredential: true, failover: true });
  });

  it("computes the seconds to the 1st of next month in UTC", () => {
    expect(secondsUntilNextMonthUtc(Date.UTC(2026, 11, 31, 23, 0, 0))).toBe(3_600);
    expect(secondsUntilNextMonthUtc(Date.UTC(2026, 11, 31, 23, 59, 30))).toBe(60);
  });
});

describe("Exa search call", () => {
  it("sends the key in x-api-key and maps results, dropping unsafe URLs and absent fields", async () => {
    const spy = respond({
      requestId: "req1",
      searchTime: 812.4,
      costDollars: { total: 0.007, search: { neural: 0.007 } },
      results: [
        { id: "a", url: "https://docs.rs/tokio", title: "Tokio", publishedDate: "2026-02-01T00:00:00.000Z", highlights: ["async runtime", 3] },
        { id: "b", url: "javascript:alert(1)", title: "bad" },
        { id: "c", url: "https://example.com/x", favicon: "data:x" },
      ],
    });
    const value = await searchExa({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) });
    const init = spy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("k");
    expect(JSON.parse(String(init.body))).toMatchObject({ query: "rust async", type: "auto" });
    expect(value).toEqual({
      requestId: "req1",
      costUsd: 0.007,
      searchTimeMs: 812,
      results: [
        { title: "Tokio", url: "https://docs.rs/tokio", publishedDate: "2026-02-01T00:00:00.000Z", author: null, favicon: null, highlights: ["async runtime"] },
        { title: null, url: "https://example.com/x", publishedDate: null, author: null, favicon: null, highlights: [] },
      ],
    });
  });

  it("throws the classified error on a failure and an unreadable-response error on a bad body", async () => {
    respond({ requestId: "r", error: "Invalid API key.", tag: "INVALID_API_KEY" }, { status: 401 });
    await expect(searchExa({ request: base, apiKey: "bad", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ invalidCredential: true });
    vi.restoreAllMocks();
    respond({ requestId: "r" });
    await expect(searchExa({ request: base, apiKey: "k", signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ code: "invalid_upstream_response" });
  });

  it("turns a network failure into a failover error, but leaves timeouts and aborts as they are", async () => {
    const request: SearchRequest = { model: "exa/search", query: "q", numResults: 1, contents: "none" };
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(searchExa({ request, apiKey: "k", signal: AbortSignal.timeout(1_000) })).rejects.toMatchObject({ status: 503, code: "provider_unavailable", failover: true, benchSeconds: 30 });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await expect(searchExa({ request, apiKey: "k", signal: AbortSignal.timeout(1_000) })).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("caps page text when contents is text", () => {
    const value = mapExaResults({ results: [{ url: "https://a.example", text: "x".repeat(9_000) }] }, "text");
    expect(value.results[0].text).toHaveLength(4_000);
  });

  it("probes a key on the free team endpoint", async () => {
    const spy = respond({ object: "team", id: "t" });
    expect(await probeExaCredential("k")).toEqual({ status: 200, ok: true });
    expect(String(spy.mock.calls[0][0])).toBe("https://api.exa.ai/websets/v0/teams/me");
    vi.restoreAllMocks();
    respond({ tag: "INVALID_API_KEY" }, { status: 401 });
    expect(await probeExaCredential("bad")).toMatchObject({ status: 401, ok: false });
  });
});
