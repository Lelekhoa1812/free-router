import { describe, expect, it } from "vitest";
import { DEFAULT_DASHBOARD_VISIBILITY, isModelHidden, parseVisibility, resolveVisibility, visibleModels, visibleProviders } from "@/lib/dashboard-visibility";
import { MODEL_BY_ID, MODEL_CATALOG } from "@/lib/models/catalog";
import { env } from "@/lib/env";

describe("dashboard visibility", () => {
  it("defaults name only providers and models that exist", () => {
    const providers = new Set<string>(env.providers.map((provider) => provider.id));
    expect(DEFAULT_DASHBOARD_VISIBILITY.providers.every((id) => providers.has(id))).toBe(true);
    expect(DEFAULT_DASHBOARD_VISIBILITY.models.every((id) => MODEL_BY_ID.has(id))).toBe(true);
  });

  it("hides every APInex model and no ready model by default", () => {
    const shown = visibleModels(MODEL_CATALOG, DEFAULT_DASHBOARD_VISIBILITY);
    expect(shown.some((model) => model.provider === "apinex")).toBe(false);
    expect(MODEL_CATALOG.filter((model) => model.status === "ready").every((model) => !isModelHidden(model, DEFAULT_DASHBOARD_VISIBILITY))).toBe(true);
    expect(visibleProviders([{ id: "apinex" }, { id: "groq" }], DEFAULT_DASHBOARD_VISIBILITY)).toEqual([{ id: "groq" }]);
  });

  it("refuses unknown IDs and malformed bodies, and removes duplicates", () => {
    expect(parseVisibility(null).error).toBeDefined();
    expect(parseVisibility({ providers: "apinex", models: [] }).error).toMatch(/arrays/);
    expect(parseVisibility({ providers: ["nope"], models: [] }).error).toBe("Unknown provider: nope.");
    expect(parseVisibility({ providers: [], models: ["groq/nope"] }).error).toBe("Unknown model: groq/nope.");
    expect(parseVisibility({ providers: ["apinex", "apinex"], models: [] }).visibility).toEqual({ providers: ["apinex"], models: [] });
  });

  it("uses a saved setting, dropping entries that no longer exist, and falls back to the defaults", () => {
    expect(resolveVisibility({ providers: ["groq", "gone"], models: [] })).toEqual({ providers: ["groq"], models: [], source: "saved" });
    expect(resolveVisibility({ providers: [], models: [] })).toEqual({ providers: [], models: [], source: "saved" });
    expect(resolveVisibility(null)).toEqual({ ...DEFAULT_DASHBOARD_VISIBILITY, source: "default" });
  });
});
