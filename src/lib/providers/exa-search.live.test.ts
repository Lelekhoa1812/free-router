import { describe, expect, it } from "vitest";
import { probeExaCredential, searchExa } from "@/lib/providers/exa-search";

/**
 * Calls the real Exa API with every configured slot (EXA_API_KEY_1..9). Run with
 * FREEROUTER_LIVE_EXA=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Each slot spends about $0.014 of its free $10 monthly balance (two `auto` searches).
 */
const SLOTS = Array.from({ length: 9 }, (_, index) => ({ slot: index + 1, key: process.env[`EXA_API_KEY_${index + 1}`] })).filter((entry): entry is { slot: number; key: string } => Boolean(entry.key));
const LIVE = process.env.FREEROUTER_LIVE_EXA === "1" && SLOTS.length > 0;

describe.skipIf(!LIVE)("Exa live search", () => {
  it.each(SLOTS)("slot $slot: accepts the key on the unpriced team endpoint", async ({ key }) => {
    expect(await probeExaCredential(key)).toMatchObject({ ok: true, status: 200 });
  }, 20_000);

  it.each(SLOTS)("slot $slot: returns a ranked result with the cost estimate", async ({ key }) => {
    const value = await searchExa({ request: { model: "exa/search", query: "Rust async runtime Tokio documentation", numResults: 1, contents: "highlights" }, apiKey: key, signal: AbortSignal.timeout(30_000) });
    expect(value.results.length).toBe(1);
    expect(value.results[0].url).toMatch(/^https?:\/\//);
    expect(Array.isArray(value.results[0].highlights)).toBe(true);
    expect(value.costUsd).not.toBeNull();
  }, 40_000);

  it("honours a domain filter and returns links only when contents is none (slot 1)", async () => {
    const value = await searchExa({ request: { model: "exa/search", query: "tokio runtime", numResults: 2, includeDomains: ["docs.rs"], contents: "none" }, apiKey: SLOTS[0].key, signal: AbortSignal.timeout(30_000) });
    for (const result of value.results) {
      expect(new URL(result.url).hostname.endsWith("docs.rs")).toBe(true);
      expect(result).not.toHaveProperty("text");
      expect(result).not.toHaveProperty("highlights");
    }
  }, 40_000);

  it("rejects a made-up key as an invalid credential", async () => {
    await expect(searchExa({ request: { model: "exa/search", query: "test", numResults: 1, contents: "none" }, apiKey: "freerouter-invalid-key", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ invalidCredential: true });
  }, 40_000);
});
