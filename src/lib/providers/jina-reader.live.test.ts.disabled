import { describe, expect, it } from "vitest";
import { fetchJinaReader } from "@/lib/providers/jina-reader";

/**
 * Calls the real Jina Reader without a key. Set FREEROUTER_LIVE_JINA=1 to run it;
 * the default suite skips it. Each run uses three of the shared 20-per-minute keyless calls.
 */
describe.skipIf(process.env.FREEROUTER_LIVE_JINA !== "1")("Jina Reader live keyless read", () => {
  it("returns the title and Markdown content of a public page", async () => {
    const page = await fetchJinaReader("https://example.com", AbortSignal.timeout(60_000));
    expect(page.title).toBe("Example Domain");
    expect(page.content).toContain("This domain is for use in documentation examples");
    expect(page.truncated).toBe(false);
  }, 70_000);

  it("keeps a fragment intact and reports Reader's final URL", async () => {
    const page = await fetchJinaReader("https://example.com/#section", AbortSignal.timeout(60_000));
    expect(page.url).toBe("https://example.com/#section");
    expect(page.finalUrl.startsWith("https://example.com")).toBe(true);
  }, 70_000);

  it("refuses a page that answers 404 instead of returning its error page as content", async () => {
    await expect(fetchJinaReader("https://example.com/freerouter-missing-page-404", AbortSignal.timeout(60_000))).rejects.toMatchObject({ status: 422, code: "target_http_error" });
  }, 70_000);
});
