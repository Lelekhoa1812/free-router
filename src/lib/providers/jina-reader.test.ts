import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtractProviderError, JINA_READER_MAX_CONTENT_CHARS, JINA_READER_MAX_RESPONSE_BYTES, JINA_READER_TIMEOUT_SECONDS, fetchJinaReader } from "@/lib/providers/jina-reader";

const page = { code: 200, status: 20000, data: { title: "Example", description: "d", url: "https://example.com/", finalUrl: "https://example.com/", content: "# Example\n\nBody", usage: { tokens: 42 } } };

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("Jina Reader adapter", () => {
  it("posts the URL to the keyless endpoint with JSON accept and never sends an Authorization header", async () => {
    const fetchMock = stubFetch(Response.json(page));
    const result = await fetchJinaReader("https://example.com", new AbortController().signal);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://r.jina.ai/");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ url: "https://example.com" });
    expect(new Headers(init.headers).get("accept")).toBe("application/json");
    expect(new Headers(init.headers).get("x-timeout")).toBe(String(JINA_READER_TIMEOUT_SECONDS));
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

  it("keeps a URL fragment intact in the request body", async () => {
    const fetchMock = stubFetch(Response.json(page));
    await fetchJinaReader("https://example.com/docs#section-2", new AbortController().signal);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).url).toBe("https://example.com/docs#section-2");
  });

  it("fails when Reader answers 200 but the target page returned an error status", async () => {
    stubFetch(Response.json({ ...page, data: { ...page.data, httpStatus: 404, warning: "Target URL returned error 404: Not Found" } }));
    await expect(fetchJinaReader("https://example.com/missing", new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "target_http_error" });
  });

  it("maps a Reader security refusal (451) to fetch_blocked", async () => {
    stubFetch(Response.json({ data: null, code: 451, name: "SecurityCompromiseError" }, { status: 451 }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "fetch_blocked" });
  });

  it("maps a per-site anonymous block (403 AbuseAlleviationError, seen live 2026-12-11) to fetch_blocked", async () => {
    stubFetch(Response.json({ data: null, code: 403, name: "AbuseAlleviationError", status: 40305, message: "Anonymous access to domain github.com blocked" }, { status: 403 }));
    await expect(fetchJinaReader("https://github.com/x/y", new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "fetch_blocked" });
  });

  it("passes Reader's cache warning and published time through", async () => {
    stubFetch(Response.json({ ...page, data: { ...page.data, httpStatus: 200, warning: "This is a cached snapshot", publishedTime: "Tue, 08 Dec 2026 17:44:48 GMT" } }));
    const result = await fetchJinaReader("https://example.com", new AbortController().signal);
    expect(result.warning).toBe("This is a cached snapshot");
    expect(result.publishedTime).toBe("Tue, 08 Dec 2026 17:44:48 GMT");
  });

  it("treats a Reader key refusal as a provider outage, not a bad URL", async () => {
    for (const status of [401, 402, 403]) {
      stubFetch(Response.json({ data: null, code: status }, { status }));
      await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
    }
  });

  it("refuses a Reader body over the byte limit without parsing it", async () => {
    stubFetch(new Response("{}", { status: 200, headers: { "content-length": String(JINA_READER_MAX_RESPONSE_BYTES + 1) } }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "page_too_large" });
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { if (sent > JINA_READER_MAX_RESPONSE_BYTES) controller.close(); else { sent += chunk.byteLength; controller.enqueue(chunk); } } });
    stubFetch(new Response(stream, { status: 200 }));
    await expect(fetchJinaReader("https://example.com", new AbortController().signal)).rejects.toMatchObject({ code: "page_too_large" });
  });

  it("cuts content at the documented limit and marks the page truncated", async () => {
    stubFetch(Response.json({ ...page, data: { ...page.data, content: "x".repeat(JINA_READER_MAX_CONTENT_CHARS + 5) } }));
    const result = await fetchJinaReader("https://example.com", new AbortController().signal);
    expect(result.content).toHaveLength(JINA_READER_MAX_CONTENT_CHARS);
    expect(result.truncated).toBe(true);
  });
});
