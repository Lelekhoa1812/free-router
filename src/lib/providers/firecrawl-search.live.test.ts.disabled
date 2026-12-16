import { describe, expect, it } from "vitest";
import { FIRECRAWL_SEARCH_URL, firecrawlSearchBody, mapFirecrawlResults, probeFirecrawlCredential, searchFirecrawl } from "@/lib/providers/firecrawl-search";
import type { SearchRequest } from "@/lib/search-requests";

/**
 * Live checks against Firecrawl. Run with
 * FREEROUTER_LIVE_FIRECRAWL=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Part 1 needs no key: it posts the exact body the gateway builds to Firecrawl's keyless tier (no Authorization
 * header at all) and maps the real response with the gateway's mapper. Keyless calls draw on a per-IP daily allowance.
 * Part 2 runs every configured slot (FIRECRAWL_API_KEY_1..9); each slot spends 2 of its 1,000 monthly credits.
 */
const LIVE = process.env.FREEROUTER_LIVE_FIRECRAWL === "1";
const SLOTS = Array.from({ length: 9 }, (_, index) => ({ slot: index + 1, key: process.env[`FIRECRAWL_API_KEY_${index + 1}`] })).filter((entry): entry is { slot: number; key: string } => Boolean(entry.key));
const base: SearchRequest = { model: "firecrawl/search", query: "Rust async runtime Tokio documentation", numResults: 2, contents: "highlights" };

async function keyless(request: SearchRequest) {
  const response = await fetch(FIRECRAWL_SEARCH_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(firecrawlSearchBody(request)), signal: AbortSignal.timeout(45_000) });
  return { status: response.status, body: await response.json() };
}

describe.skipIf(!LIVE)("Firecrawl live search, keyless request and response mapping", () => {
  it("accepts the gateway's body, returns two credits for a search and maps the excerpt", async () => {
    const { status, body } = await keyless(base);
    expect(status).toBe(200);
    const value = mapFirecrawlResults(body, "highlights");
    expect(value.results.length).toBeGreaterThan(0);
    expect(value.results.length).toBeLessThanOrEqual(2);
    for (const result of value.results) {
      expect(result.url).toMatch(/^https?:\/\//);
      expect(Array.isArray(result.highlights)).toBe(true);
      expect(result.highlights![0]?.length ?? 0).toBeLessThanOrEqual(2_000);
    }
    expect(value.credits).toBe(2);
  }, 60_000);

  it("honours includeDomains and returns links only (no excerpt) for contents none", async () => {
    const { status, body } = await keyless({ ...base, includeDomains: ["docs.rs"], contents: "none" });
    expect(status).toBe(200);
    const value = mapFirecrawlResults(body, "none");
    expect(value.results.length).toBeGreaterThan(0);
    for (const result of value.results) {
      expect(new URL(result.url).hostname.endsWith("docs.rs")).toBe(true);
      expect(result).not.toHaveProperty("highlights");
    }
  }, 60_000);

  it("accepts a custom date range with a start only, an end only, and both", async () => {
    for (const range of [{ startPublishedDate: "2026-11-01T00:00:00.000Z" }, { endPublishedDate: "2026-11-01T00:00:00.000Z" }, { startPublishedDate: "2026-01-01T00:00:00.000Z", endPublishedDate: "2026-06-30T00:00:00.000Z" }]) {
      const { status, body } = await keyless({ ...base, numResults: 1, contents: "none", ...range });
      expect(status, JSON.stringify(range)).toBe(200);
      expect(body.success).toBe(true);
    }
  }, 120_000);

  it("rejects a made-up key with the 401 the router treats as an invalid credential", async () => {
    await expect(searchFirecrawl({ request: base, apiKey: "fc-freerouter-invalid-key", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ invalidCredential: true, failover: true });
    expect(await probeFirecrawlCredential("fc-freerouter-invalid-key")).toMatchObject({ status: 401, ok: false });
  }, 45_000);
});

describe.skipIf(!LIVE || SLOTS.length === 0)("Firecrawl live search with the configured keys", () => {
  it.each(SLOTS)("slot $slot: the credit-free usage check accepts the key", async ({ key }) => {
    expect(await probeFirecrawlCredential(key)).toMatchObject({ ok: true, status: 200 });
  }, 20_000);

  it.each(SLOTS)("slot $slot: returns results for two credits", async ({ key }) => {
    const value = await searchFirecrawl({ request: { ...base, numResults: 1 }, apiKey: key, signal: AbortSignal.timeout(45_000) });
    expect(value.results.length).toBe(1);
    expect(value.credits).toBe(2);
  }, 60_000);
});
