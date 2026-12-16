/**
 * The research depth presets shared by POST /v1/research, the Playground and the Playground's admin route. This module
 * has no imports, so the browser bundle can use it. Changing a number here changes every caller.
 */
export const RESEARCH_DEPTH_NAMES = ["quick", "standard", "deep"] as const;
export type ResearchDepthName = (typeof RESEARCH_DEPTH_NAMES)[number];

export interface ResearchPreset {
  label: string;
  detail: string;
  maxRounds: number;
  queriesPerRound: number;
  resultsPerQuery: number;
  pagesPerRound: number;
  pageChars: number;
  /** Hard ceiling on model calls for one run. */
  maxLlmCalls: number;
}

export const RESEARCH_DEPTHS: Record<ResearchDepthName, ResearchPreset> = {
  quick: { label: "Quick", detail: "1 round · 2 queries · 3 pages", maxRounds: 1, queriesPerRound: 2, resultsPerQuery: 5, pagesPerRound: 3, pageChars: 8_000, maxLlmCalls: 20 },
  standard: { label: "Standard", detail: "2 rounds · 4 queries · 6 pages", maxRounds: 2, queriesPerRound: 4, resultsPerQuery: 8, pagesPerRound: 6, pageChars: 8_000, maxLlmCalls: 40 },
  deep: { label: "Deep", detail: "4 rounds · 4 queries · 6 pages", maxRounds: 4, queriesPerRound: 4, resultsPerQuery: 8, pagesPerRound: 6, pageChars: 8_000, maxLlmCalls: 80 },
};

export function isResearchDepthName(value: unknown): value is ResearchDepthName {
  return typeof value === "string" && (RESEARCH_DEPTH_NAMES as readonly string[]).includes(value);
}
