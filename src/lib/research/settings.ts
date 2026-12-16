import { ALIASES, MODEL_BY_ID } from "@/lib/models/catalog";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { RESEARCH_LIMITS, type ResearchRole, type ResearchSettings } from "@/lib/research/agent";
import { RESEARCH_DEPTHS, isResearchDepthName } from "@/lib/research/presets";

export const RESEARCH_ROLES: ResearchRole[] = ["planner", "reader", "verifier", "writer", "reviewer"];
/**
 * "auto" tries fast, JSON-reliable models in order. Measured live on 2026-12-11 with a planner prompt:
 * Groq gpt-oss-120b 1.4 s, Gemini 3.5 Flash-Lite 1.6 s, DeepSeek V4.1 Flash 4.1 s, Gemini 3.5 Flash 4.7 s,
 * all valid JSON; the reasoning-heavy fr-quality models took 10 to 70 s. Page notes run most often, so
 * they start on the cheapest models.
 */
export const RESEARCH_AUTO_CHAINS: Record<ResearchRole, string[]> = {
  planner: ["groq/openai/gpt-oss-120b", "google/gemini-3.5-flash", "tokenharbor/deepseek-v4.1-flash:free", "google/gemini-3.5-flash-lite"],
  reader: ["google/gemini-3.5-flash-lite", "groq/openai/gpt-oss-20b", "google/gemini-3.1-flash-lite", "tokenharbor/deepseek-v4.1-flash:free"],
  verifier: ["groq/openai/gpt-oss-120b", "google/gemini-3.5-flash", "tokenharbor/deepseek-v4.1-flash:free", "google/gemini-3.5-flash-lite"],
  writer: ["google/gemini-3.5-flash", "groq/openai/gpt-oss-120b", "tokenharbor/deepseek-v4.1-flash:free", "google/gemini-3.5-flash-lite"],
  reviewer: ["groq/openai/gpt-oss-120b", "google/gemini-3.5-flash", "tokenharbor/deepseek-v4.1-flash:free", "google/gemini-3.5-flash-lite"],
};
export const RESEARCH_DEFAULT_MODELS: Record<ResearchRole, string> = { planner: "auto", reader: "auto", verifier: "auto", writer: "auto", reviewer: "auto" };

/** Turns "auto" into its chain of enabled models; any other value is used as given. */
export function resolveRoleModels(models: Record<ResearchRole, string>): Record<ResearchRole, string | string[]> {
  const out = {} as Record<ResearchRole, string | string[]>;
  for (const role of RESEARCH_ROLES) {
    if (models[role] !== "auto") { out[role] = models[role]; continue; }
    const chain = RESEARCH_AUTO_CHAINS[role].filter((id) => isChatModel(id));
    out[role] = chain.length ? [...chain, "fr-fast"] : "fr-fast";
  }
  return out;
}
/** The research route's own deadline; the route's maxDuration is 300 s. */
export const RESEARCH_TOTAL_MS = 285_000;

export type ResearchInvalid = { status: number; message: string; param: string };

function isChatModel(id: unknown): id is string {
  if (typeof id !== "string") return false;
  if (ALIASES[id]) return true;
  const model = MODEL_BY_ID.get(id);
  return Boolean(model && model.status === "ready" && model.text === "passed");
}

/** Validates a Playground research request. Times are filled in by the caller. */
export function validateResearchBody(body: unknown): { settings?: Omit<ResearchSettings, "deadlineAt" | "today" | "models"> & { models: Record<ResearchRole, string> }; error?: ResearchInvalid } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: { status: 400, message: "Request body must be a JSON object.", param: "body" } };
  const input = body as Record<string, unknown>;
  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!question) return { error: { status: 400, message: "Enter a research question.", param: "question" } };
  if (question.length > RESEARCH_LIMITS.maxQuestionChars) return { error: { status: 400, message: `The question must be at most ${RESEARCH_LIMITS.maxQuestionChars} characters.`, param: "question" } };

  const models = { ...RESEARCH_DEFAULT_MODELS };
  if (input.models !== undefined) {
    if (!input.models || typeof input.models !== "object" || Array.isArray(input.models)) return { error: { status: 400, message: "models must be an object of role to model.", param: "models" } };
    for (const [role, model] of Object.entries(input.models as Record<string, unknown>)) {
      if (!RESEARCH_ROLES.includes(role as ResearchRole)) return { error: { status: 400, message: `Unknown role: ${role}.`, param: "models" } };
      if (model !== "auto" && !isChatModel(model)) return { error: { status: 400, message: `The ${role} model is not an enabled chat model or alias.`, param: `models.${role}` } };
      models[role as ResearchRole] = model;
    }
  }

  const searchModels = Array.isArray(input.search_models) ? [...new Set(input.search_models)] : [];
  if (!searchModels.length || searchModels.length > 3) return { error: { status: 400, message: "Choose one to three search models.", param: "search_models" } };
  for (const id of searchModels) {
    const model = typeof id === "string" ? SEARCH_MODEL_BY_ID.get(id) : undefined;
    if (!model || model.status !== "ready") return { error: { status: 400, message: `${String(id)} is not an enabled search model.`, param: "search_models" } };
  }

  // Budgets come only from the shared depth presets, so the Playground and POST /v1/research cannot drift apart.
  const depth = input.depth === undefined ? "standard" : input.depth;
  if (!isResearchDepthName(depth)) return { error: { status: 400, message: "depth must be quick, standard or deep.", param: "depth" } };
  const preset = RESEARCH_DEPTHS[depth];

  return {
    settings: {
      question,
      models,
      searchModels: searchModels as string[],
      maxRounds: preset.maxRounds,
      queriesPerRound: preset.queriesPerRound,
      resultsPerQuery: preset.resultsPerQuery,
      pagesPerRound: preset.pagesPerRound,
      pageChars: preset.pageChars,
      maxLlmCalls: preset.maxLlmCalls,
    },
  };
}
