import { describe, expect, it } from "vitest";
import { searchExa } from "@/lib/providers/exa-search";
import { searchFirecrawl } from "@/lib/providers/firecrawl-search";
import { fetchJinaReader } from "@/lib/providers/jina-reader";
import { clipMarkdown, readSearchResults } from "@/lib/providers/search-reading";
import { searchTavily } from "@/lib/providers/tavily-search";
import type { SearchRequest } from "@/lib/search-requests";

/**
 * Live check that every search provider's result URLs can be read in full by the keyless Reader, the
 * mechanism behind `read_results`. Run with
 * FREEROUTER_LIVE_SEARCH_READ=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Each provider runs one search on slot 1 (Exa about $0.007, Tavily 1 credit, Firecrawl 2 credits),
 * then Reader reads the top two results keylessly. The gateway's admission and quota wrapper is
 * replaced by a direct Reader call so the test needs no database.
 */
const LIVE = process.env.FREEROUTER_LIVE_SEARCH_READ === "1";
const providers = [
  { id: "exa", key: process.env.EXA_API_KEY_1, search: searchExa },
  { id: "tavily", key: process.env.TAVILY_API_KEY_1, search: searchTavily },
  { id: "firecrawl", key: process.env.FIRECRAWL_API_KEY_1, search: searchFirecrawl },
];

const directRead = async (input: { url: string; signal?: AbortSignal }) => {
  try { return { ok: true as const, page: await fetchJinaReader(input.url, input.signal ?? AbortSignal.timeout(45_000)) }; }
  catch (error) { return { ok: false as const, response: Response.json({ error: { code: "read_failed", message: error instanceof Error ? error.message : "failed" } }, { status: 422 }) }; }
};

describe.skipIf(!LIVE)("search result reading, live", () => {
  for (const provider of providers) {
    it.skipIf(!provider.key)(`reads the top two ${provider.id} results through Reader`, async () => {
      const request: SearchRequest = { model: `${provider.id}/search`, query: "Tokio async runtime tutorial", numResults: 3, contents: "highlights" };
      const value = await provider.search({ request, apiKey: provider.key!, signal: AbortSignal.timeout(30_000) });
      expect(value.results.length).toBeGreaterThan(0);
      const outcomes = await readSearchResults({ requestId: `live_${provider.id}`, clientId: "live", results: value.results, count: 2, maxChars: 6_000, deadlineAt: Date.now() + 90_000, read: directRead as any });
      const pages = outcomes.filter((outcome): outcome is Extract<typeof outcome, { page: unknown }> => "page" in outcome);
      console.log(provider.id, outcomes.map((outcome) => "page" in outcome ? `${outcome.index}:${outcome.page.content.length} chars${outcome.page.truncated ? " (clipped)" : ""}` : `${outcome.index}:${outcome.error.code} ${outcome.error.message} ${value.results[outcome.index].url}`).join(", "));
      expect(pages.length).toBeGreaterThan(0);
      for (const outcome of pages) {
        expect(outcome.page.content.length).toBeGreaterThan(200);
        expect(outcome.page.content.length).toBeLessThanOrEqual(6_000);
        expect(outcome.page.final_url).toMatch(/^https?:\/\//);
      }
    }, 120_000);
  }

  it("clips real Reader Markdown at a line break", async () => {
    const page = await fetchJinaReader("https://tokio.rs/tokio/tutorial", AbortSignal.timeout(45_000));
    const clipped = clipMarkdown(page.content, 2_000);
    expect(clipped.content.length).toBeLessThanOrEqual(2_000);
    if (page.content.length > 2_000) expect(clipped.truncated).toBe(true);
  }, 60_000);
});
