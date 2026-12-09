import { afterEach, describe, expect, it, vi } from "vitest";
import { SIGHTENGINE_CATEGORIES, checkSightengineText, classifySightengineError, probeSightengineCredential, secondsUntilUtcMidnight, sightengineOperations, ModerationProviderError } from "@/lib/providers/sightengine-moderation";

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe("Sightengine text moderation adapter", () => {
  it("posts the documented rules form with the API user, secret, language and all twelve categories", async () => {
    const fetchMock = stubFetch(Response.json({ status: "success", request: { id: "req_1", operations: 1 } }));
    await checkSightengineText({ text: "hello there", lang: "en", apiUser: "user123", apiSecret: "secret-x", signal: signal() });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.sightengine.com/1.0/text/check.json");
    const form = new URLSearchParams(init.body as string);
    expect(form.get("text")).toBe("hello there");
    expect(form.get("mode")).toBe("rules");
    expect(form.get("lang")).toBe("en");
    expect(form.get("api_user")).toBe("user123");
    expect(form.get("api_secret")).toBe("secret-x");
    expect(form.get("categories")?.split(",")).toEqual([...SIGHTENGINE_CATEGORIES]);
  });

  it("returns per-category matches with their documented fields and no invented scores", async () => {
    stubFetch(Response.json({
      status: "success",
      request: { id: "req_2", operations: 1 },
      profanity: { matches: [{ type: "insult", intensity: "low", match: "stupid", start: 8, end: 15, score: 0.99 }] },
      link: { matches: [] },
    }));
    const result = await checkSightengineText({ text: "you are stupid", lang: "en", apiUser: "u", apiSecret: "s", signal: signal() });
    expect(result.requestId).toBe("req_2");
    expect(result.operations).toBe(1);
    expect(result.matches.profanity).toEqual([{ type: "insult", intensity: "low", match: "stupid", start: 8, end: 15 }]);
    expect(result.matches.link).toEqual([]);
    // Not returned by Sightengine: unchecked, so null rather than an empty (clean) list.
    expect(result.matches.personal).toBeNull();
    expect(JSON.stringify(result)).not.toContain("score");
  });

  it("maps documented Sightengine error codes to gateway classes", () => {
    expect(classifySightengineError({ error: { type: "credentials_error", code: 1 } }, 401)).toMatchObject({ status: 401, code: "invalid_credentials", invalidCredential: true, failover: true });
    expect(classifySightengineError({ error: { type: "credentials_error", code: 2 } }, 400)).toMatchObject({ status: 503, code: "upstream_ip_blocked", invalidCredential: false, failover: false, retryAfter: 300 });
    expect(classifySightengineError(null, 403)).toMatchObject({ status: 401, invalidCredential: true });
    expect(classifySightengineError({ error: { type: "usage_limit", code: 33 } }, 429)).toMatchObject({ status: 429, code: "upstream_rate_limited", retryAfter: 2, benchSeconds: 2, failover: true });
    expect(classifySightengineError({ error: { type: "usage_limit", code: 33 } }, 429, "7")).toMatchObject({ retryAfter: 7, benchSeconds: 7 });
    expect(classifySightengineError(null, 429, "5")).toMatchObject({ status: 429, code: "upstream_rate_limited", retryAfter: 5 });
    const daily = classifySightengineError({ error: { type: "usage_limit", code: 32 } }, 400);
    expect(daily).toMatchObject({ status: 429, code: "upstream_quota_exhausted", failover: true });
    expect(daily.benchSeconds).toBeGreaterThanOrEqual(60);
    expect(daily.benchSeconds).toBeLessThanOrEqual(86_400);
    expect(classifySightengineError({ error: { type: "usage_limit", code: 30 } }, 400)).toMatchObject({ status: 429, code: "upstream_quota_exhausted", benchSeconds: 86_400 });
    expect(classifySightengineError({ error: { type: "plan_error", code: 43 } }, 402)).toMatchObject({ status: 503, code: "upstream_plan_unsupported", benchSeconds: 86_400, failover: true });
    expect(classifySightengineError({ error: { type: "argument_error", code: 604 } }, 400)).toMatchObject({ status: 400, code: "input_too_large", param: "input", failover: false });
    expect(classifySightengineError({ error: { type: "argument_error", code: 4 } }, 400)).toMatchObject({ status: 400, code: "invalid_text", failover: false });
    expect(classifySightengineError({ error: { type: "server_error", code: 950 } }, 500)).toMatchObject({ status: 503, code: "upstream_unavailable", benchSeconds: 30, failover: true });
    expect(classifySightengineError(null, 503)).toMatchObject({ status: 503, code: "upstream_unavailable" });
    expect(classifySightengineError(null, 418)).toMatchObject({ status: 502, code: "upstream_error" });
  });

  it("passes Sightengine's Retry-After header through on throttling", async () => {
    stubFetch(Response.json({ status: "failure", error: { type: "usage_limit", code: 33 } }, { status: 429, headers: { "retry-after": "4" } }));
    await expect(checkSightengineText({ text: "x", lang: "en", apiUser: "u", apiSecret: "s", signal: signal() })).rejects.toMatchObject({ status: 429, retryAfter: 4 });
  });

  it("counts one operation per 1,000 characters, by code point", () => {
    expect(sightengineOperations("a")).toBe(1);
    expect(sightengineOperations("a".repeat(1_000))).toBe(1);
    expect(sightengineOperations("a".repeat(1_001))).toBe(2);
    expect(sightengineOperations("😀".repeat(1_000))).toBe(1);
  });

  it("falls back to the character-based operation count when Sightengine omits it", async () => {
    stubFetch(Response.json({ status: "success", request: { id: "r" } }));
    const result = await checkSightengineText({ text: "a".repeat(2_001), lang: "en", apiUser: "u", apiSecret: "s", signal: signal() });
    expect(result.operations).toBe(3);
  });

  it("computes the wait until the next UTC midnight", () => {
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 11, 9, 23, 0, 0))).toBe(3_600);
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 11, 9, 23, 59, 59))).toBe(60);
  });

  it("throws the mapped error for a rejected key and for an unreadable success body", async () => {
    stubFetch(Response.json({ status: "failure", error: { type: "credentials_error", code: 1, message: "Incorrect API user or API secret" } }, { status: 401 }));
    await expect(checkSightengineText({ text: "x", lang: "en", apiUser: "u", apiSecret: "bad", signal: signal() })).rejects.toBeInstanceOf(ModerationProviderError);
    stubFetch(new Response("<html>", { status: 200 }));
    await expect(checkSightengineText({ text: "x", lang: "en", apiUser: "u", apiSecret: "s", signal: signal() })).rejects.toMatchObject({ status: 502, code: "invalid_upstream_response" });
  });
});

describe("Sightengine credential probe", () => {
  it("treats an argument error on empty text as a valid key and a credentials error as invalid", async () => {
    stubFetch(Response.json({ status: "failure", error: { type: "argument_error", code: 4 } }, { status: 400 }));
    await expect(probeSightengineCredential("u", "s")).resolves.toEqual({ status: 200, ok: true });
    stubFetch(Response.json({ status: "failure", error: { type: "credentials_error", code: 1 } }, { status: 401 }));
    await expect(probeSightengineCredential("u", "bad")).resolves.toEqual({ status: 401, ok: false });
  });

  it("reports an IP block and a plan refusal with an explanation", async () => {
    stubFetch(Response.json({ status: "failure", error: { type: "credentials_error", code: 2 } }, { status: 400 }));
    await expect(probeSightengineCredential("u", "s")).resolves.toMatchObject({ status: 429, ok: false, problem: expect.stringContaining("blocked") });
    stubFetch(Response.json({ status: "failure", error: { type: "plan_error", code: 43 } }, { status: 402 }));
    await expect(probeSightengineCredential("u", "s")).resolves.toMatchObject({ status: 402, ok: false, problem: expect.stringContaining("plan") });
  });

  it("explains an unrecognised answer instead of saving the slot", async () => {
    stubFetch(new Response("", { status: 500 }));
    const result = await probeSightengineCredential("u", "s");
    expect(result.ok).toBe(false);
    expect(result.problem).toContain("did not confirm");
  });
});
