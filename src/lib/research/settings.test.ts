import { describe, expect, it } from "vitest";
import { RESEARCH_AUTO_CHAINS, resolveRoleModels, validateResearchBody } from "@/lib/research/settings";
import { MODEL_BY_ID } from "@/lib/models/catalog";

describe("research settings", () => {
  it("fills defaults and accepts aliases, enabled models and auto per role", () => {
    const { settings } = validateResearchBody({ question: " Why? ", search_models: ["exa/search", "exa/search"], models: { writer: "fr-quality", reader: "auto" } });
    expect(settings).toEqual({ question: "Why?", models: { planner: "auto", reader: "auto", verifier: "auto", writer: "fr-quality", reviewer: "auto" }, searchModels: ["exa/search"], maxRounds: 2, queriesPerRound: 3, resultsPerQuery: 5, pagesPerRound: 4, pageChars: 8_000 });
  });

  it("refuses bad questions, roles, models, search models and limits", () => {
    expect(validateResearchBody({ question: "", search_models: ["exa/search"] }).error?.param).toBe("question");
    expect(validateResearchBody({ question: "q".repeat(2_001), search_models: ["exa/search"] }).error?.param).toBe("question");
    expect(validateResearchBody({ question: "q", search_models: [] }).error?.param).toBe("search_models");
    expect(validateResearchBody({ question: "q", search_models: ["nope/search"] }).error?.param).toBe("search_models");
    expect(validateResearchBody({ question: "q", search_models: ["exa/search"], models: { boss: "auto" } }).error?.param).toBe("models");
    expect(validateResearchBody({ question: "q", search_models: ["exa/search"], models: { writer: "made/up" } }).error?.param).toBe("models.writer");
    expect(validateResearchBody({ question: "q", search_models: ["exa/search"], max_rounds: 5 }).error?.param).toBe("max_rounds");
    expect(validateResearchBody({ question: "q", search_models: ["exa/search"], page_chars: 500 }).error?.param).toBe("page_chars");
  });

  it("resolves auto into a chain of enabled models ending in fr-fast, and keeps explicit choices", () => {
    const resolved = resolveRoleModels({ planner: "auto", reader: "auto", verifier: "fr-quality", writer: "auto", reviewer: "auto" });
    expect(resolved.verifier).toBe("fr-quality");
    expect(Array.isArray(resolved.planner) && resolved.planner.at(-1)).toBe("fr-fast");
    for (const id of (resolved.planner as string[]).slice(0, -1)) expect(MODEL_BY_ID.get(id)?.status).toBe("ready");
  });

  it("names only catalog models in the auto chains", () => {
    for (const chain of Object.values(RESEARCH_AUTO_CHAINS)) for (const id of chain) expect(MODEL_BY_ID.has(id)).toBe(true);
  });
});
