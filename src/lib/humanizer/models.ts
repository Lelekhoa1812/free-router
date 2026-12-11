import { MODEL_CATALOG, type ModelProfile } from "@/lib/models/catalog";

/** The internal alias /v1/humanizer passes to the chat route. Only in-process calls can use it. */
export const HUMANIZER_ALIAS = "fr-humanizer";
/** The system prompt, the request and the reply must fit together; below this the prompt crowds out the text. */
export const HUMANIZER_MIN_CONTEXT = 32_768;
/** A rewrite of a long post needs room to answer in full. */
export const HUMANIZER_MIN_OUTPUT = 4_096;

/**
 * Ready chat models that are too small or too specialised to write natural prose to the humanizer rules,
 * with the reason recorded so the exclusion can be reviewed.
 */
export const HUMANIZER_EXCLUDED: Record<string, string> = {
  "nvidia/nvidia/nemotron-3.5-bolt-e4b": "4B edge model: too small to follow a long style guide reliably.",
  "nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": "3B active parameters: too small for consistent style control.",
  "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free": "3B active parameters: too small for consistent style control.",
  "mistral/ministral-8b-2512": "8B model: too small for consistent style control.",
  "groq/openai/gpt-oss-20b": "20B model: weaker prose than the larger models on the same routes.",
  "nvidia/poolside/laguna-xs-2.1": "Code-specialised model.",
  "openrouter/cohere/north-mini-code:free": "Code-specialised model.",
  "google/gemini-3.1-flash-lite-preview": "Preview of Gemini 3.1 Flash-Lite, which is already eligible.",
};

/**
 * Order tried for the fr-humanizer alias: stronger writers first, then the rest by catalog order. A model not
 * listed here but still eligible is tried after these.
 */
const PREFERRED = [
  "google/gemini-3.6-flash",
  "google/gemini-3.5-flash",
  "nvidia/nvidia/nemotron-3-ultra-550b-a55b",
  "groq/openai/gpt-oss-120b",
  "tokenharbor/deepseek-v4.1-flash:free",
  "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
  "openrouter/nvidia/nemotron-3.5-super-vl:free",
  "mistral/ministral-14b-2512",
  "openrouter/dots-studio/dots-3-note-preview:free",
  "google/gemini-3.5-flash-lite",
  "google/gemini-3.1-flash-lite",
];

export type HumanizerEligibility = { eligible: true } | { eligible: false; reason: string };

export function humanizerEligibility(model: ModelProfile): HumanizerEligibility {
  if (model.status !== "ready" || model.text !== "passed") return { eligible: false, reason: "Not a ready chat model." };
  if (model.context !== null && model.context < HUMANIZER_MIN_CONTEXT) return { eligible: false, reason: `Context window ${model.context} is below ${HUMANIZER_MIN_CONTEXT} tokens.` };
  if (model.maxOutput !== null && model.maxOutput < HUMANIZER_MIN_OUTPUT) return { eligible: false, reason: `Maximum output ${model.maxOutput} is below ${HUMANIZER_MIN_OUTPUT} tokens.` };
  const excluded = HUMANIZER_EXCLUDED[model.id];
  if (excluded) return { eligible: false, reason: excluded };
  return { eligible: true };
}

export function humanizerModels(catalog: ModelProfile[] = MODEL_CATALOG): ModelProfile[] {
  const eligible = catalog.filter((model) => humanizerEligibility(model).eligible);
  const rank = (id: string) => { const index = PREFERRED.indexOf(id); return index === -1 ? PREFERRED.length : index; };
  return eligible.map((model, index) => ({ model, index })).sort((a, b) => rank(a.model.id) - rank(b.model.id) || a.index - b.index).map((item) => item.model);
}
