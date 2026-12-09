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
    status: "ready",
    evidence: "Live probe 10 December 2026 with four free-plan accounts: the empty-text credential probe passed on every slot, a rule-based check returned all categories and inclusive profanity positions, an ordinary sentence was unflagged, and a wrong secret was refused as a credentials error (FREEROUTER_LIVE_SIGHTENGINE suite, 9/9).",
  },
];

export const MODERATION_MODEL_BY_ID = new Map(MODERATION_MODELS.map((model) => [model.id, model]));
