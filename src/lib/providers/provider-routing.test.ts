import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProviderCredentials: vi.fn(),
  getDb: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  cursor: vi.fn(),
  collections: new Map<string, any>(),
}));

vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/coordination", () => ({
  checkAdmission: mocks.checkAdmission,
  releaseAdmission: mocks.releaseAdmission,
  getKv: () => ({ incr: mocks.cursor }),
}));

import { AudioProviderError } from "./fish-audio";
import { classifyAudioFailure, dispatchProviderRequest, parseRetryAfterSeconds, rotateFrom, selectAudioCandidates, streamWithRelease } from "./provider-routing";

const model = { id: "fish/s3-pro-free", provider: "fish" as const, upstream: "s3-pro-free" };

function collection(name: string) {
  if (!mocks.collections.has(name)) {
    mocks.collections.set(name, {
      find: vi.fn(() => ({ toArray: vi.fn(async () => []) })),
      updateOne: vi.fn(async () => ({})),
      insertOne: vi.fn(async () => ({})),
    });
  }
  return mocks.collections.get(name);
}

function credential(slot: number) {
  return { provider: "fish", label: `Fish ${slot}`, slot, secret: `secret-${slot}`, fingerprint: `fp${slot}` };
}

describe("rotateFrom", () => {
  it("starts each request one credential further along and wraps around", () => {
    expect(rotateFrom(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
    expect(rotateFrom(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    expect(rotateFrom(["a", "b", "c"], 4)).toEqual(["b", "c", "a"]);
    expect(rotateFrom(["a", "b", "c"], -1)).toEqual(["c", "a", "b"]);
    expect(rotateFrom(["solo"], 9)).toEqual(["solo"]);
  });
});

describe("selectAudioCandidates", () => {
  it("drops paused, invalid, cooling-down and unavailable credentials for this model", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    const credentials = [1, 2, 3, 4, 5, 6].map((slot) => ({ fingerprint: `fp${slot}`, slot }));
    const health = new Map([
      ["fp2", { paused: true }],
      ["fp3", { authStatus: "invalid" }],
      ["fp4", { cooldownUntil: new Date(now + 60_000) }],
    ]);
    const bindings = new Map([
      ["fp5", { status: "unavailable" }],
      ["fp6", { cooldownUntil: new Date(now - 1) }],
    ]);
    expect(selectAudioCandidates(credentials, health, bindings, now).map((c) => c.slot)).toEqual([1, 6]);
  });
});

describe("classifyAudioFailure", () => {
  it("invalidates a 401 key and never retries a 400 request", () => {
    expect(classifyAudioFailure(401)).toMatchObject({ retry: true, invalidKey: true, bindingUnavailable: true });
    expect(classifyAudioFailure(400)).toMatchObject({ retry: false, invalidKey: false, cooldownMs: 0 });
  });

  it("benches a credit-exhausted key for an hour and bounds Retry-After", () => {
    expect(classifyAudioFailure(402)).toMatchObject({ retry: true, cooldownMs: 3_600_000 });
    expect(classifyAudioFailure(429, "12")).toMatchObject({ retry: true, cooldownMs: 12_000 });
    expect(classifyAudioFailure(429, "9999")).toMatchObject({ retry: true, cooldownMs: 300_000 });
    expect(classifyAudioFailure(503)).toMatchObject({ retry: true, cooldownMs: 30_000 });
  });

  it("parses Retry-After in seconds and HTTP dates", () => {
    expect(parseRetryAfterSeconds("5")).toBe(5);
    expect(parseRetryAfterSeconds(undefined)).toBeUndefined();
    expect(parseRetryAfterSeconds(new Date(Date.now() + 20_000).toUTCString())).toBeGreaterThanOrEqual(19);
  });
});

describe("dispatchProviderRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.collections.clear();
    mocks.getDb.mockResolvedValue({ collection });
    mocks.getProviderCredentials.mockResolvedValue([credential(1), credential(2), credential(3)]);
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.cursor.mockResolvedValue(0);
  });

  const input = (call: any) => ({ requestId: "fr_1", clientId: "client-1", protocol: "audio.speech" as const, model, call });

  it("rotates past a credit-exhausted key and returns the next credential's result", async () => {
    const call = vi.fn()
      .mockRejectedValueOnce(new AudioProviderError("Fish Audio speech synthesis failed", 402, "upstream_402", "Insufficient API credit"))
      .mockResolvedValueOnce("audio-from-slot-2");
    const result = await dispatchProviderRequest(input(call));
    expect(result).toMatchObject({ ok: true, value: "audio-from-slot-2", credential: { slot: 2 } });
    expect(call.mock.calls.map((args) => args[0])).toEqual([expect.objectContaining({ secret: "secret-1" }), expect.objectContaining({ secret: "secret-2" })]);
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(1);
    const bindingUpdate = collection("audio_bindings").updateOne.mock.calls[0];
    expect(bindingUpdate[0]).toEqual({ provider: "fish", model: "s3-pro-free", fingerprint: "fp1" });
    expect(bindingUpdate[1].$set.cooldownUntil).toBeInstanceOf(Date);
  });

  it("reaches a funded credential even after several zero-balance keys have failed", async () => {
    mocks.getProviderCredentials.mockResolvedValue([2, 3, 4, 5, 6, 1].map(credential));
    const creditError = () => new AudioProviderError("Fish Audio transcription failed", 402, "upstream_402", "Insufficient API credit");
    const call = vi.fn()
      .mockRejectedValueOnce(creditError())
      .mockRejectedValueOnce(creditError())
      .mockRejectedValueOnce(creditError())
      .mockRejectedValueOnce(creditError())
      .mockRejectedValueOnce(creditError())
      .mockResolvedValueOnce("funded");
    const result = await dispatchProviderRequest(input(call));
    expect(result).toMatchObject({ ok: true, value: "funded", credential: { slot: 1 } });
    expect(call).toHaveBeenCalledTimes(6);
  });

  it("stops at once on a request error from Fish, without touching other credentials", async () => {
    const call = vi.fn().mockRejectedValue(new AudioProviderError("Fish Audio speech synthesis failed", 400, "upstream_400", "Reference not found"));
    const result = await dispatchProviderRequest(input(call));
    expect(call).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      expect(await result.response.json()).toMatchObject({ error: { code: "invalid_audio_request" } });
    }
  });

  it("returns 503 after every healthy credential fails with a retryable error", async () => {
    const call = vi.fn().mockRejectedValue(new AudioProviderError("Fish Audio speech synthesis failed", 503, "upstream_503"));
    const result = await dispatchProviderRequest(input(call));
    expect(call).toHaveBeenCalledTimes(3);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
  });

  it("returns 429 when every account is busy, without calling Fish", async () => {
    mocks.checkAdmission.mockResolvedValue({ allowed: false, retryAfter: 2 });
    const call = vi.fn();
    const result = await dispatchProviderRequest(input(call));
    expect(call).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(429);
  });

  it("reports 503 when no credential is configured", async () => {
    mocks.getProviderCredentials.mockResolvedValue([]);
    const result = await dispatchProviderRequest(input(vi.fn()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(503);
  });

  it("holds the admission lease until a streamed body is fully read", async () => {
    const result = await dispatchProviderRequest(input(vi.fn().mockResolvedValue("stream")));
    expect(result.ok).toBe(true);
    expect(mocks.releaseAdmission).not.toHaveBeenCalled();
    if (result.ok) await result.release();
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(1);
  });
});

describe("streamWithRelease", () => {
  it("passes chunks through and releases once when the source ends", async () => {
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.enqueue(new Uint8Array([2, 3]));
        controller.close();
      },
    });
    const release = vi.fn(async () => undefined);
    const chunks: number[] = [];
    for await (const chunk of streamWithRelease(source, release)) chunks.push(...chunk);
    expect(chunks).toEqual([1, 2, 3]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("releases when the client cancels mid-stream", async () => {
    const source = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array([7])); } });
    const release = vi.fn(async () => undefined);
    const stream = streamWithRelease(source, release);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel("client disconnected");
    expect(release).toHaveBeenCalledTimes(1);
  });
});
