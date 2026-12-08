export const FISH_AUDIO_BASE_URL = "https://api.fish.audio";

export const SPEECH_RESPONSE_FORMATS = ["mp3", "wav", "opus", "pcm"] as const;
export type SpeechResponseFormat = (typeof SPEECH_RESPONSE_FORMATS)[number];

export const SPEECH_CONTENT_TYPES: Record<SpeechResponseFormat, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  opus: "audio/opus",
  pcm: "audio/pcm",
};

export interface FishCredential {
  secret: string;
}

export interface FishSpeechInput {
  text: string;
  voice?: string;
  format: SpeechResponseFormat;
  speed?: number;
}

export interface FishTranscription {
  text: string;
  duration?: number;
  language?: string;
}

export class AudioProviderError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly providerMessage?: string, readonly retryAfter?: string) {
    super(message);
    this.name = "AudioProviderError";
  }
}

/** Fish TTS request body. The model is selected with the `model` header, not the body. */
export function buildFishSpeechBody(input: FishSpeechInput) {
  const body: Record<string, unknown> = { text: input.text, format: input.format };
  if (input.voice !== undefined) body.reference_id = input.voice;
  if (input.speed !== undefined) body.prosody = { speed: input.speed, normalize_loudness: true };
  return body;
}

async function providerError(response: Response, operation: string) {
  const text = await response.text().catch(() => "");
  let providerMessage: string | undefined;
  let code: string | undefined;
  try {
    const parsed = JSON.parse(text) as { message?: unknown; code?: unknown };
    if (typeof parsed.message === "string") providerMessage = parsed.message.slice(0, 200);
    if (typeof parsed.code === "string" && /^[a-z_]{1,60}$/.test(parsed.code)) code = parsed.code;
  } catch { /* Fish returns plain text for some edge-network errors. */ }
  return new AudioProviderError(`Fish Audio ${operation} failed`, response.status, code ?? `upstream_${response.status}`, providerMessage, response.headers.get("retry-after") ?? undefined);
}

/** Returns the audio stream unread, so bytes reach the client as Fish produces them. */
export async function fishSpeech(credential: FishCredential, upstreamModel: string, body: Record<string, unknown>, signal: AbortSignal) {
  const response = await fetch(`${FISH_AUDIO_BASE_URL}/v1/tts`, {
    method: "POST",
    headers: { authorization: `Bearer ${credential.secret}`, "content-type": "application/json", model: upstreamModel },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await providerError(response, "speech synthesis");
  if (!response.body) throw new AudioProviderError("Fish Audio returned an empty speech response", 502, "upstream_invalid_response");
  return { body: response.body, contentType: response.headers.get("content-type") };
}

export async function fishTranscribe(credential: FishCredential, upstreamModel: string, file: File, language: string | undefined, signal: AbortSignal): Promise<FishTranscription> {
  const form = new FormData();
  form.append("audio", file, file.name || "audio");
  if (language) form.append("language", language);
  form.append("diarize", "false");
  const response = await fetch(`${FISH_AUDIO_BASE_URL}/v1/asr`, {
    method: "POST",
    headers: { authorization: `Bearer ${credential.secret}`, model: upstreamModel },
    body: form,
    signal,
  });
  if (!response.ok) throw await providerError(response, "transcription");
  const value = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
  if (!value || typeof value.text !== "string") throw new AudioProviderError("Fish Audio returned an invalid transcription", 502, "upstream_invalid_response");
  const result: FishTranscription = { text: value.text };
  if (typeof value.duration === "number" && Number.isFinite(value.duration)) result.duration = value.duration;
  if (typeof value.language_code === "string" && value.language_code) result.language = value.language_code;
  return result;
}
