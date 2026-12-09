import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtractProviderError, JINA_READER_MAX_CONTENT_CHARS, fetchJinaReader } from "@/lib/providers/jina-reader";

const page = { code: 200, status: 20000, data: { title: "Example", description: "d", url: "https://example.com/", finalUrl: "https://example.com/", content: "# Example\n\nBody", usage: { tokens: 42 } } };

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("Jina Reader adapter", () => {
  it("calls the keyless endpoint with JSON accept and never sends an Authorization header", async () => {
    const fetchMock = stubFetch(Response.json(page));
    const result = await fetchJinaReader("https://example.com", new AbortController().signal);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://r.jina.ai/https://example.com");
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("accept")).toBe("application/json");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(result).toEqual({ url: "https://example.com", finalUrl: "https://example.com/", title: "Example", description: "d", content: "# Example\n\nBody", truncated: false, tokens: 42 });
  });

  it("maps Reader rate limits to 429 with its Retry-After", async () => {
    stubFetch(new Response("{}", { status: 429, headers: { "retry-after": "17" } }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 429, code: "upstream_rate_limited", retryAfter: "17" });
  });

  it("maps upstream outages to 503 and unfetchable pages to 422", async () => {
    stubFetch(new Response("{}", { status: 500 }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 503, code: "upstream_unavailable" });
    stubFetch(new Response("{}", { status: 404 }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "fetch_failed" });
  });

  it("rejects a 200 response that carries no content", async () => {
    stubFetch(Response.json({ code: 200, data: { title: "x" } }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toBeInstanceOf(ExtractProviderError);
    stubFetch(Response.json({ code: 200, data: { title: "x" } }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 502, code: "invalid_upstream_response" });
  });

  it("cuts content at the documented limit and marks the page truncated", async () => {
    stubFetch(Response.json({ ...page, data: { ...page.data, content: "x".repeat(JINA_READER_MAX_CONTENT_CHARS + 5) } }));
    const result = await fetchJinaReader("https://example.com", new AbortController().signal);
    expect(result.content).toHaveLength(JINA_READER_MAX_CONTENT_CHARS);
    expect(result.truncated).toBe(true);
  });
});
