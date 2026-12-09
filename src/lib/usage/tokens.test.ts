import { describe, expect, it } from "vitest";
import { tokenCounts } from "./tokens";

describe("tokenCounts", () => {
  it("separates OpenAI-style cached prompt tokens from uncached input", () => {
    expect(tokenCounts({ prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, prompt_tokens_details: { cached_tokens: 60 } })).toEqual({
      read: 40, write: 20, cacheRead: 60, cacheWrite: null,
    });
  });

  it("keeps Anthropic-style input separate from cache counts", () => {
    expect(tokenCounts({ input_tokens: 50, output_tokens: 10, cache_read_input_tokens: 30, cache_creation_input_tokens: 5 })).toEqual({
      read: 50, write: 10, cacheRead: 30, cacheWrite: 5,
    });
  });

  it("reads Responses-style and Jev-style details", () => {
    expect(tokenCounts({ input_tokens: 100, output_tokens: 20, total_tokens: 120, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } })).toEqual({
      read: 100, write: 20, cacheRead: 0, cacheWrite: 0,
    });
  });

  it("derives output from total for embeddings without treating it as fabricated", () => {
    expect(tokenCounts({ prompt_tokens: 8, total_tokens: 8 })).toEqual({ read: 8, write: 0, cacheRead: null, cacheWrite: null });
  });

  it("records a total-only rerank report as input", () => {
    expect(tokenCounts({ total_tokens: 300 })).toEqual({ read: 300, write: null, cacheRead: null, cacheWrite: null });
  });

  it("maps a prompt-cache hit field used by DeepSeek-style usage", () => {
    expect(tokenCounts({ prompt_tokens: 100, completion_tokens: 5, prompt_cache_hit_tokens: 80 })).toEqual({
      read: 20, write: 5, cacheRead: 80, cacheWrite: null,
    });
  });

  it("returns undefined when the provider reported no token counts", () => {
    expect(tokenCounts(undefined)).toBeUndefined();
    expect(tokenCounts(null)).toBeUndefined();
    expect(tokenCounts({})).toBeUndefined();
    expect(tokenCounts({ prompt_tokens: -4, completion_tokens: "7" })).toBeUndefined();
  });

  it("never turns an unreported cache field into zero", () => {
    expect(tokenCounts({ prompt_tokens: 10, completion_tokens: 2 })?.cacheRead).toBeNull();
  });
});
