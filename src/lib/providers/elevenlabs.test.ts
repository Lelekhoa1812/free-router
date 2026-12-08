import { afterEach, describe, expect, it, vi } from "vitest";
import { ELEVENLABS_DEFAULT_VOICE, elevenHttpError, elevenSpeech, elevenTranscribe, elevenVendorCode } from "./elevenlabs";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const signal = () => new AbortController().signal;

describe("elevenSpeech", () => {
  it("posts to the voice with the xi-api-key header and maps the output format", async () => {
    const fetchMock = stubFetch(new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } }));
    const result = await elevenSpeech({ secret: "xi-secret" }, "eleven_flash_v2_5", { voice: ELEVENLABS_DEFAULT_VOICE, text: "Hi", format: "mp3", speed: 1.1 }, signal());
    expect(result.contentType).toBe("audio/mpeg");
    expect(result.body).toBeInstanceOf(ReadableStream);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_DEFAULT_VOICE}?output_format=mp3_44100_128`);
    expect(init.headers).toMatchObject({ "xi-api-key": "xi-secret", "content-type": "application/json" });
    expect(JSON.parse(String(init.body))).toMatchObject({ text: "Hi", model_id: "eleven_flash_v2_5", voice_settings: { speed: 1.1, use_speaker_boost: true } });
  });

  it("maps opus and pcm to their ElevenLabs formats and never requests WAV", async () => {
    const fetchMock = stubFetch(new Response(new Uint8Array([1]), { status: 200 }));
    const opus = await elevenSpeech({ secret: "k" }, "eleven_v3", { voice: "v1", text: "a", format: "opus" }, signal());
    expect(opus.contentType).toBe("audio/opus");
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain("output_format=opus_48000_128");
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })) as unknown as typeof fetch;
    const pcm = await elevenSpeech({ secret: "k" }, "eleven_v3", { voice: "v1", text: "a", format: "pcm" }, signal());
    expect(pcm.contentType).toBe("audio/pcm");
  });
});

describe("elevenHttpError", () => {
  it.each([
    ["402 is quota", 402, "", "quota", 402],
    ["quota_exceeded on a 401 is quota, not a bad key", 401, JSON.stringify({ detail: { status: "quota_exceeded", message: "Out of characters" } }), "quota", 402],
    ["invalid_api_key is auth", 401, JSON.stringify({ detail: { status: "invalid_api_key", message: "bad key" } }), "auth", 401],
    ["an invalid output format on a 403 is a request error, not auth", 403, JSON.stringify({ detail: { type: "validation_error", code: "invalid_output_format", message: "Invalid output format 'wav'" } }), "invalid_request", 400],
    ["a missing permission is a refused request", 403, JSON.stringify({ detail: { status: "missing_permissions", message: "Voice library voices need a paid plan" } }), "capability", 400],
    ["an unknown voice is a request error", 404, JSON.stringify({ detail: { status: "voice_not_found" } }), "not_found", 400],
    ["rate limits keep Retry-After", 429, "", "rate_limited", 429],
    ["concurrency limits are rate limits", 429, JSON.stringify({ detail: { status: "too_many_concurrent_requests" } }), "rate_limited", 429],
    ["server errors are retryable upstream failures", 500, "", "upstream_unavailable", 503],
  ])("%s", (_name, status, body, code, mapped) => {
    const error = elevenHttpError(status, body, status === 429 ? "5" : undefined);
    expect(error.code).toBe(code);
    expect(error.status).toBe(mapped);
  });

  it("reads the vendor code and message from ElevenLabs' detail object", () => {
    expect(elevenVendorCode(JSON.stringify({ detail: { status: "quota_exceeded", message: "Out of characters" } }))).toEqual({ code: "quota_exceeded", message: "Out of characters" });
    expect(elevenVendorCode("not json")).toEqual({ code: null, message: null });
  });
});

describe("elevenTranscribe", () => {
  it("sends scribe_v2 as multipart with plain-text options and maps the language to two letters", async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ text: " Hello there. ", language_code: "eng", audio_duration_secs: 2.4, words: [] }), { status: 200 }));
    const file = new File([new Uint8Array([9, 9])], "clip.mp3", { type: "audio/mpeg" });
    const result = await elevenTranscribe({ secret: "xi-secret" }, "scribe_v2", file, "en", signal());
    expect(result).toEqual({ text: "Hello there.", duration: 2.4, language: "en" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(init.headers).toMatchObject({ "xi-api-key": "xi-secret" });
    const form = init.body as FormData;
    expect(form.get("model_id")).toBe("scribe_v2");
    expect(form.get("timestamps_granularity")).toBe("none");
    expect(form.get("tag_audio_events")).toBe("false");
    expect(form.get("language_code")).toBe("en");
    expect(form.get("file")).toBeInstanceOf(File);
  });

  it("classifies a failed transcription and rejects a response without text", async () => {
    stubFetch(new Response(JSON.stringify({ detail: { status: "quota_exceeded" } }), { status: 401 }));
    const file = new File([new Uint8Array([1])], "a.wav", { type: "audio/wav" });
    await expect(elevenTranscribe({ secret: "k" }, "scribe_v2", file, undefined, signal())).rejects.toMatchObject({ status: 402, code: "quota" });
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    await expect(elevenTranscribe({ secret: "k" }, "scribe_v2", file, undefined, signal())).rejects.toMatchObject({ status: 502, code: "upstream_invalid_response" });
  });
});
