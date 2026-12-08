export type AudioProvider = "fish";

export interface SpeechModelProfile {
  id: string;
  kind: "speech";
  provider: AudioProvider;
  upstream: string;
  label: string;
  /** Free-tier models are served without API credit, within Fish Audio's fair-use limits. */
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
];

export const TRANSCRIPTION_MODELS: TranscriptionModelProfile[] = [
  { id: "fish/transcribe-2-pro", kind: "transcription", provider: "fish", upstream: "transcribe-2-pro", label: "Fish Transcribe 2 Pro", tier: "credit", status: "ready" },
];

export type AudioModelRef = Pick<SpeechModelProfile, "id" | "provider" | "upstream">;

export const SPEECH_MODEL_BY_ID = new Map(SPEECH_MODELS.map((model) => [model.id, model]));
export const TRANSCRIPTION_MODEL_BY_ID = new Map(TRANSCRIPTION_MODELS.map((model) => [model.id, model]));
