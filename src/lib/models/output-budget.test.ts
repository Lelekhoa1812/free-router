import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT_LIMIT, MODEL_BY_ID, budgetCeilingFor, modelOutputLimit, outputBudgetCeiling } from "@/lib/models/catalog";
import { buildProviderChatBody } from "@/lib/providers/openai";
import { estimateOutputReserve } from "@/lib/quota/estimate";

const profile = (id: string) => {
  const found = MODEL_BY_ID.get(id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};
const chat = (extra: Record<string, unknown>) => ({ model: "x", messages: [{ role: "user", content: "hi" }], ...extra }) as any;

describe("output budget", () => {
  it("treats an unknown published limit as the 8,192 default", () => {
    expect(modelOutputLimit({ maxOutput: null })).toBe(DEFAULT_OUTPUT_LIMIT);
    expect(modelOutputLimit({ maxOutput: 0 })).toBe(DEFAULT_OUTPUT_LIMIT);
    expect(modelOutputLimit({ maxOutput: 65536 })).toBe(65536);
  });

  it("clamps each upstream request to that model's own limit", () => {
    const groq = profile("groq/openai/gpt-oss-120b");
    expect(groq.maxOutput).toBe(65536);
    expect(buildProviderChatBody(groq, chat({ max_completion_tokens: 200000 })).max_tokens).toBe(65536);
    expect(buildProviderChatBody(groq, chat({ max_tokens: 1024 })).max_tokens).toBe(1024);
  });

  it("clamps models with unknown limits to the 8,192 default", () => {
    const unknown = profile("mistral/ministral-8b-2512");
    expect(unknown.maxOutput).toBeNull();
    expect(buildProviderChatBody(unknown, chat({ max_completion_tokens: 100000 })).max_tokens).toBe(DEFAULT_OUTPUT_LIMIT);
  });

  it("reserves quota for the clamped budget, not for a fixed 8K cap", () => {
    const large = profile("google/gemini-3.5-flash");
    expect(estimateOutputReserve({ max_completion_tokens: 60000 }, large)).toBe(60000);
    expect(estimateOutputReserve({ max_completion_tokens: 200000 }, large)).toBe(65536);
    expect(estimateOutputReserve({ max_completion_tokens: 100000 }, profile("mistral/ministral-8b-2512"))).toBe(DEFAULT_OUTPUT_LIMIT);
  });

  it("uses the largest ready limit behind an alias, never below the default", () => {
    expect(outputBudgetCeiling("fr-code")).toBeGreaterThanOrEqual(65536);
    expect(outputBudgetCeiling("no-such-alias")).toBe(DEFAULT_OUTPUT_LIMIT);
    expect(budgetCeilingFor([])).toBe(DEFAULT_OUTPUT_LIMIT);
  });

  it("no longer offers the retired Dots free model as a ceiling", () => {
    const dots = profile("openrouter/dots-studio/dots-3-note-preview:free");
    expect(dots.status).toBe("unavailable");
    expect(dots.maxOutput).toBeNull();
  });
});
