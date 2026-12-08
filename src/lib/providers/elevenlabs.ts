import { AudioProviderError } from "@/lib/providers/errors";

export const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";
/** Sarah, a premade voice. Voice Library voices are not usable through the API on the Free plan, premade voices are. */
export const ELEVENLABS_DEFAULT_VOICE = "EXAVITQu4vr4xnSDxMaL";
export const ELEVENLABS_SPEED_RANGE = { minimum: 0.7, maximum: 1.2 } as const;

const OUTPUT_FORMAT: Record<"mp3" | "opus" | "pcm", { query: string; contentType: string }> = {
  mp3: { query: "mp3_44100_128", contentType: "audio/mpeg" },
  opus: { query: "opus_48000_128", contentType: "audio/opus" },
  pcm: { query: "pcm_24000", contentType: "audio/pcm" },
};

const QUOTA_CODES = new Set(["quota_exceeded", "insufficient_credits", "insufficient_credit", "payment_required"]);
const AUTH_CODES = new Set(["invalid_api_key", "unauthorized", "detected_unusual_activity"]);
const CAPABILITY_CODES = new Set(["missing_permissions", "feature_not_available", "voice_limit_reached", "paid_plan_required", "can_not_use_instant_voice_cloning"]);
const RATE_CODES = new Set(["too_many_concurrent_requests", "system_busy", "rate_limit_exceeded"]);
const NOT_FOUND_CODES = new Set(["voice_not_found", "model_not_found", "not_found"]);

const ISO_639_3: Record<string, string> = {
  eng: "en", vie: "vi", spa: "es", fra: "fr", deu: "de", ita: "it", por: "pt", nld: "nl", pol: "pl", rus: "ru",
  jpn: "ja", kor: "ko", zho: "zh", cmn: "zh", ara: "ar", hin: "hi", tur: "tr", swe: "sv", ind: "id", tha: "th",
};

export interface ElevenSpeechInput {
  voice: string;
  text: string;
  format: "mp3" | "opus" | "pcm";
  speed?: number;
}

export function elevenVendorCode(body: string): { code: string | null; message: string | null } {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown; message?: unknown };
    const detail = parsed.detail;
    if (detail && typeof detail === "object") {
      const record = detail as { status?: unknown; code?: unknown; message?: unknown };
      const code = typeof record.status === "string" ? record.status : typeof record.code === "string" ? record.code : null;
      return { code, message: typeof record.message === "string" ? record.message.slice(0, 200) : null };
    }
    if (typeof detail === "string") return { code: null, message: detail.slice(0, 200) };
    if (typeof parsed.message === "string") return { code: null, message: parsed.message.slice(0, 200) };
  } catch { /* non-JSON error bodies carry no code */ }
  return { code: null, message: null };
}

/**
 * Classifies an ElevenLabs failure. The vendor code is read before the HTTP status,
 * because a 403 can describe an invalid output format rather than a bad key.
 */
export function elevenHttpError(status: number, body: string, retryAfter?: string): AudioProviderError {
  const { code, message } = elevenVendorCode(body);
  const detail = message ?? code ?? undefined;
  if (status === 402 || (code && QUOTA_CODES.has(code))) return new AudioProviderError("ElevenLabs reports the plan's characters are used up", 402, "quota", detail);
  if (code && AUTH_CODES.has(code)) return new AudioProviderError("ElevenLabs rejected the API key", 401, "auth", detail);
  if (code && CAPABILITY_CODES.has(code)) return new AudioProviderError(`ElevenLabs refuses this request on the account (${code})`, 400, "capability", detail);
  if (code && (code === "validation_error" || code.startsWith("invalid_"))) return new AudioProviderError(`ElevenLabs rejected the request (${code})`, 400, "invalid_request", detail);
  if (code && NOT_FOUND_CODES.has(code) || status === 404) return new AudioProviderError("ElevenLabs could not find the requested voice or model", 400, "not_found", detail);
  if (status === 401 || status === 403) return new AudioProviderError(`ElevenLabs HTTP ${status}`, 401, "auth", detail);
  if (status === 429 || (code && RATE_CODES.has(code))) return new AudioProviderError("ElevenLabs rate limited the request", 429, "rate_limited", detail, retryAfter);
  if (status === 408) return new AudioProviderError("ElevenLabs timed out", 408, "timeout", detail, retryAfter);
  if (status === 413) return new AudioProviderError("ElevenLabs rejected the file as too large", 413, "request_too_large", detail);
  if (status >= 500) return new AudioProviderError(`ElevenLabs HTTP ${status}`, 503, "upstream_unavailable", detail, retryAfter);
  return new AudioProviderError(`ElevenLabs HTTP ${status}`, 400, "invalid_request", detail);
}

async function elevenError(response: Response) {
  return elevenHttpError(response.status, await response.text().catch(() => ""), response.headers.get("retry-after") ?? undefined);
}

/** Streams the synthesized audio as ElevenLabs produces it. The caller decides the format; WAV is not offered by this provider. */
export async function elevenSpeech(credential: { secret: string }, modelId: string, input: ElevenSpeechInput, signal: AbortSignal) {
  const format = OUTPUT_FORMAT[input.format];
  const voiceSettings: Record<string, unknown> = { stability: 0.5, similarity_boost: 0.85, style: 0, use_speaker_boost: true };
  if (input.speed !== undefined) voiceSettings.speed = input.speed;
  const response = await fetch(`${ELEVENLABS_BASE_URL}/v1/text-to-speech/${encodeURIComponent(input.voice)}?output_format=${format.query}`, {
    method: "POST",
    headers: { "xi-api-key": credential.secret, "content-type": "application/json", accept: format.contentType },
    body: JSON.stringify({ text: input.text, model_id: modelId, voice_settings: voiceSettings }),
    signal,
  });
  if (!response.ok) throw await elevenError(response);
  if (!response.body) throw new AudioProviderError("ElevenLabs returned an empty speech response", 502, "upstream_invalid_response");
  return { body: response.body, contentType: format.contentType };
}

export async function elevenTranscribe(credential: { secret: string }, modelId: string, file: File, language: string | undefined, signal: AbortSignal) {
  const form = new FormData();
  form.append("model_id", modelId);
  form.append("file", file, file.name || "audio");
  form.append("timestamps_granularity", "none");
  form.append("tag_audio_events", "false");
  if (language) form.append("language_code", language);
  const response = await fetch(`${ELEVENLABS_BASE_URL}/v1/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": credential.secret },
    body: form,
    signal,
  });
  if (!response.ok) throw await elevenError(response);
  const value = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
  if (!value || typeof value.text !== "string") throw new AudioProviderError("ElevenLabs returned an invalid transcription", 502, "upstream_invalid_response");
  const result: { text: string; duration?: number; language?: string } = { text: value.text.trim() };
  if (typeof value.audio_duration_secs === "number" && Number.isFinite(value.audio_duration_secs)) result.duration = value.audio_duration_secs;
  if (typeof value.language_code === "string" && value.language_code) result.language = ISO_639_3[value.language_code] ?? value.language_code;
  return result;
}
