import { describe, expect, it } from "vitest";
import { TAVILY_SEARCH_URL, mapTavilyResults, probeTavilyCredential, searchTavily, tavilySearchBody } from "@/lib/providers/tavily-search";
import type { SearchRequest } from "@/lib/search-requests";

/**
 * Live checks against Tavily. Run with
 * FREEROUTER_LIVE_TAVILY=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Part 1 needs no key: it posts the exact body the gateway builds through Tavily's keyless mode
 * (X-Tavily-Access-Mode: keyless) and maps the real response with the gateway's mapper.
 * Part 2 runs every configured slot (TAVILY_API_KEY_1..9); each slot spends 2 of its 1,000 monthly credits.
 */
const LIVE = process.env.FREEROUTER_LIVE_TAVILY === "1";
const SLOTS = Array.from({ length: 9 }, (_, index) => ({ slot: index + 1, key: process.env[`TAVILY_API_KEY_${index + 1}`] })).filter((entry): entry is { slot: number; key: string } => Boolean(entry.key));
const base: SearchRequest = { model: "tavily/search", query: "Rust async runtime Tokio documentation", numResults: 3, contents: "highlights" };

async function keyless(request: SearchRequest) {
  const response = await fetch(TAVILY_SEARCH_URL, { method: "POST", headers: { "content-type": "application/json", "x-tavily-access-mode": "keyless" }, body: JSON.stringify(tavilySearchBody(request)), signal: AbortSignal.timeout(30_000) });
  return { status: response.status, body: await response.json() };
}

describe.skipIf(!LIVE)("Tavily live search, keyless request and response mapping", () => {
  it("accepts the gateway's body and maps highlights, favicon, credits and timing", async () => {
    const { status, body } = await keyless(base);
    expect(status).toBe(200);
    const value = mapTavilyResults(body, "highlights");
    expect(value.results.length).toBeGreaterThan(0);
    expect(value.results.length).toBeLessThanOrEqual(3);
    for (const result of value.results) {
      expect(result.url).toMatch(/^https?:\/\//);
      expect(Array.isArray(result.highlights)).toBe(true);
    }
    expect(value.credits).toBe(1);
    expect(value.searchTimeMs).not.toBeNull();
  }, 45_000);

  it("honours a domain filter and returns page text for contents text", async () => {
    const { status, body } = await keyless({ ...base, includeDomains: ["docs.rs"], contents: "text" });
    expect(status).toBe(200);
    const value = mapTavilyResults(body, "text");
    expect(value.results.length).toBeGreaterThan(0);
    for (const result of value.results) {
      expect(new URL(result.url).hostname.endsWith("docs.rs")).toBe(true);
      expect(typeof result.text).toBe("string");
    }
  }, 45_000);

  it("accepts start and end dates and parses RFC 1123 published dates to ISO", async () => {
    const { status, body } = await keyless({ ...base, query: "technology news", startPublishedDate: "2026-11-01T00:00:00.000Z", endPublishedDate: "2026-12-31T00:00:00.000Z" });
    expect(status).toBe(200);
    for (const result of mapTavilyResults(body, "highlights").results) if (result.publishedDate) expect(Number.isNaN(Date.parse(result.publishedDate))).toBe(false);
  }, 45_000);

  it("rejects a made-up key with the 401 the router treats as an invalid credential", async () => {
    await expect(searchTavily({ request: base, apiKey: "tvly-freerouter-invalid-key", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ invalidCredential: true, failover: true });
    expect(await probeTavilyCredential("tvly-freerouter-invalid-key")).toMatchObject({ status: 401, ok: false });
  }, 45_000);
});

describe.skipIf(!LIVE || SLOTS.length === 0)("Tavily live search with the configured keys", () => {
  it.each(SLOTS)("slot $slot: the credit-free usage check accepts the key", async ({ key }) => {
    expect(await probeTavilyCredential(key)).toMatchObject({ ok: true, status: 200 });
  }, 20_000);

  it.each(SLOTS)("slot $slot: returns ranked results with credits", async ({ key }) => {
    const value = await searchTavily({ request: { ...base, numResults: 1 }, apiKey: key, signal: AbortSignal.timeout(30_000) });
    expect(value.results.length).toBe(1);
    expect(value.credits).toBe(1);
  }, 40_000);
});
