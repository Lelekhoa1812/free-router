/** Removes reasoning blocks some models put in their visible text, such as <think>…</think>. */
export function stripThinking(text: string): string {
  return text.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, "").replace(/^[\s\S]*?<\/(think|thinking|reasoning)>/i, "").trim();
}

/**
 * Lenient JSON reading for model output. Small free models often wrap JSON in code fences, add a
 * sentence before it, or leave a trailing comma; this recovers the first JSON object in the text.
 */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const unfenced = stripThinking(text).replace(/```(?:json)?/gi, "").trim();
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const candidate = unfenced.slice(start, end + 1);
  for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/g, "$1")]) {
    try {
      const value = JSON.parse(attempt);
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* try the next repair */ }
  }
  return null;
}

export const asString = (value: unknown, max = 2_000): string => typeof value === "string" ? value.trim().slice(0, max) : "";

export function asStringList(value: unknown, maxItems: number, maxChars = 300): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asString(item, maxChars)).filter(Boolean).slice(0, maxItems);
}
