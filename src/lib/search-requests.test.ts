import { describe, expect, it } from "vitest";
import { SEARCH_MAX_RESULTS, validateSearchBody } from "@/lib/search-requests";

describe("search request validation", () => {
  it("fills the defaults: exa/search, five results, highlights", () => {
    expect(validateSearchBody({ query: "  rust async runtimes " })).toEqual({ request: { model: "exa/search", query: "rust async runtimes", numResults: 5, contents: "highlights" } });
  });

  it("accepts domain filters, dates and contents, and canonicalises them", () => {
    const { request } = validateSearchBody({ query: "q", num_results: 3, include_domains: ["https://Example.com", "example.com", "docs.rs/tokio"], start_published_date: "2026-01-01", end_published_date: "2026-06-30T12:00:00Z", contents: "text" });
    expect(request).toEqual({ model: "exa/search", query: "q", numResults: 3, includeDomains: ["example.com", "docs.rs/tokio"], startPublishedDate: "2026-01-01T00:00:00.000Z", endPublishedDate: "2026-06-30T12:00:00.000Z", contents: "text" });
  });

  it("refuses bad counts, domains, dates and contents", () => {
    expect(validateSearchBody({ query: "q", num_results: 0 })).toMatchObject({ error: { param: "num_results" } });
    expect(validateSearchBody({ query: "q", num_results: SEARCH_MAX_RESULTS + 1 })).toMatchObject({ error: { param: "num_results" } });
    expect(validateSearchBody({ query: "q", num_results: 2.5 })).toMatchObject({ error: { param: "num_results" } });
    expect(validateSearchBody({ query: "q", include_domains: ["not a domain"] })).toMatchObject({ error: { param: "include_domains" } });
    expect(validateSearchBody({ query: "q", include_domains: ["a.com"], exclude_domains: ["b.com"] })).toMatchObject({ error: { param: "exclude_domains" } });
    expect(validateSearchBody({ query: "q", start_published_date: "yesterday" })).toMatchObject({ error: { param: "start_published_date" } });
    expect(validateSearchBody({ query: "q", start_published_date: "2026-06-01", end_published_date: "2026-01-01" })).toMatchObject({ error: { param: "start_published_date" } });
    expect(validateSearchBody({ query: "q", contents: "summary" })).toMatchObject({ error: { param: "contents" } });
  });

  it("accepts result reading, capped at the number of results, and refuses bad reading values", () => {
    expect(validateSearchBody({ query: "q", num_results: 2, read_results: 5 }).request).toMatchObject({ readResults: 2, readMaxChars: 12_000 });
    expect(validateSearchBody({ query: "q", read_results: 3, read_max_chars: 4_000 }).request).toMatchObject({ readResults: 3, readMaxChars: 4_000 });
    expect(validateSearchBody({ query: "q", read_results: 0 }).request).not.toHaveProperty("readResults");
    expect(validateSearchBody({ query: "q", read_results: 6 })).toMatchObject({ error: { param: "read_results" } });
    expect(validateSearchBody({ query: "q", read_results: 1.5 })).toMatchObject({ error: { param: "read_results" } });
    expect(validateSearchBody({ query: "q", read_results: 1, read_max_chars: 999 })).toMatchObject({ error: { param: "read_max_chars" } });
    expect(validateSearchBody({ query: "q", read_results: 1, read_max_chars: 50_001 })).toMatchObject({ error: { param: "read_max_chars" } });
  });

  it("refuses an empty or oversized query and unknown fields", () => {
    expect(validateSearchBody({ query: " " })).toMatchObject({ error: { code: "invalid_query" } });
    expect(validateSearchBody({ query: "q".repeat(2_001) })).toMatchObject({ error: { code: "invalid_query" } });
    expect(validateSearchBody({ query: "q", type: "neural" })).toMatchObject({ error: { code: "unsupported_parameter", param: "type" } });
  });
});
