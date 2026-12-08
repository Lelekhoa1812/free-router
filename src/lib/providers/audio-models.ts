import type { AudioValidationError, SpeechRequest } from "@/lib/audio-requests";
import type { SpeechModelProfile, TranscriptionModelProfile } from "@/lib/models/audio-catalog";
import { ELEVENLABS_DEFAULT_VOICE, ELEVENLABS_SPEED_RANGE, elevenSpeech, elevenTranscribe } from "@/lib/providers/elevenlabs";
import { buildFishSpeechBody, fishSpeech, fishTranscribe, type FishTranscription } from "@/lib/providers/fish-audio";

export type SpeechCall = (credential: { secret: string }, signal: AbortSignal) => Promise<{ body: ReadableStream<Uint8Array>; contentType: string | null }>;
export type TranscriptionCall = (credential: { secret: string }, signal: AbortSignal) => Promise<FishTranscription>;

/** Model-specific rules that the shared speech validator cannot know about. */
export function checkSpeechForModel(model: SpeechModelProfile, request: SpeechRequest): AudioValidationError | null {
  if (model.provider === "elevenlabs") {
    if (request.response_format === "wav") return { message: "response_format wav is not available for ElevenLabs models; use mp3, opus or pcm.", code: "unsupported_parameter", param: "response_format" };
    if (request.speed !== undefined && (request.speed < ELEVENLABS_SPEED_RANGE.minimum || request.speed > ELEVENLABS_SPEED_RANGE.maximum)) {
      return { message: `speed must be from ${ELEVENLABS_SPEED_RANGE.minimum} to ${ELEVENLABS_SPEED_RANGE.maximum} for ElevenLabs models.`, code: "invalid_speed", param: "speed" };
    }
  }
  return null;
}

export function speechCallFor(model: SpeechModelProfile, request: SpeechRequest): SpeechCall {
  if (model.provider === "elevenlabs") {
    const voice = request.voice ?? ELEVENLABS_DEFAULT_VOICE;
    const format = request.response_format === "wav" ? "mp3" : request.response_format;
    return async (credential, signal) => elevenSpeech(credential, model.upstream, { voice, text: request.input, format, speed: request.speed }, signal);
  }
  const body = buildFishSpeechBody({ text: request.input, voice: request.voice, format: request.response_format, speed: request.speed });
  return async (credential, signal) => fishSpeech(credential, model.upstream, body, signal);
}

export function transcriptionCallFor(model: TranscriptionModelProfile, file: File, language: string | undefined): TranscriptionCall {
  if (model.provider === "elevenlabs") return (credential, signal) => elevenTranscribe(credential, model.upstream, file, language, signal);
  return (credential, signal) => fishTranscribe(credential, model.upstream, file, language, signal);
}
