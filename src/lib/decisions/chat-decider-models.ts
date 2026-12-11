import { MODEL_CATALOG, type ModelProfile } from "@/lib/models/catalog";

/** Decisions model ID that tries every eligible chat decider in order. */
export const CHAT_DECIDER_ALIAS = "fr-decider";

/** Ready, schema-capable chat models left out of decisions, with the reason. */
export const CHAT_DECIDER_EXCLUDED: Record<string, string> = {
  "nvidia/nvidia/nemotron-3.5-bolt-e4b": "4B edge model: probabilities are poorly calibrated at this size.",
  "nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": "3B active parameters: too small for calibrated answers.",
  "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free": "3B active parameters: too small for calibrated answers.",
  "nvidia/poolside/laguna-xs-2.1": "Code-specialised model.",
  "google/gemini-3.1-flash-lite-preview": "Preview of Gemini 3.1 Flash-Lite, which is already eligible.",
};

/** Fast, reliable structured-output models first: a decision is a short call. */
const PREFERRED = [
  "google/gemini-3.5-flash-lite",
  "groq/openai/gpt-oss-120b",
  "google/gemini-3.1-flash-lite",
  "google/gemini-3.6-flash",
  "nvidia/nvidia/nemotron-3-ultra-550b-a55b",
  "tokenharbor/deepseek-v4.1-flash:free",
  "google/gemini-3.5-flash",
  "mistral/ministral-14b-2512",
];

/** A chat model can decide when it is ready, answers text, and passed the strict JSON Schema probe. */
export function chatDeciderEligible(model: ModelProfile): boolean {
  return model.status === "ready" && model.text === "passed" && model.schema === "passed" && !CHAT_DECIDER_EXCLUDED[model.id];
}

export function chatDeciderModels(catalog: ModelProfile[] = MODEL_CATALOG): ModelProfile[] {
  const rank = (id: string) => { const index = PREFERRED.indexOf(id); return index === -1 ? PREFERRED.length : index; };
  return catalog.filter(chatDeciderEligible).map((model, index) => ({ model, index })).sort((a, b) => rank(a.model.id) - rank(b.model.id) || a.index - b.index).map((item) => item.model);
}
