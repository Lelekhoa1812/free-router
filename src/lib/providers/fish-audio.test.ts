import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioProviderError, buildFishSpeechBody, fishSpeech, fishTranscribe } from "./fish-audio";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("buildFishSpeechBody", () => {
  it("maps speech fields to Fish's TTS body and omits unset optional fields", () => {
    expect(buildFishSpeechBody({ text: "Hello", format: "opus" })).toEqual({ text: "Hello", format: "opus" });
    expect(buildFishSpeechBody({ text: "Hi", format: "mp3", voice: "abc123", speed: 1.25 })).toEqual({
      text: "Hi",
      format: "mp3",
      reference_id: "abc123",
      prosody: { speed: 1.25, normalize_loudness: true },
    });
  });
});

describe("fishSpeech", () => {
  it("sends the bearer key and model header, and returns the audio stream unread", async () => {
    const fetchMock = stubFetch(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    const result = await fishSpeech({ secret: "fish-secret" }, "s3-pro-free", { text: "Hi", format: "mp3" }, new AbortController().signal);
    expect(result.contentType).toBe("audio/mpeg");
    expect(result.body).toBeInstanceOf(ReadableStream);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fish.audio/v1/tts");
    expect(init.headers).toMatchObject({ authorization: "Bearer fish-secret", model: "s3-pro-free", "content-type": "application/json" });
  });

  it("surfaces Fish's status and message for failover and client errors", async () => {
    stubFetch(new Response(JSON.stringify({ status: 402, message: "Insufficient API credit" }), { status: 402, headers: { "content-type": "application/json" } }));
    const error = await fishSpeech({ secret: "k" }, "s3-pro", { text: "Hi", format: "mp3" }, new AbortController().signal).catch((e) => e);
    expect(error).toBeInstanceOf(AudioProviderError);
    expect(error).toMatchObject({ status: 402, code: "upstream_402", providerMessage: "Insufficient API credit" });
  });

  it("keeps a machine-readable code and Retry-After from a 429", async () => {
    stubFetch(new Response(JSON.stringify({ message: "slow down", code: "rate_limited" }), { status: 429, headers: { "retry-after": "7" } }));
    const error = await fishSpeech({ secret: "k" }, "s3-pro", { text: "Hi", format: "mp3" }, new AbortController().signal).catch((e) => e);
    expect(error).toMatchObject({ status: 429, code: "rate_limited", retryAfter: "7" });
  });
});

describe("fishTranscribe", () => {
  it("posts the audio as multipart and normalizes the transcript", async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ text: "Hello there.", duration: 2.5, language_code: "en", segments: [], request_id: "r" }), { status: 200, headers: { "content-type": "application/json" } }));
    const file = new File([new Uint8Array([9, 9])], "clip.mp3", { type: "audio/mpeg" });
    const result = await fishTranscribe({ secret: "fish-secret" }, "transcribe-2-pro", file, "en", new AbortController().signal);
    expect(result).toEqual({ text: "Hello there.", duration: 2.5, language: "en" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.fish.audio/v1/asr");
    expect(init.headers).toMatchObject({ authorization: "Bearer fish-secret", model: "transcribe-2-pro" });
    const form = init.body as FormData;
    expect(form.get("audio")).toBeInstanceOf(File);
    expect(form.get("language")).toBe("en");
    expect(form.get("diarize")).toBe("false");
  });

  it("rejects a response without transcript text", async () => {
    stubFetch(new Response(JSON.stringify({ duration: 1 }), { status: 200 }));
    const file = new File([new Uint8Array([1])], "a.wav", { type: "audio/wav" });
    await expect(fishTranscribe({ secret: "k" }, "transcribe-2-pro", file, undefined, new AbortController().signal)).rejects.toMatchObject({ status: 502, code: "upstream_invalid_response" });
  });
});
