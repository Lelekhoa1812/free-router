import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  checkSightengineText: vi.fn(),
  checkAdmission: vi.fn(),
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
vi.mock("@/lib/redis", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getRedis: () => ({ incr: async () => 1 }) }));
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

import { dispatchSightengineModeration } from "@/lib/providers/moderation-routing";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { ModerationProviderError } from "@/lib/providers/sightengine-moderation";

const model = { ...MODERATION_MODEL_BY_ID.get("sightengine/text-rules")!, status: "ready" as const };
const slot = (n: number, apiUser = `user${n}`) => ({ provider: "sightengine", slot: n, label: `s${n}`, fingerprint: `fp${n}`, secret: `secret${n}`, fields: { apiUser } });
const ok = { requestId: "req_ok", operations: 1, matches: { profanity: [], personal: [], link: [], drug: [], weapon: [], violence: [], "self-harm": [], medical: [], extremism: [], spam: [], "content-trade": [], "money-transaction": [] } };

async function dispatch(inputs: string[]) {
  return dispatchSightengineModeration({ requestId: "fr_test", clientId: "client-1", model, inputs, lang: "en" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  mocks.health = [];
  mocks.updates = [];
  mocks.inserts = [];
  mocks.getProviderCredentials.mockResolvedValue([slot(1), slot(2)]);
  mocks.checkAdmission.mockResolvedValue({ allowed: true });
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
    expect(mocks.releaseAdmission).toHaveBeenCalledOnce();
    expect(mocks.updates.find((entry) => entry.collection === "credential_health")?.update.$set).toMatchObject({ authStatus: "healthy" });
    expect(mocks.inserts.at(-1)).toMatchObject({ status: "completed", protocol: "moderation", provider: "sightengine", usage: { total: 1 } });
  });

  it("marks a slot invalid after a 401 and fails over to the next slot", async () => {
    mocks.checkSightengineText
      .mockRejectedValueOnce(new ModerationProviderError(401, "invalid_credentials", "rejected"))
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
      .mockRejectedValueOnce(new ModerationProviderError(429, "upstream_rate_limited", "limited", "45"))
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
    mocks.checkSightengineText.mockRejectedValueOnce(new ModerationProviderError(400, "invalid_text", "rejected"));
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
});
