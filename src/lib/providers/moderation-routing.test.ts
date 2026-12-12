import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  checkSightengineText: vi.fn(),
  checkAdmission: vi.fn(),
  claimPace: vi.fn(),
  releaseAdmission: vi.fn(),
  reserveQuota: vi.fn(),
  settleQuota: vi.fn(),
  health: [] as any[],
  updates: [] as Array<{ collection: string; filter: any; update: any }>,
  inserts: [] as any[],
}));

vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/providers/sightengine-moderation", async () => {
  const actual = await vi.importActual<any>("@/lib/providers/sightengine-moderation");
  return { ...actual, checkSightengineText: mocks.checkSightengineText };
});
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, claimPace: mocks.claimPace, getKv: () => ({ incr: async () => 1 }) }));
vi.mock("@/lib/quota/ledger", () => ({ reserveQuota: mocks.reserveQuota, settleQuota: mocks.settleQuota }));
vi.mock("@/lib/db", () => ({
  getDb: async () => ({
    collection: (name: string) => ({
      find: () => ({ toArray: async () => (name === "credential_health" ? mocks.health : []) }),
      updateOne: async (filter: any, update: any) => { mocks.updates.push({ collection: name, filter, update }); return {}; },
      insertOne: async (doc: any) => { mocks.inserts.push(doc); return {}; },
    }),
  }),
}));

import { MODERATION_MIN_INTERVAL_MS, dispatchSightengineModeration, moderationResult } from "@/lib/providers/moderation-routing";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { ModerationProviderError } from "@/lib/providers/sightengine-moderation";

const model = { ...MODERATION_MODEL_BY_ID.get("sightengine/text-rules")!, status: "ready" as const };
const slot = (n: number, apiUser = `user${n}`) => ({ provider: "sightengine", slot: n, label: `s${n}`, fingerprint: `fp${n}`, secret: `secret${n}`, fields: { apiUser } });
const ok = { requestId: "req_ok", operations: 1, matches: { profanity: [], personal: [], link: [], drug: [], weapon: [], violence: [], "self-harm": [], medical: [], extremism: [], spam: [], "content-trade": [], "money-transaction": [] } };

async function dispatch(inputs: string[], extra: { signal?: AbortSignal; deadlineAt?: number } = {}) {
  return dispatchSightengineModeration({ requestId: "fr_test", clientId: "client-1", model, inputs, lang: "en", ...extra });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  mocks.health = [];
  mocks.updates = [];
  mocks.inserts = [];
  mocks.getProviderCredentials.mockResolvedValue([slot(1), slot(2)]);
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
  mocks.claimPace.mockResolvedValue(0);
  mocks.releaseAdmission.mockResolvedValue(undefined);
  mocks.reserveQuota.mockResolvedValue({ allowed: true, reservation: { id: "r" } });
  mocks.settleQuota.mockResolvedValue(true);
  mocks.checkSightengineText.mockResolvedValue(ok);
});

describe("Sightengine moderation dispatch", () => {
  it("moderates on a healthy slot, settles the quota and marks the slot healthy", async () => {
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(true);
    expect(mocks.checkSightengineText).toHaveBeenCalledTimes(1);
    expect(mocks.checkSightengineText.mock.calls[0][0]).toMatchObject({ text: "hello", lang: "en", apiUser: expect.stringMatching(/^user[12]$/) });
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "r" }, { outcome: "completed", usage: { total: 1 } });
    // One request-level lease (global and client) and one slot lease, both released.
    expect(mocks.checkAdmission.mock.calls[0][0]).toEqual(["global", "client:client-1"]);
    expect(mocks.checkAdmission.mock.calls[1][0]).toEqual([expect.stringMatching(/^provider:sightengine:account:[12]$/), expect.stringMatching(/^binding:sightengine\/text-rules:[12]$/)]);
    expect(mocks.checkAdmission.mock.calls[1][2]).toEqual({ providerPerMinute: 60, bindingPerMinute: 60, providerConcurrency: 1 });
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(2);
    expect(mocks.updates.find((entry) => entry.collection === "credential_health")?.update.$set).toMatchObject({ authStatus: "healthy" });
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "completed", protocol: "moderation", provider: "sightengine", usage: { total: 1 } });
  });

  it("marks a slot invalid after a 401 and fails over to the next slot", async () => {
    mocks.checkSightengineText
      .mockRejectedValueOnce(new ModerationProviderError(401, "invalid_credentials", "rejected", { invalidCredential: true, failover: true }))
      .mockResolvedValueOnce(ok);
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(true);
    expect(mocks.checkSightengineText).toHaveBeenCalledTimes(2);
    const invalidated = mocks.updates.find((entry) => entry.update.$set?.authStatus === "invalid");
    expect(invalidated).toBeDefined();
    expect(mocks.settleQuota).toHaveBeenCalledWith({ id: "r" }, { outcome: "failed", usage: undefined });
  });

  it("benches a rate-limited slot until its Retry-After, then tries the next slot", async () => {
    mocks.checkSightengineText
      .mockRejectedValueOnce(new ModerationProviderError(429, "upstream_rate_limited", "limited", { retryAfter: 45, benchSeconds: 45, failover: true }))
      .mockResolvedValueOnce(ok);
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(true);
    const cooldown = mocks.updates.find((entry) => entry.update.$set?.cooldownUntil);
    expect(cooldown).toBeDefined();
    const until = new Date(cooldown!.update.$set.cooldownUntil).getTime();
    expect(until - Date.now()).toBeGreaterThan(40_000);
    expect(until - Date.now()).toBeLessThanOrEqual(46_000);
  });

  it("returns a text rejection at once without trying another slot", async () => {
    mocks.checkSightengineText.mockRejectedValueOnce(new ModerationProviderError(400, "invalid_text", "rejected", { param: "input" }));
    const result = await dispatch(["bad"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(400);
    expect(mocks.checkSightengineText).toHaveBeenCalledTimes(1);
  });

  it("does not call the provider when the quota window is exhausted", async () => {
    mocks.reserveQuota.mockResolvedValue({ allowed: false, retryAfterMs: 12_000 });
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect(result.response.headers.get("retry-after")).toBe("12");
    }
    expect(mocks.checkSightengineText).not.toHaveBeenCalled();
  });

  it("refuses before any call when no slot has an API user", async () => {
    mocks.getProviderCredentials.mockResolvedValue([{ ...slot(1), fields: {} }]);
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
    expect(mocks.checkSightengineText).not.toHaveBeenCalled();
  });

  it("skips a slot whose recent health is invalid or paused", async () => {
    mocks.health = [{ fingerprint: "fp1", authStatus: "invalid" }, { fingerprint: "fp2", paused: true }];
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    expect(mocks.checkSightengineText).not.toHaveBeenCalled();
  });

  it("moderates every text of a batch and reports one result per text", async () => {
    const result = await dispatch(["one", "two", "three"]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.results).toHaveLength(3);
    expect(mocks.checkSightengineText.mock.calls.map((call) => call[0].text)).toEqual(["one", "two", "three"]);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "completed", usage: { total: 3 } });
  });

  it("reserves quota in Sightengine operations: one per 1,000 characters", async () => {
    await dispatch(["x".repeat(2_500)]);
    expect(mocks.reserveQuota.mock.calls[0][0]).toMatchObject({ estimate: 3 });
  });

  it("benches a slot whose daily free-plan limit is used up until UTC midnight and fails over", async () => {
    mocks.checkSightengineText
      .mockRejectedValueOnce(new ModerationProviderError(429, "upstream_quota_exhausted", "daily", { retryAfter: 3_600, benchSeconds: 7_200, failover: true }))
      .mockResolvedValueOnce(ok);
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(true);
    const bench = mocks.updates.find((entry) => entry.update.$set?.lastErrorCode === "upstream_quota_exhausted");
    expect(new Date(bench!.update.$set.cooldownUntil).getTime() - Date.now()).toBeGreaterThan(7_000_000);
  });

  it("reports provider_quota_exhausted when every slot is out of daily operations", async () => {
    mocks.checkSightengineText.mockRejectedValue(new ModerationProviderError(429, "upstream_quota_exhausted", "daily", { retryAfter: 3_600, benchSeconds: 7_200, failover: true }));
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      expect((await result.response.json()).error.code).toBe("provider_quota_exhausted");
    }
  });

  it("returns an IP block at once without failing over or benching the slot", async () => {
    mocks.checkSightengineText.mockRejectedValueOnce(new ModerationProviderError(503, "upstream_ip_blocked", "blocked", { retryAfter: 300 }));
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
    expect(mocks.checkSightengineText).toHaveBeenCalledTimes(1);
    expect(mocks.updates.some((entry) => entry.update.$set?.cooldownUntil || entry.update.$set?.authStatus === "invalid")).toBe(false);
  });

  it("waits for the slot's shared one-a-second window before calling", async () => {
    mocks.claimPace.mockResolvedValueOnce(30).mockResolvedValueOnce(0);
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(true);
    expect(mocks.claimPace).toHaveBeenCalledTimes(2);
    expect(mocks.claimPace.mock.calls[0]).toEqual([expect.stringMatching(/^fr:v1:pace:sightengine:[12]$/), MODERATION_MIN_INTERVAL_MS]);
  });

  it("stops with 504 once the total deadline has passed and records the failure", async () => {
    const result = await dispatch(["hello"], { deadlineAt: Date.now() - 1 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(504);
    expect(mocks.checkSightengineText).not.toHaveBeenCalled();
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "failed", upstreamStatus: 504 });
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(1);
  });

  it("sends no further texts after the caller disconnects", async () => {
    const controller = new AbortController();
    mocks.checkSightengineText.mockImplementationOnce(async () => { controller.abort(); return ok; });
    const result = await dispatch(["one", "two"], { signal: controller.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(499);
    expect(mocks.checkSightengineText).toHaveBeenCalledTimes(1);
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "cancelled", usage: { total: 1 } });
  });

  it("records the request at its start time, with latency on success", async () => {
    const before = Date.now();
    await dispatch(["hello"]);
    const record = mocks.inserts.at(-1);
    expect(record.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(record.latencyMs).toBeGreaterThanOrEqual(0);
    expect(record.durationMs).toBeUndefined();
  });

  it("refuses the whole batch when the client's admission window is full", async () => {
    mocks.checkAdmission.mockResolvedValueOnce({ allowed: false, retryAfter: 60 });
    const result = await dispatch(["hello"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(429);
    expect(mocks.checkSightengineText).not.toHaveBeenCalled();
  });
});

describe("moderation result", () => {
  const none = { ...ok.matches };
  it("flags harm categories but not contact details, links or medicine names on their own", () => {
    const contact = moderationResult({ operations: 1, matches: { ...none, personal: [{ type: "email", match: "a@b.co" }], link: [{ type: "url", match: "https://x.y" }], medical: [{ type: "drug", match: "aspirin" }] } });
    expect(contact.flagged).toBe(false);
    expect(contact.categories).toMatchObject({ personal: true, link: true, medical: true, profanity: false });
    const insult = moderationResult({ operations: 1, matches: { ...none, profanity: [{ type: "insult", intensity: "low", match: "stupid", start: 8, end: 13 }] } });
    expect(insult.flagged).toBe(true);
  });

  it("reports a category Sightengine did not return as null, not as clean", () => {
    const result = moderationResult({ operations: 1, matches: { ...none, spam: null } });
    expect(result.categories.spam).toBeNull();
    expect(result.matches.spam).toEqual([]);
  });
});
