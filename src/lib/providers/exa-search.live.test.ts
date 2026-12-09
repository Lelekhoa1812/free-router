import { describe, expect, it } from "vitest";
import { probeExaCredential, searchExa } from "@/lib/providers/exa-search";

/**
 * Calls the real Exa API with the first .env slot. Run with
 * FREEROUTER_LIVE_EXA=1 node --env-file=.env ./node_modules/.bin/vitest run <this file>.
 * Each run spends about $0.014 of the slot's free $10 monthly balance (two `auto` searches).
 */
const KEY = process.env.EXA_API_KEY_1;

describe.skipIf(process.env.FREEROUTER_LIVE_EXA !== "1" || !KEY)("Exa live search", () => {
  it("accepts the key on the unpriced team endpoint", async () => {
    expect(await probeExaCredential(KEY!)).toMatchObject({ ok: true, status: 200 });
  }, 20_000);

  it("returns ranked results with highlights and Exa's cost estimate", async () => {
    const value = await searchExa({ request: { model: "exa/search", query: "Rust async runtime Tokio documentation", numResults: 3, contents: "highlights" }, apiKey: KEY!, signal: AbortSignal.timeout(30_000) });
    expect(value.results.length).toBeGreaterThan(0);
    expect(value.results.length).toBeLessThanOrEqual(3);
    for (const result of value.results) {
      expect(result.url).toMatch(/^https?:\/\//);
      expect(Array.isArray(result.highlights)).toBe(true);
    }
    expect(value.costUsd).not.toBeNull();
  }, 40_000);

  it("honours a domain filter and returns links only when contents is none", async () => {
    const value = await searchExa({ request: { model: "exa/search", query: "tokio runtime", numResults: 2, includeDomains: ["docs.rs"], contents: "none" }, apiKey: KEY!, signal: AbortSignal.timeout(30_000) });
    for (const result of value.results) {
      expect(new URL(result.url).hostname.endsWith("docs.rs")).toBe(true);
      expect(result).not.toHaveProperty("text");
      expect(result).not.toHaveProperty("highlights");
    }
  }, 40_000);

  it("rejects a made-up key with 401 mapped to an invalid credential", async () => {
    await expect(searchExa({ request: { model: "exa/search", query: "test", numResults: 1, contents: "none" }, apiKey: "freerouter-invalid-key", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ invalidCredential: true });
  }, 40_000);
});
