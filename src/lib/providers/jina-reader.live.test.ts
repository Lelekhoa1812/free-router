import { describe, expect, it } from "vitest";
import { fetchJinaReader } from "@/lib/providers/jina-reader";

/**
 * Calls the real Jina Reader without a key. Set FREEROUTER_LIVE_JINA=1 to run it;
 * the default suite skips it. Each run uses one of the shared 20-per-minute keyless calls.
 */
describe.skipIf(process.env.FREEROUTER_LIVE_JINA !== "1")("Jina Reader live keyless read", () => {
  it("returns the title and Markdown content of a public page", async () => {
    const page = await fetchJinaReader("https://example.com", AbortSignal.timeout(60_000));
    expect(page.title).toBe("Example Domain");
    expect(page.content).toContain("This domain is for use in documentation examples");
    expect(page.truncated).toBe(false);
  }, 70_000);
});
