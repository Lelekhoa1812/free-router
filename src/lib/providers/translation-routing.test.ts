import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  translateMyMemory: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  reserveQuota: vi.fn(),
  settleQuota: vi.fn(),
  ttl: vi.fn(),
  set: vi.fn(),
  inserts: [] as any[],
}));

vi.mock("@/lib/providers/mymemory-translate", async () => ({ ...await vi.importActual<any>("@/lib/providers/mymemory-translate"), translateMyMemory: mocks.translateMyMemory }));
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getKv: () => ({ ttl: mocks.ttl, set: mocks.set }) }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/db", () => ({ getDb: async () => ({ collection: () => ({ insertOne: async (doc: any) => { mocks.inserts.push(doc); return {}; } }) }) }));

import { MYMEMORY_EXHAUSTED_KEY, dispatchMyMemoryTranslation, translationPayload } from "@/lib/providers/translation-routing";
import { TranslationProviderError } from "@/lib/providers/mymemory-translate";

const run = (inputs: string[], extra: { signal?: AbortSignal; deadlineAt?: number } = {}) => dispatchMyMemoryTranslation({ requestId: "fr_t", clientId: "k1", inputs, source: "en", target: "fr", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inserts = [];
  mocks.ttl.mockResolvedValue(-2);
  mocks.set.mockResolvedValue("OK");
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "q" } });
  mocks.settleQuota.mockResolvedValue(true);
  mocks.translateMyMemory.mockImplementation(async ({ text }: { text: string }) => ({ text: `fr:${text}`, match: 0.85, characters: [...text].length }));
});

describe("keyless translation dispatch", () => {
  it("admits the request once and each MyMemory call separately, reserving and settling its characters", async () => {
    const result = await run(["Hello", "Thank you"]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.results.map((item) => item.text)).toEqual(["fr:Hello", "fr:Thank you"]);
    expect(mocks.checkAdmission.mock.calls[0][0]).toEqual(["global", "client:k1"]);
    expect(mocks.checkAdmission.mock.calls.slice(1).map((call) => [call[0], call[2]])).toEqual([
      [["provider:mymemory:account:keyless", "binding:mymemory/translate:keyless"], { providerPerMinute: 30, bindingPerMinute: 30, providerConcurrency: 2 }],
      [["provider:mymemory:account:keyless", "binding:mymemory/translate:keyless"], { providerPerMinute: 30, bindingPerMinute: 30, providerConcurrency: 2 }],
    ]);
    expect(mocks.reserveQuota.mock.calls.map((call) => call[0].estimate)).toEqual([5, 9]);
    expect(mocks.settleQuota.mock.calls.map((call) => call[1])).toEqual([{ outcome: "completed", usage: { total: 5 } }, { outcome: "completed", usage: { total: 9 } }]);
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(3);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "completed", provider: "mymemory", protocol: "translation", usage: { total: 14 } });
  });

  it("keeps a timed-out call's characters as used, since MyMemory has most likely counted them", async () => {
    const timeout = new Error("timed out");
    timeout.name = "TimeoutError";
    mocks.translateMyMemory.mockRejectedValue(timeout);
    const result = await run(["Hello"]);
    if (!result.ok) expect(result.response.status).toBe(504);
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "q" }, { outcome: "completed", usage: { total: 5 } });
  });

  it("records a request whose later text was refused by admission after earlier texts were translated", async () => {
    mocks.checkAdmission.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false, retryAfter: 5 });
    const result = await run(["Hello", "World"]);
    if (!result.ok) expect(result.response.status).toBe(429);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "failed", upstreamStatus: 429, usage: { total: 5 } });
  });

  it("fails fast while MyMemory's quota is marked exhausted, without admission or a call", async () => {
    mocks.ttl.mockResolvedValue(900);
    const result = await run(["Hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect(result.response.headers.get("retry-after")).toBe("900");
      expect((await result.response.json()).error.code).toBe("provider_quota_exhausted");
    }
    expect(mocks.checkAdmission).not.toHaveBeenCalled();
    expect(mocks.translateMyMemory).not.toHaveBeenCalled();
  });

  it("marks the quota exhausted for MyMemory's countdown, and still settles texts already translated", async () => {
    mocks.translateMyMemory
      .mockResolvedValueOnce({ text: "Bonjour", match: 1, characters: 5 })
      .mockRejectedValueOnce(new TranslationProviderError(429, "provider_quota_exhausted", "used up", { retryAfter: 7_200, quotaExhausted: true }));
    const result = await run(["Hello", "World"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(429);
    expect(mocks.set).toHaveBeenCalledWith(MYMEMORY_EXHAUSTED_KEY, "1", { ex: 7_200 });
    expect(mocks.settleQuota.mock.calls.map((call) => call[1])).toEqual([{ outcome: "completed", usage: { total: 5 } }, { outcome: "failed", usage: { total: 0 } }]);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "failed", upstreamStatus: 429 });
  });

  it("returns a language error with its param and releases the quota when nothing was translated", async () => {
    mocks.translateMyMemory.mockRejectedValue(new TranslationProviderError(400, "invalid_language", "bad target", { param: "target" }));
    const result = await run(["Hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(await result.response.json()).toMatchObject({ error: { code: "invalid_language", param: "target" } });
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "q" }, { outcome: "failed", usage: { total: 0 } });
  });

  it("returns 429 when admission or the gateway quota refuses, and 503 when routing state is down, without recording", async () => {
    mocks.checkAdmission.mockResolvedValueOnce({ allowed: false, retryAfter: 4 });
    let result = await run(["Hello"]);
    if (!result.ok) expect(result.response.status).toBe(429);
    mocks.reserveQuota.mockResolvedValueOnce({ allowed: false, retryAfterMs: 30_000 });
    result = await run(["Hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.headers.get("retry-after")).toBe("30");
      expect((await result.response.json()).error.code).toBe("rate_limit_exceeded");
    }
    mocks.reserveQuota.mockResolvedValueOnce({ allowed: false, reason: "token_day", retryAfterMs: 7_200_000 });
    result = await run(["Hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect((await result.response.json()).error.code).toBe("provider_quota_exhausted");
    mocks.checkAdmission.mockRejectedValueOnce(new Error("redis down"));
    result = await run(["Hello"]);
    if (!result.ok) expect(result.response.status).toBe(503);
    expect(mocks.translateMyMemory).not.toHaveBeenCalled();
    expect(mocks.inserts).toHaveLength(0);
  });

  it("returns 504 without calling MyMemory when the deadline has nearly passed, and 499 when the caller left", async () => {
    let result = await run(["Hello"], { deadlineAt: Date.now() + 500 });
    if (!result.ok) expect(result.response.status).toBe(504);
    const aborter = new AbortController();
    aborter.abort();
    result = await run(["Hello"], { signal: aborter.signal });
    if (!result.ok) expect(result.response.status).toBe(499);
    expect(mocks.translateMyMemory).not.toHaveBeenCalled();
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "cancelled" });
  });

  it("shapes the public payload with indexes and character usage", () => {
    expect(translationPayload([{ text: "Bonjour", match: 1, characters: 5 }], "en", "fr")).toEqual({
      object: "list", model: "mymemory/translate", source: "en", target: "fr",
      data: [{ object: "translation", index: 0, text: "Bonjour", match: 1 }],
      usage: { characters: 5 },
    });
  });
});
