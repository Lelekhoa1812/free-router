/**
 * Explicit moderation bindings. The rule-based text model is the only one the
 * free Sightengine plan serves through this route; there is no alias.
 */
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
    id: "sightengine/text-rules",
    kind: "moderation",
    provider: "sightengine",
    upstream: "rules",
    label: "Sightengine rule-based text moderation",
    status: "unavailable",
    evidence: "Documented text/check.json with mode=rules and twelve rule categories, with match positions. Not yet live-probed with a configured free-plan account; it stays unavailable until a live probe passes.",
  },
];

export const MODERATION_MODEL_BY_ID = new Map(MODERATION_MODELS.map((model) => [model.id, model]));
