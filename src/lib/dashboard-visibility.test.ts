import { describe, expect, it } from "vitest";
import { DEFAULT_DASHBOARD_VISIBILITY, isModelHidden, visibilityFromEnv, visibleModels, visibleProviders } from "@/lib/dashboard-visibility";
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

  it("uses the defaults for each unset variable on its own", () => {
    expect(visibilityFromEnv({})).toEqual({ ...DEFAULT_DASHBOARD_VISIBILITY, source: { providers: "default", models: "default" }, unknown: [] });
    expect(visibilityFromEnv({ DASHBOARD_HIDDEN_MODELS: "none" })).toMatchObject({ providers: DEFAULT_DASHBOARD_VISIBILITY.providers, models: [], source: { providers: "default", models: "env" } });
  });

  it("parses comma or space separated lists, treats empty and none as nothing hidden, and reports unknown IDs", () => {
    expect(visibilityFromEnv({ DASHBOARD_HIDDEN_PROVIDERS: " apinex, azure apinex ", DASHBOARD_HIDDEN_MODELS: "" })).toEqual({ providers: ["apinex", "azure"], models: [], source: { providers: "env", models: "env" }, unknown: [] });
    expect(visibilityFromEnv({ DASHBOARD_HIDDEN_PROVIDERS: "NONE", DASHBOARD_HIDDEN_MODELS: "groq/llama-3.1-8b-instant,groq/nope" })).toEqual({ providers: [], models: ["groq/llama-3.1-8b-instant"], source: { providers: "env", models: "env" }, unknown: ["groq/nope"] });
    expect(visibilityFromEnv({ DASHBOARD_HIDDEN_PROVIDERS: "typo" }).unknown).toEqual(["typo"]);
  });
});
