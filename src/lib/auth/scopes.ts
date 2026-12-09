export const API_SCOPES = ["chat", "responses", "decisions", "embeddings", "rerank", "documents", "audio", "images", "extract", "moderation", "translation", "search"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/**
 * Scopes of routes removed on 9 December 2026 (strict free-only rule). Keys created while they existed may
 * still carry them; they grant nothing, so they are dropped on edit rather than making the key uneditable.
 * `translation` and `search` were rebuilt on recurring-free providers (MyMemory, Exa) and are live scopes again.
 */
export const RETIRED_API_SCOPES = ["video"] as const;

/** Returns a de-duplicated scope list, or undefined when the input is empty or names an unknown scope. Retired scopes are dropped. */
export function parseApiScopes(value: unknown): ApiScope[] | undefined {
  if (!Array.isArray(value) || value.length < 1) return undefined;
  const scopes = [...new Set(value.map(String))].filter((scope) => !(RETIRED_API_SCOPES as readonly string[]).includes(scope));
  if (scopes.length < 1) return undefined;
  if (!scopes.every((scope): scope is ApiScope => (API_SCOPES as readonly string[]).includes(scope))) return undefined;
  return scopes as ApiScope[];
}
