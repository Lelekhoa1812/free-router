/**
 * Providers and models the dashboard leaves out. Hiding is display only: it changes nothing about routing,
 * aliases, /v1/models or stored keys. This module has no imports so client components can use it.
 */
export interface DashboardVisibility {
  providers: string[];
  models: string[];
}

/**
 * Owner decision, 11 December 2026: hidden until they pass a live free call again.
 * - apinex: every free/ chat model returned HTTP 402 on all six keys on 8 and 11 December 2026
 *   (a $7 top-up or a subscription per account), so no capability could be tested.
 * - hyperbolic, inference, azure, novita: bill tokens from a balance or offer only a one-time credit.
 * - zenmux: needs a $5 prepaid top-up; 403 even on its $0 model.
 * - orcarouter: every call returns 429 free_rate_limited until the workspace links a GitHub account.
 * - The five models are shut down (Groq), gone (OpenRouter 404) or upstream-unavailable (Gemini 3 Flash Preview).
 */
export const DEFAULT_DASHBOARD_VISIBILITY: DashboardVisibility = {
  providers: ["apinex", "hyperbolic", "inference", "azure", "zenmux", "novita", "orcarouter"],
  models: [
    "groq/llama-3.3-70b-versatile",
    "groq/llama-3.1-8b-instant",
    "openrouter/liquid/lfm-2.5-2.6b:free",
    "openrouter/nvidia/nemotron-3.5-content-safety:free",
    "google/gemini-3-flash-preview",
  ],
};

/** Pure filters for the dashboard: a model is hidden when it or its provider is. */
export function isModelHidden(model: { id: string; provider: string }, visibility: DashboardVisibility): boolean {
  return visibility.providers.includes(model.provider) || visibility.models.includes(model.id);
}

export function visibleModels<T extends { id: string; provider: string }>(models: T[], visibility: DashboardVisibility): T[] {
  return models.filter((model) => !isModelHidden(model, visibility));
}

export function visibleProviders<T extends { id: string }>(providers: T[], visibility: DashboardVisibility): T[] {
  return providers.filter((provider) => !visibility.providers.includes(provider.id));
}
