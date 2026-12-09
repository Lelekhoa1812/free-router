export interface TranslationModelProfile {
  id: string;
  kind: "translation";
  provider: "libre";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const TRANSLATION_MODELS: TranslationModelProfile[] = [
  {
    id: "libre/translate",
    kind: "translation",
    provider: "libre",
    upstream: "translate",
    label: "LibreTranslate Free",
    status: "ready",
    evidence: "Open-source LibreTranslate API providing free text translation across 30+ languages.",
  },
];

export const TRANSLATION_MODEL_BY_ID = new Map(TRANSLATION_MODELS.map((m) => [m.id, m]));
