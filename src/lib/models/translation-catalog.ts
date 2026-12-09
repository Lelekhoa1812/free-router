/**
 * Explicit translation bindings. MyMemory's anonymous quota is keyless, so the model has no
 * Providers slot and no alias: a caller names `mymemory/translate` or gets model_not_found.
 */
export interface TranslationModelProfile {
  id: string;
  kind: "translation";
  provider: "mymemory";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const TRANSLATION_MODELS: TranslationModelProfile[] = [
  {
    id: "mymemory/translate",
    kind: "translation",
    provider: "mymemory",
    upstream: "get",
    label: "MyMemory translation (keyless)",
    status: "ready",
    evidence: "Live keyless probe 2026-12-09: en→fr, en-GB→pt-BR and 500 emoji translated; en→xx returned invalid_language and 501 characters returned input_too_large (FREEROUTER_LIVE_MYMEMORY suite, 3/3).",
  },
];

export const TRANSLATION_MODEL_BY_ID = new Map(TRANSLATION_MODELS.map((model) => [model.id, model]));
