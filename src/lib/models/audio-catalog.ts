export type AudioProvider = "fish" | "elevenlabs";

export interface SpeechModelProfile {
  id: string;
  kind: "speech";
  provider: AudioProvider;
  upstream: string;
  label: string;
  /** Free-tier models are served without account credit, within the provider's fair-use limits. */
  tier: "free" | "credit";
  status: "ready" | "unavailable";
}

export interface TranscriptionModelProfile {
  id: string;
  kind: "transcription";
  provider: AudioProvider;
  upstream: string;
  label: string;
  tier: "credit";
  status: "ready" | "unavailable";
}

/**
 * Explicit audio model bindings. Like the embedding catalog, these IDs are
 * concrete: no chat alias or automatic routing is valid on the audio routes.
 */
export const SPEECH_MODELS: SpeechModelProfile[] = [
  { id: "fish/s3-pro-free", kind: "speech", provider: "fish", upstream: "s3-pro-free", label: "Fish S3 Pro (free tier)", tier: "free", status: "ready" },
  { id: "fish/s3-pro", kind: "speech", provider: "fish", upstream: "s3-pro", label: "Fish S3 Pro", tier: "credit", status: "ready" },
  { id: "elevenlabs/eleven_v3", kind: "speech", provider: "elevenlabs", upstream: "eleven_v3", label: "ElevenLabs Eleven v3", tier: "credit", status: "ready" },
  { id: "elevenlabs/eleven_flash_v2_5", kind: "speech", provider: "elevenlabs", upstream: "eleven_flash_v2_5", label: "ElevenLabs Flash v2.5", tier: "credit", status: "ready" },
];

export const TRANSCRIPTION_MODELS: TranscriptionModelProfile[] = [
  { id: "fish/transcribe-2-pro", kind: "transcription", provider: "fish", upstream: "transcribe-2-pro", label: "Fish Transcribe 2 Pro", tier: "credit", status: "ready" },
  { id: "elevenlabs/scribe_v2", kind: "transcription", provider: "elevenlabs", upstream: "scribe_v2", label: "ElevenLabs Scribe v2", tier: "credit", status: "ready" },
];

export const SPEECH_MODEL_BY_ID = new Map(SPEECH_MODELS.map((model) => [model.id, model]));
export const TRANSCRIPTION_MODEL_BY_ID = new Map(TRANSCRIPTION_MODELS.map((model) => [model.id, model]));
