import { describe, expect, it, vi } from "vitest";
import { clipMarkdown, readSearchResults } from "@/lib/providers/search-reading";

const results = ["https://a.test/1", "https://b.test/2", "https://c.test/3", "https://d.test/4"].map((url) => ({ title: null, url, publishedDate: null, author: null, favicon: null }));

function page(url: string, content: string) {
  return { ok: true as const, page: { url, finalUrl: url, title: `Title ${url}`, description: "", content, truncated: false } };
}

describe("clipMarkdown", () => {
  it("keeps short pages whole and cuts long ones at a line break near the limit", () => {
    expect(clipMarkdown("short", 100)).toEqual({ content: "short", truncated: false });
    const text = `${"a".repeat(90)}\n${"b".repeat(50)}`;
    expect(clipMarkdown(text, 100)).toEqual({ content: "a".repeat(90), truncated: true });
    expect(clipMarkdown("x".repeat(200), 100)).toEqual({ content: "x".repeat(100), truncated: true });
  });
});

describe("readSearchResults", () => {
  it("reads only the first N results, in rank order, at most three at a time, with per-read request ids", async () => {
    let inFlight = 0;
    let peak = 0;
    const read = vi.fn(async ({ url }: { url: string; requestId: string }) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return page(url, `# ${url}\n\n${"body ".repeat(50)}`);
    });
    const outcomes = await readSearchResults({ requestId: "fr_x", clientId: "c", results, count: 4, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(outcomes.map((outcome) => outcome.index)).toEqual([0, 1, 2, 3]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(read.mock.calls.map(([call]) => call.requestId)).toEqual(["fr_x_read0", "fr_x_read1", "fr_x_read2", "fr_x_read3"]);
    expect(outcomes[0]).toEqual({ index: 0, page: { final_url: "https://a.test/1", title: "Title https://a.test/1", content: `# https://a.test/1\n\n${"body ".repeat(50)}`, truncated: false, source: "reader" } });
  });

  it("turns one failed read into an error entry without failing the others, and clips long pages", async () => {
    const read = vi.fn(async ({ url }: { url: string }) => url.includes("b.test")
      ? { ok: false as const, response: Response.json({ error: { code: "target_http_error", message: "The page returned HTTP 404." } }, { status: 422 }) }
      : page(url, "z".repeat(5_000)));
    const outcomes = await readSearchResults({ requestId: "r", clientId: "c", results, count: 2, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(outcomes[0]).toMatchObject({ index: 0, page: { truncated: true } });
    expect((outcomes[0] as any).page.content).toHaveLength(1_000);
    expect(outcomes[1]).toEqual({ index: 1, error: { code: "target_http_error", message: "The page returned HTTP 404." } });
  });

  it("falls back to the provider's own page text when Reader fails", async () => {
    const read = vi.fn(async () => ({ ok: false as const, response: Response.json({ error: { code: "fetch_blocked", message: "blocked" } }, { status: 422 }) }));
    const withText = [{ ...results[0], title: "A", text: "provider text" }];
    const [outcome] = await readSearchResults({ requestId: "r", clientId: "c", results: withText, count: 1, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(outcome).toMatchObject({ index: 0, page: { content: "provider text", source: "provider", title: "A" } });
    expect((outcome as any).page.warning).toContain("fetch_blocked");
  });

  it("uses the provider's longer page text when Reader returns a near-empty page, and warns when there is none", async () => {
    const read = vi.fn(async ({ url }: { url: string }) => page(url, "Accept cookies"));
    const withText = [{ ...results[0], title: "A", text: "Full article text. ".repeat(20) }, results[1]];
    const [fallback, short] = await readSearchResults({ requestId: "r", clientId: "c", results: withText, count: 2, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(fallback).toMatchObject({ index: 0, page: { source: "provider", warning: "Reader returned only 14 characters; the search provider's page text is used instead." } });
    expect((fallback as any).page.content).toContain("Full article text.");
    expect(short).toMatchObject({ index: 1, page: { source: "reader", content: "Accept cookies" } });
    expect((short as any).page.warning).toContain("may need JavaScript");
  });

  it("stops calling Reader after it is rate limited and uses the provider's text for the remaining pages", async () => {
    const read = vi.fn(async () => ({ ok: false as const, response: Response.json({ error: { code: "rate_limit_exceeded", message: "Provider quota is temporarily exhausted." } }, { status: 429 }) }));
    const withText = results.map((result, index) => ({ ...result, title: `T${index}`, text: index === 3 ? undefined : `provider text ${index}` }));
    const outcomes = await readSearchResults({ requestId: "r", clientId: "c", results: withText, count: 4, maxChars: 1_000, deadlineAt: Date.now() + 60_000, concurrency: 1, read: read as any });
    expect(read).toHaveBeenCalledTimes(1);
    expect(outcomes.slice(0, 3).map((outcome) => (outcome as any).page.source)).toEqual(["provider", "provider", "provider"]);
    expect((outcomes[2] as any).page.warning).toContain("rate_limit_exceeded");
    expect(outcomes[3]).toEqual({ index: 3, error: { code: "rate_limit_exceeded", message: "Provider quota is temporarily exhausted." } });
  });

  it("treats a bot-check page as unread, using the provider's text when it has some", async () => {
    const read = vi.fn(async ({ url }: { url: string }) => ({ ...page(url, `## Humans only ${url}\n\n${"Security systems keep our site safe. ".repeat(12)}`), page: { ...page(url, "").page, title: "Just a moment...", content: `## Humans only ${url}\n\n${"Security systems keep our site safe. ".repeat(12)}` } }));
    const withText = [{ ...results[0], title: "Vercel reviews", text: "Employees say the work is fast-paced. ".repeat(20) }, results[1]];
    const [swapped, kept] = await readSearchResults({ requestId: "r", clientId: "c", results: withText, count: 2, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(swapped).toMatchObject({ index: 0, page: { source: "provider", title: "Vercel reviews" } });
    expect((swapped as any).page.warning).toContain("bot-check page (\"Just a moment...\")");
    expect(kept).toMatchObject({ index: 1, page: { source: "reader" } });
    expect((kept as any).page.warning).toContain("not the page itself");
  });

  it("swaps identical short reads of different pages for the provider's text", async () => {
    const wall = `## Sign in to continue\n\n${"Create an account to see this content. ".repeat(10)}`;
    const read = vi.fn(async ({ url }: { url: string }) => page(url, url.includes("d.test") ? `# Real page\n\n${"content ".repeat(60)}` : wall));
    const withText = results.map((result, index) => ({ ...result, title: `T${index}`, text: index === 1 ? undefined : `Provider copy ${index}. `.repeat(40) }));
    const outcomes = await readSearchResults({ requestId: "r", clientId: "c", results: withText, count: 4, maxChars: 2_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(outcomes.map((outcome) => (outcome as any).page.source)).toEqual(["provider", "reader", "provider", "reader"]);
    expect((outcomes[0] as any).page.warning).toContain("same text for 3 different pages");
    expect((outcomes[1] as any).page.warning).toContain("usually a block or sign-in page.");
    expect((outcomes[3] as any).page.warning).toBeUndefined();
  });

  it("refuses to read a result URL that points at a private or local address", async () => {
    const read = vi.fn();
    const [outcome] = await readSearchResults({ requestId: "r", clientId: "c", results: [{ ...results[0], url: "http://169.254.169.254/latest/meta-data" }], count: 1, maxChars: 1_000, deadlineAt: Date.now() + 60_000, read: read as any });
    expect(outcome).toMatchObject({ index: 0, error: { code: "invalid_url" } });
    expect(read).not.toHaveBeenCalled();
  });

  it("skips reads when no time is left and stops when the caller aborts", async () => {
    const read = vi.fn();
    expect(await readSearchResults({ requestId: "r", clientId: "c", results, count: 2, maxChars: 1_000, deadlineAt: Date.now() + 1_000, read: read as any })).toEqual([
      { index: 0, error: { code: "read_skipped", message: "There was no time left to read this page." } },
      { index: 1, error: { code: "read_skipped", message: "There was no time left to read this page." } },
    ]);
    const aborted = AbortSignal.abort();
    expect((await readSearchResults({ requestId: "r", clientId: "c", results, count: 1, maxChars: 1_000, deadlineAt: Date.now() + 60_000, signal: aborted, read: read as any }))[0]).toMatchObject({ error: { code: "client_closed_request" } });
    expect(read).not.toHaveBeenCalled();
  });
});
