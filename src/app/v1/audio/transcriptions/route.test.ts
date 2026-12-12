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

function multipart(fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new Request("https://freerouter.test/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer sk-fr-test" }, body: form });
}

function audioFile(name = "clip.mp3") {
  return new File([new Uint8Array([255, 251, 144, 0])], name, { type: "audio/mpeg" });
}

function collection() {
  return {
    find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })),
    updateOne: vi.fn().mockResolvedValue({}),
    insertOne: vi.fn().mockResolvedValue({}),
  };
}

describe("POST /v1/audio/transcriptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "fish", label: "Fish 1", slot: 1, secret: "fish-secret", fingerprint: "fp1" }]);
    mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection()) });
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.cursor.mockResolvedValue(0);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("uploads the file to Fish and returns an OpenAI-style transcript", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: "Hello there.", duration: 1.2, language_code: "en", segments: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const response = await POST(multipart({ file: audioFile(), model: "fish/transcribe-2-pro", language: "en" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "Hello there.", duration: 1.2, language: "en" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fish.audio/v1/asr");
    expect(init.headers).toMatchObject({ authorization: "Bearer fish-secret", model: "transcribe-2-pro" });
  });

  it("returns plain text when asked", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ text: "Plain." }), { status: 200 })) as unknown as typeof fetch;
    const response = await POST(multipart({ file: audioFile(), model: "fish/transcribe-2-pro", response_format: "text" }));
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("Plain.");
  });

  it("rejects non-multipart bodies, bad fields and unknown models before calling Fish", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const json = await POST(new Request("https://freerouter.test/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: "{}" }));
    expect(json.status).toBe(415);
    expect((await POST(multipart({ model: "fish/transcribe-2-pro" }))).status).toBe(400);
    expect((await POST(multipart({ file: audioFile(), model: "fish/transcribe-2-pro", prompt: "names" }))).status).toBe(400);
    expect((await POST(multipart({ file: audioFile(), model: "fish/transcribe-2-pro", language: "english please" }))).status).toBe(400);
    expect((await POST(multipart({ file: audioFile(), model: "whisper-1" }))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails over past a credit-exhausted key", async () => {
    mocks.getProviderCredentials.mockResolvedValue([
      { provider: "fish", label: "Fish 1", slot: 1, secret: "empty-key", fingerprint: "fp1" },
      { provider: "fish", label: "Fish 2", slot: 2, secret: "funded-key", fingerprint: "fp2" },
    ]);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if ((init.headers as Record<string, string>).authorization === "Bearer empty-key") return new Response(JSON.stringify({ status: 402, message: "Insufficient API credit" }), { status: 402 });
      return new Response(JSON.stringify({ text: "Recovered." }), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const response = await POST(multipart({ file: audioFile(), model: "fish/transcribe-2-pro" }));
    expect(await response.json()).toMatchObject({ text: "Recovered." });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
