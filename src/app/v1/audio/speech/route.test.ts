import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  getProviderCredentials: vi.fn(),
  getDb: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  cursor: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getKv: () => ({ incr: mocks.cursor }) }));

import { POST } from "./route";

const originalFetch = globalThis.fetch;

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/audio/speech", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: JSON.stringify(body) });
}

function collection() {
  return {
    find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })),
    updateOne: vi.fn().mockResolvedValue({}),
    insertOne: vi.fn().mockResolvedValue({}),
  };
}

describe("POST /v1/audio/speech", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "fish", label: "Fish 1", slot: 1, secret: "fish-secret", fingerprint: "fp1" }]);
    const db = { collection: vi.fn(() => collection()) };
    mocks.getDb.mockResolvedValue(db);
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.cursor.mockResolvedValue(0);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("streams Fish's audio to the client and maps the requested format", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([73, 68, 51]), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const response = await POST(request({ model: "fish/s3-pro-free", input: "Hello there.", response_format: "mp3", speed: 1.5 }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("fish/s3-pro-free");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([73, 68, 51]));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fish.audio/v1/tts");
    expect(init.headers).toMatchObject({ authorization: "Bearer fish-secret", model: "s3-pro-free" });
    expect(JSON.parse(String(init.body))).toEqual({ text: "Hello there.", format: "mp3", prosody: { speed: 1.5, normalize_loudness: true } });
  });

  it("rejects an unknown model and unsupported fields before calling Fish", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect((await POST(request({ model: "fr-auto", input: "Hi" }))).status).toBe(404);
    expect((await POST(request({ model: "fish/s3-pro", input: "Hi", instructions: "whisper" }))).status).toBe(400);
    expect((await POST(request({ model: "fish/s3-pro", input: "Hi", response_format: "aac" }))).status).toBe(400);
    expect((await POST(request({ model: "fish/s3-pro", input: "Hi", speed: 3 }))).status).toBe(400);
    expect((await POST(request({ model: "fish/s3-pro", input: "Hi", voice: "../etc" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails over from a zero-balance paid key to the next healthy key", async () => {
    mocks.getProviderCredentials.mockResolvedValue([
      { provider: "fish", label: "Fish 1", slot: 1, secret: "empty-key", fingerprint: "fp1" },
      { provider: "fish", label: "Fish 2", slot: 2, secret: "funded-key", fingerprint: "fp2" },
    ]);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const key = (init.headers as Record<string, string>).authorization;
      if (key === "Bearer empty-key") return new Response(JSON.stringify({ status: 402, message: "Insufficient API credit" }), { status: 402 });
      return new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const response = await POST(request({ model: "fish/s3-pro", input: "Hello." }));
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map((call) => ((call[1] as RequestInit).headers as Record<string, string>).authorization)).toEqual(["Bearer empty-key", "Bearer funded-key"]);
    await response.arrayBuffer();
  });

  it("returns a client error for a Fish request rejection and does not retry it", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 400, message: "Reference not found" }), { status: 400 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const response = await POST(request({ model: "fish/s3-pro-free", input: "Hi", voice: "0000000000000000000000000000dead" }));
    expect(response.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_audio_request", message: expect.stringContaining("Reference not found") } });
  });

  it("refuses WAV for ElevenLabs before any provider call, and sends the default voice when none is given", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([73, 68, 51]), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "elevenlabs", label: "ElevenLabs 1", slot: 1, secret: "xi-secret", fields: {}, fingerprint: "fp1" }]);
    const wav = await POST(request({ model: "elevenlabs/eleven_v3", input: "Hi", response_format: "wav" }));
    expect(wav.status).toBe(400);
    expect(await wav.json()).toMatchObject({ error: { param: "response_format" } });
    expect(fetchMock).not.toHaveBeenCalled();

    const ok = await POST(request({ model: "elevenlabs/eleven_flash_v2_5", input: "Hello from ElevenLabs." }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("audio/mpeg");
    await ok.arrayBuffer();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128");
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("xi-secret");
  });
});
