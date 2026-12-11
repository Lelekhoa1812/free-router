import { env } from "@/lib/env";
import { MODEL_BY_ID } from "@/lib/models/catalog";
import { DEFAULT_DASHBOARD_VISIBILITY, type DashboardVisibility } from "@/lib/dashboard-visibility-filter";

export type { DashboardVisibility };
export { DEFAULT_DASHBOARD_VISIBILITY, isModelHidden, visibleModels, visibleProviders } from "@/lib/dashboard-visibility-filter";

/** Comma-separated provider IDs to hide, for example `apinex,azure`. Unset: the defaults. `none`: hide no provider. */
export const HIDDEN_PROVIDERS_ENV = "DASHBOARD_HIDDEN_PROVIDERS";
/** Comma-separated model IDs to hide, for example `groq/llama-3.1-8b-instant`. Unset: the defaults. `none`: hide no model on its own. */
export const HIDDEN_MODELS_ENV = "DASHBOARD_HIDDEN_MODELS";

const KNOWN_PROVIDERS = new Set<string>(env.providers.map((provider) => provider.id));

export interface ResolvedVisibility extends DashboardVisibility {
  /** Where each list came from: the environment variable, or the defaults because it is unset. */
  source: { providers: "env" | "default"; models: "env" | "default" };
  /** IDs in the variables that match no provider or model; they are ignored. */
  unknown: string[];
}

function parseList(raw: string): string[] {
  const value = raw.trim();
  if (!value || value.toLowerCase() === "none") return [];
  return [...new Set(value.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean))];
}

/**
 * The hide list from the environment. Each variable is read on its own: an unset one keeps its default list, so
 * setting only DASHBOARD_HIDDEN_MODELS leaves the default providers hidden. Changing a value needs a redeploy.
 */
export function visibilityFromEnv(source: Record<string, string | undefined> = process.env): ResolvedVisibility {
  const rawProviders = source[HIDDEN_PROVIDERS_ENV];
  const rawModels = source[HIDDEN_MODELS_ENV];
  const providers = rawProviders === undefined ? DEFAULT_DASHBOARD_VISIBILITY.providers : parseList(rawProviders);
  const models = rawModels === undefined ? DEFAULT_DASHBOARD_VISIBILITY.models : parseList(rawModels);
  return {
    providers: providers.filter((id) => KNOWN_PROVIDERS.has(id)),
    models: models.filter((id) => MODEL_BY_ID.has(id)),
    source: { providers: rawProviders === undefined ? "default" : "env", models: rawModels === undefined ? "default" : "env" },
    unknown: [...providers.filter((id) => !KNOWN_PROVIDERS.has(id)), ...models.filter((id) => !MODEL_BY_ID.has(id))],
  };
}
