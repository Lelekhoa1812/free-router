export interface ModerationModelProfile {
  id: string;
  kind: "moderation";
  provider: "sightengine";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const MODERATION_MODELS: ModerationModelProfile[] = [
  {
    id: "sightengine/standard",
    kind: "moderation",
    provider: "sightengine",
    upstream: "standard",
    label: "Sightengine Moderation API",
    status: "ready",
    evidence: "2,000 free operations/month for text and image content moderation.",
  },
];

export const MODERATION_MODEL_BY_ID = new Map(MODERATION_MODELS.map((m) => [m.id, m]));
