import { env } from "@/lib/env";
import { MODEL_BY_ID } from "@/lib/models/catalog";
import { DEFAULT_DASHBOARD_VISIBILITY, type DashboardVisibility } from "@/lib/dashboard-visibility-filter";

export type { DashboardVisibility };
export { DEFAULT_DASHBOARD_VISIBILITY, isModelHidden, visibleModels, visibleProviders } from "@/lib/dashboard-visibility-filter";

export const VISIBILITY_SETTING_ID = "dashboard-visibility";

const KNOWN_PROVIDERS = new Set<string>(env.providers.map((provider) => provider.id));

/** Validates a stored or submitted visibility object; unknown IDs are refused so a typo cannot hide nothing silently. */
export function parseVisibility(value: unknown): { visibility?: DashboardVisibility; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Visibility must be an object with providers and models arrays." };
  const input = value as Record<string, unknown>;
  if (!Array.isArray(input.providers) || !Array.isArray(input.models)) return { error: "providers and models must both be arrays." };
  if (input.providers.length > 100 || input.models.length > 500) return { error: "Too many hidden entries." };
  const providers = [...new Set(input.providers)];
  const models = [...new Set(input.models)];
  const badProvider = providers.find((id) => typeof id !== "string" || !KNOWN_PROVIDERS.has(id));
  if (badProvider !== undefined) return { error: `Unknown provider: ${String(badProvider)}.` };
  const badModel = models.find((id) => typeof id !== "string" || !MODEL_BY_ID.has(id));
  if (badModel !== undefined) return { error: `Unknown model: ${String(badModel)}.` };
  return { visibility: { providers: providers as string[], models: models as string[] } };
}

/**
 * The saved setting, or the owner's defaults when nothing is saved. A saved entry that no longer exists in the
 * code (a removed provider or model) is dropped rather than failing the whole setting.
 */
export function resolveVisibility(stored: unknown): DashboardVisibility & { source: "saved" | "default" } {
  const saved = stored as { providers?: unknown; models?: unknown } | null | undefined;
  if (saved && Array.isArray(saved.providers) && Array.isArray(saved.models)) {
    return {
      providers: saved.providers.filter((id): id is string => typeof id === "string" && KNOWN_PROVIDERS.has(id)),
      models: saved.models.filter((id): id is string => typeof id === "string" && MODEL_BY_ID.has(id)),
      source: "saved",
    };
  }
  return { ...DEFAULT_DASHBOARD_VISIBILITY, source: "default" };
}
