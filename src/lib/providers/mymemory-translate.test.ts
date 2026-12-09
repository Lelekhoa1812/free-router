import { afterEach, describe, expect, it, vi } from "vitest";
import { TranslationProviderError, classifyMyMemoryMessage, decodeMyMemoryEntities, myMemoryRetryAfter, translateMyMemory } from "@/lib/providers/mymemory-translate";

const signal = () => AbortSignal.timeout(5_000);
function respond(body: unknown, init: ResponseInit = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init }));
}

afterEach(() => vi.restoreAllMocks());

describe("MyMemory adapter", () => {
  it("sends q and langpair as a keyless GET, with the operator's contact email only when set", async () => {
    const spy = respond({ responseData: { translatedText: "Bonjour le monde", match: 1 }, responseStatus: 200, quotaFinished: false, matches: [] });
    const result = await translateMyMemory({ text: "Hello world", source: "en", target: "fr", signal: signal() });
    expect(result).toEqual({ text: "Bonjour le monde", match: 1, characters: 11 });
    const url = new URL(String(spy.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe("https://api.mymemory.translated.net/get");
    expect(url.searchParams.get("q")).toBe("Hello world");
    expect(url.searchParams.get("langpair")).toBe("en|fr");
    expect(url.searchParams.has("de")).toBe(false);
    expect(url.searchParams.has("ip")).toBe(false);

    await translateMyMemory({ text: "Hi", source: "en", target: "fr", email: "ops@example.com", signal: signal() });
    expect(new URL(String(spy.mock.calls[1][0])).searchParams.get("de")).toBe("ops@example.com");
  });

  it("counts characters in code points, as MyMemory's quota does", async () => {
    respond({ responseData: { translatedText: "😀😀", match: 0.85 }, responseStatus: 200 });
    expect((await translateMyMemory({ text: "😀😀", source: "en", target: "fr", signal: signal() })).characters).toBe(2);
  });

  it("treats the string responseStatus \"403\" as an error even though HTTP is 200 (live shape)", async () => {
    respond({ responseData: { translatedText: "'XX' IS AN INVALID TARGET LANGUAGE . EXAMPLE: LANGPAIR=EN|IT USING 2 LETTER ISO OR RFC3066 LIKE ZH-CN." }, quotaFinished: null, responseDetails: "'XX' IS AN INVALID TARGET LANGUAGE . EXAMPLE: LANGPAIR=EN|IT USING 2 LETTER ISO OR RFC3066 LIKE ZH-CN.", responseStatus: "403", matches: "" });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "xx", signal: signal() })).rejects.toMatchObject({ status: 400, code: "invalid_language", options: { param: "target" } });
  });

  it("maps the over-length error to input_too_large", async () => {
    respond({ responseData: { translatedText: "QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500 CHARS" }, responseDetails: "QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500 CHARS", responseStatus: "403", matches: "" });
    await expect(translateMyMemory({ text: "x", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ status: 400, code: "input_too_large" });
  });

  it("never returns the quota warning as a translation, even with responseStatus 200", async () => {
    const warning = "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY. NEXT AVAILABLE IN  10 HOURS 05 MINUTES 07 SECONDSVISIT HTTPS://MYMEMORY.TRANSLATED.NET/DOC/USAGELIMITS.PHP TO TRANSLATE MORE";
    respond({ responseData: { translatedText: warning }, responseStatus: 200, quotaFinished: false });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ status: 429, code: "provider_quota_exhausted", options: { retryAfter: 36_307, quotaExhausted: true } });
  });

  it("treats quotaFinished true as exhausted and HTTP 429 and 5xx as rate limit and outage", async () => {
    respond({ responseData: { translatedText: "Bonjour" }, responseStatus: 200, quotaFinished: true });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ status: 429, code: "provider_quota_exhausted" });
    vi.restoreAllMocks();
    respond({}, { status: 429, headers: { "retry-after": "12" } });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ status: 429, code: "rate_limit_exceeded", options: { retryAfter: 12 } });
    vi.restoreAllMocks();
    respond({}, { status: 502 });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
  });

  it("rejects an unreadable or empty response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>", { status: 200 }));
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toBeInstanceOf(TranslationProviderError);
    vi.restoreAllMocks();
    respond({ responseData: { translatedText: "" }, responseStatus: 200 });
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "fr", signal: signal() })).rejects.toMatchObject({ code: "invalid_upstream_response" });
  });

  it("decodes entities MyMemory adds, but keeps entities the caller's text already held", () => {
    expect(decodeMyMemoryEntities("C'est «&nbsp;cité&nbsp;» &amp; &#39;ok&#39; &#x263A;", "It's quoted & 'ok'")).toBe("C'est « cité » & 'ok' ☺");
    expect(decodeMyMemoryEntities("a &amp; b", "a &amp; b")).toBe("a &amp; b");
    expect(decodeMyMemoryEntities("&#xD800; &unknown;", "")).toBe("&#xD800; &unknown;");
  });

  it("parses the countdown and classifies source-language errors", () => {
    expect(myMemoryRetryAfter("NEXT AVAILABLE IN  0 HOURS 01 MINUTES 05 SECONDS")).toBe(65);
    expect(myMemoryRetryAfter("no countdown")).toBeUndefined();
    expect(classifyMyMemoryMessage("'AUTODETECT' IS AN INVALID SOURCE LANGUAGE")).toMatchObject({ status: 400, options: { param: "source" } });
    expect(classifyMyMemoryMessage("something new")).toMatchObject({ status: 502, code: "upstream_error" });
  });
});
