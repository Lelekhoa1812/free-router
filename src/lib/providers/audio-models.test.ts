import { afterEach, describe, expect, it, vi } from "vitest";
import { SPEECH_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { checkSpeechForModel, speechCallFor } from "./audio-models";
import { ELEVENLABS_DEFAULT_VOICE } from "./elevenlabs";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

const request = (overrides: Record<string, unknown> = {}) => ({ model: "x", input: "Hi", response_format: "mp3" as const, ...overrides });

describe("checkSpeechForModel", () => {
  it("keeps ElevenLabs inside its formats and speed range", () => {
    const eleven = SPEECH_MODEL_BY_ID.get("elevenlabs/eleven_v3")!;
    expect(checkSpeechForModel(eleven, request({ response_format: "wav" }))).toMatchObject({ code: "unsupported_parameter", param: "response_format" });
    expect(checkSpeechForModel(eleven, request({ speed: 1.5 }))).toMatchObject({ code: "invalid_speed" });
    expect(checkSpeechForModel(eleven, request({ speed: 0.7, response_format: "opus" }))).toBeNull();
  });

  it("leaves Fish Audio's wider rules unchanged", () => {
    const fish = SPEECH_MODEL_BY_ID.get("fish/s3-pro")!;
    expect(checkSpeechForModel(fish, request({ response_format: "wav", speed: 1.5 }))).toBeNull();
  });
});

describe("speechCallFor", () => {
  it("uses the premade default voice when none is given, and sends the ElevenLabs model", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2]), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const model = SPEECH_MODEL_BY_ID.get("elevenlabs/eleven_flash_v2_5")!;
    const result = await speechCallFor(model, request())({ secret: "xi" }, new AbortController().signal);
    expect(result.contentType).toBe("audio/mpeg");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/v1/text-to-speech/${ELEVENLABS_DEFAULT_VOICE}?`);
    expect(JSON.parse(String(init.body)).model_id).toBe("eleven_flash_v2_5");
  });

  it("sends the requested voice to ElevenLabs", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2]), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await speechCallFor(SPEECH_MODEL_BY_ID.get("elevenlabs/eleven_v3")!, request({ voice: "abc123XYZ" }))({ secret: "xi" }, new AbortController().signal);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain("/v1/text-to-speech/abc123XYZ?");
  });
});
