export interface TokenCounts {
  read: number | null;
  write: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

type Dict = Record<string, unknown>;

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

function dict(value: unknown): Dict {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : {};
}

// Splits provider-reported usage into disjoint buckets: uncached input (read), output (write),
// cache hits (cacheRead) and cache writes (cacheWrite). Fields the provider did not report stay
// null, because missing telemetry is unknown rather than zero.
export function tokenCounts(usage: unknown): TokenCounts | undefined {
  const source = dict(usage);
  const details = dict(source.prompt_tokens_details ?? source.input_tokens_details);
  const input = count(source.prompt_tokens) ?? count(source.input_tokens);
  const output = count(source.completion_tokens) ?? count(source.output_tokens);
  const total = count(source.total_tokens);
  const anthropicCacheRead = count(source.cache_read_input_tokens);
  const anthropicCacheWrite = count(source.cache_creation_input_tokens);
  const anthropic = anthropicCacheRead !== undefined || anthropicCacheWrite !== undefined;
  const cacheRead = anthropicCacheRead ?? count(details.cached_tokens) ?? count(source.prompt_cache_hit_tokens);
  const cacheWrite = anthropicCacheWrite ?? count(details.cache_write_tokens);
  if (input === undefined && output === undefined && total === undefined && cacheRead === undefined && cacheWrite === undefined) return undefined;

  // OpenAI-style prompt counts already include cache hits and writes; Anthropic-style input excludes them.
  const cached = (cacheRead ?? 0) + (cacheWrite ?? 0);
  let read: number | null = null;
  let write: number | null = output ?? null;
  if (input !== undefined) {
    read = anthropic ? input : Math.max(0, input - cached);
    if (write === null && total !== undefined) write = Math.max(0, total - input - (anthropic ? cached : 0));
  } else if (total !== undefined && output === undefined) {
    // Rerank-style usage reports one total for the input it processed.
    read = Math.max(0, total - cached);
  }
  return { read, write, cacheRead: cacheRead ?? null, cacheWrite: cacheWrite ?? null };
}
