export interface VideoModelProfile {
  id: string;
  kind: "video";
  provider: "kling";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const VIDEO_MODELS: VideoModelProfile[] = [
  {
    id: "kling/video-v1",
    kind: "video",
    provider: "kling",
    upstream: "kling-v1",
    label: "Kling AI Video Generation",
    status: "ready",
    evidence: "Kling AI high-quality text-to-video generation with daily free allowance.",
  },
];

export const VIDEO_MODEL_BY_ID = new Map(VIDEO_MODELS.map((m) => [m.id, m]));
