export const API_SCOPES = ["chat", "responses", "decisions", "embeddings", "rerank", "documents", "audio", "images", "translation", "search", "extract", "video", "moderation"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** Returns a de-duplicated scope list, or undefined when the input is empty or names an unknown scope. */
export function parseApiScopes(value: unknown): ApiScope[] | undefined {
  if (!Array.isArray(value) || value.length < 1) return undefined;
  const scopes = [...new Set(value.map(String))];
  if (!scopes.every((scope): scope is ApiScope => (API_SCOPES as readonly string[]).includes(scope))) return undefined;
  return scopes as ApiScope[];
}
