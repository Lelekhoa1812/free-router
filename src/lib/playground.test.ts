import { describe, expect, it } from "vitest";
import { buildDecisionPlaygroundBody, buildEmbeddingPlaygroundBody, buildEmbeddingPlaygroundInput, buildExtractPlaygroundBody, buildModerationPlaygroundBody, buildResearchPlaygroundBody, buildSearchPlaygroundBody, buildTranslationPlaygroundBody, compareSearchRuns, extractPlaygroundModels, linkCitations, parseSseFrames } from "@/lib/playground";

describe("playground request builders", () => {
  it("creates OpenAI Decisions and native System One request bodies", () => {
    expect(buildDecisionPlaygroundBody("decisions", "jev/jev-latest", "Evidence", "Decide?")).toEqual({
      model: "jev/jev-latest",
      input: "Evidence",
      questions: [{ type: "predicate", instructions: "Decide?" }],
    });
    expect(buildDecisionPlaygroundBody("systemone", "jev/jev-preview", "Evidence", "Decide?")).toEqual({
      model: "jev-preview",
      state: "Evidence",
      questions: { prioritize_hotfix: { type: "noul", instructions: "Decide?" } },
    });
    expect(buildDecisionPlaygroundBody("decisions", "jev/jev-latest", "Evidence", "Pick one", "choice", ["defer", "ship"])).toEqual({
      model: "jev/jev-latest", input: "Evidence", questions: [{ type: "choice", instructions: "Pick one", choices: [{ value: "defer", description: "defer" }, { value: "ship", description: "ship" }] }],
    });
    expect(buildDecisionPlaygroundBody("systemone", "jev-latest", "Evidence", "Rate this", "score", ["low", "medium", "high"])).toEqual({
      model: "jev-latest", state: "Evidence", questions: { prioritize_hotfix: { type: "score", instructions: "Rate this", criteria: ["low", "medium", "high"] } },
    });
  });

  it("preserves one embedding text and turns non-empty lines into independent inputs", () => {
    expect(buildEmbeddingPlaygroundInput(" one \n two ", "single")).toBe(" one \n two ");
    expect(buildEmbeddingPlaygroundInput(" one \r\n\r\n two \n", "lines")).toEqual(["one", "two"]);
  });

  it("requires an explicit embedding model and validates optional dimensions", () => {
    expect(buildEmbeddingPlaygroundBody("google/text-embedding", ["a", "b"], "float", "256")).toEqual({
      model: "google/text-embedding", input: ["a", "b"], encoding_format: "float", dimensions: 256,
    });
    expect(() => buildEmbeddingPlaygroundBody("fr-auto", "text", "float", "")).toThrow(/concrete embedding model/);
    expect(() => buildEmbeddingPlaygroundBody("nim/embed", "text", "base64", "1.5")).toThrow(/positive whole number/);
    expect(() => buildEmbeddingPlaygroundBody("nim/embed", [], "float", "")).toThrow(/at least one input/);
  });

  it("accepts model arrays and OpenAI-style discovery envelopes while ignoring malformed rows", () => {
    expect(extractPlaygroundModels({ data: [{ id: "nvidia/embed" }, { name: "missing id" }, null] })).toEqual([{ id: "nvidia/embed" }]);
    expect(extractPlaygroundModels([{ id: "google/embed" }])).toEqual([{ id: "google/embed" }]);
    expect(extractPlaygroundModels({ data: "not-an-array" })).toEqual([]);
  });
});

import { buildSpeechPlaygroundBody, buildTranscriptionPlaygroundForm } from "@/lib/playground";

describe("audio playground request builders", () => {
  it("builds a speech body with only the fields the user set", () => {
    expect(buildSpeechPlaygroundBody("fish/s3-pro-free", "Hello.", "mp3", "", "")).toEqual({ model: "fish/s3-pro-free", input: "Hello.", response_format: "mp3" });
    expect(buildSpeechPlaygroundBody("fish/s3-pro", "Hi", "opus", " abc123 ", "1.25")).toEqual({ model: "fish/s3-pro", input: "Hi", response_format: "opus", voice: "abc123", speed: 1.25 });
  });

  it("rejects aliases, empty text and out-of-range speed before any request", () => {
    expect(() => buildSpeechPlaygroundBody("fr-auto", "Hi", "mp3", "", "")).toThrow(/concrete speech model/);
    expect(() => buildSpeechPlaygroundBody("fish/s3-pro", "   ", "mp3", "", "")).toThrow(/Enter the text/);
    expect(() => buildSpeechPlaygroundBody("fish/s3-pro", "Hi", "mp3", "", "3")).toThrow(/between 0.5 and 2/);
  });

  it("builds a multipart transcription form with the file, model and optional language", () => {
    const file = new File([new Uint8Array([1, 2])], "clip.mp3", { type: "audio/mpeg" });
    const form = buildTranscriptionPlaygroundForm(file, "fish/transcribe-2-pro", " en ");
    expect(form.get("model")).toBe("fish/transcribe-2-pro");
    expect(form.get("language")).toBe("en");
    expect(form.get("file")).toBeInstanceOf(File);
    expect(buildTranscriptionPlaygroundForm(file, "fish/transcribe-2-pro", "").has("language")).toBe(false);
    expect(() => buildTranscriptionPlaygroundForm(file, "fr-auto", "")).toThrow(/concrete transcription model/);
  });
});

import { buildDocumentPlaygroundForm, buildRerankPlaygroundBody, splitPlaygroundDocuments } from "@/lib/playground";

describe("retrieval playground request builders", () => {
  it("splits passages one per line and drops blank lines", () => {
    expect(splitPlaygroundDocuments("Paris\r\n\n  Lyon  \n")).toEqual(["Paris", "Lyon"]);
  });

  it("builds a rerank body with explicit model, bounded top_n and returned document text", () => {
    expect(buildRerankPlaygroundBody("nvidia/nvidia/nemotron-3.5-rerank-8b", " capital ", ["a", "b"], "1", "END")).toEqual({
      model: "nvidia/nvidia/nemotron-3.5-rerank-8b", query: "capital", documents: ["a", "b"], top_n: 1, truncate: "END", return_documents: true,
    });
    expect(() => buildRerankPlaygroundBody("fr-auto", "q", ["a"], "", "NONE")).toThrow(/concrete rerank model/);
    expect(() => buildRerankPlaygroundBody("nvidia/nvidia/nemotron-3.5-rerank-8b", "q", ["a"], "2", "NONE")).toThrow(/from 1 to 1/);
    expect(() => buildRerankPlaygroundBody("nvidia/nvidia/nemotron-3.5-rerank-8b", "", ["a"], "", "NONE")).toThrow(/query/);
  });

  it("builds a page upload form with an optional token budget", () => {
    const page = new File([new Uint8Array([1])], "page.png", { type: "image/png" });
    const form = buildDocumentPlaygroundForm(page, "nvidia/nvidia/nemotron-3.5-parse", "2048");
    expect(form.get("model")).toBe("nvidia/nvidia/nemotron-3.5-parse");
    expect(form.get("max_output_tokens")).toBe("2048");
    expect((form.get("file") as File).name).toBe("page.png");
    expect(buildDocumentPlaygroundForm(page, "nvidia/nvidia/nemotron-3.5-parse", "").has("max_output_tokens")).toBe(false);
    expect(() => buildDocumentPlaygroundForm(page, "nvidia/nvidia/nemotron-3.5-parse", "9500")).toThrow(/1 to 9000/);
  });
});

import { buildOcrPlaygroundForm } from "@/lib/playground";

describe("OCR playground request builder", () => {
  it("sends one document with an explicit model and no alias", () => {
    const file = new File([new Uint8Array([37, 80, 68, 70])], "scan.pdf", { type: "application/pdf" });
    const form = buildOcrPlaygroundForm(file, "chandra/ocr");
    expect(form.get("model")).toBe("chandra/ocr");
    expect(form.get("file")).toBeInstanceOf(File);
    expect(() => buildOcrPlaygroundForm(file, "fr-auto")).toThrow(/concrete OCR model/);
  });
});

describe("moderation and extract playground builders", () => {
  it("builds one moderation body with the trimmed language and refuses aliases and empty text", () => {
    expect(buildModerationPlaygroundBody("sightengine/text-rules", "hello", " EN ")).toEqual({ model: "sightengine/text-rules", input: "hello", lang: "en" });
    expect(buildModerationPlaygroundBody("sightengine/text-rules", "hello", "")).toEqual({ model: "sightengine/text-rules", input: "hello" });
    expect(() => buildModerationPlaygroundBody("fr-auto", "hello", "en")).toThrow(/aliases are not supported/);
    expect(() => buildModerationPlaygroundBody("sightengine/text-rules", "   ", "en")).toThrow(/Enter the text/);
    expect(() => buildModerationPlaygroundBody("sightengine/text-rules", "x".repeat(10_001), "en")).toThrow(/10,000/);
  });

  it("builds an extract body with the trimmed URL and refuses aliases and blank URLs", () => {
    expect(buildExtractPlaygroundBody("jina/reader", "  https://example.com ")).toEqual({ model: "jina/reader", url: "https://example.com" });
    expect(() => buildExtractPlaygroundBody("fr-fast", "https://example.com")).toThrow(/aliases are not supported/);
    expect(() => buildExtractPlaygroundBody("jina/reader", " ")).toThrow(/Enter the public page URL/);
  });
});

describe("translation and search playground bodies", () => {
  it("builds a translation body and refuses aliases, empty text and text over 500 characters", () => {
    expect(buildTranslationPlaygroundBody("mymemory/translate", " Hello ", "en", " fr ")).toEqual({ model: "mymemory/translate", input: " Hello ", source: "en", target: "fr" });
    expect(() => buildTranslationPlaygroundBody("fr-auto", "x", "en", "fr")).toThrow(/concrete/);
    expect(() => buildTranslationPlaygroundBody("mymemory/translate", " ", "en", "fr")).toThrow(/Enter/);
    expect(() => buildTranslationPlaygroundBody("mymemory/translate", "é".repeat(501), "fr", "en")).toThrow(/500 characters/);
    expect(buildTranslationPlaygroundBody("mymemory/translate", "😀".repeat(500), "en", "fr")).toMatchObject({ input: "😀".repeat(500) });
  });

  it("builds a search body with optional domains and refuses bad counts", () => {
    expect(buildSearchPlaygroundBody("exa/search", " rust ", 3, "highlights", "")).toEqual({ model: "exa/search", query: "rust", num_results: 3, contents: "highlights" });
    expect(buildSearchPlaygroundBody("exa/search", "q", 1, "none", "docs.rs, example.com")).toMatchObject({ include_domains: ["docs.rs", "example.com"] });
    expect(() => buildSearchPlaygroundBody("exa/search", "q", 11, "none", "")).toThrow(/1 to 10/);
  });

  it("adds result reading to a search body, capped at the number of results", () => {
    expect(buildSearchPlaygroundBody("firecrawl/search", "q", 3, "highlights", "", 5, 4_000)).toMatchObject({ read_results: 3, read_max_chars: 4_000 });
    expect(buildSearchPlaygroundBody("exa/search", "q", 3, "highlights", "", 0)).not.toHaveProperty("read_results");
    expect(() => buildSearchPlaygroundBody("exa/search", "q", 3, "highlights", "", 6)).toThrow(/0 to 5/);
  });

  it("builds a research body from a depth preset and refuses an empty question or no search model", () => {
    expect(buildResearchPlaygroundBody(" Why? ", ["exa/search", "tavily/search", "firecrawl/search", "x"], "quick", { planner: "auto" })).toEqual({ question: "Why?", search_models: ["exa/search", "tavily/search", "firecrawl/search"], models: { planner: "auto" }, max_rounds: 1, queries_per_round: 2, results_per_query: 5, pages_per_round: 3, page_chars: 6_000 });
    expect(() => buildResearchPlaygroundBody(" ", ["exa/search"], "quick", {})).toThrow(/question/);
    expect(() => buildResearchPlaygroundBody("q", [], "quick", {})).toThrow(/search model/);
  });
});

describe("search lab helpers", () => {
  it("parses complete SSE frames and keeps the unfinished tail", () => {
    const { events, rest } = parseSseFrames('event: phase\ndata: {"message":"Plan"}\n\nevent: heartbeat\ndata: {}\n\nevent: final\ndata: {"rep');
    expect(events).toEqual([{ event: "phase", data: { message: "Plan" } }, { event: "heartbeat", data: {} }]);
    expect(rest).toBe('event: final\ndata: {"rep');
  });

  it("counts results only one provider found and results every provider found", () => {
    const stats = compareSearchRuns([
      { model: "exa/search", urls: ["https://a.test/x", "https://www.b.test/y/"], durationMs: 1 },
      { model: "tavily/search", urls: ["https://b.test/y", "https://c.test/z"], durationMs: 1 },
      { model: "firecrawl/search", urls: [], durationMs: 1, error: "rate limited" },
    ]);
    expect(stats.shared).toEqual(["b.test/y"]);
    expect(stats.perModel).toEqual([{ model: "exa/search", results: 2, unique: 1 }, { model: "tavily/search", results: 2, unique: 1 }, { model: "firecrawl/search", results: 0, unique: 0 }]);
  });

  it("links citations to known sources only", () => {
    expect(linkCitations("A [1] and [9] and [link](https://x.test).", [{ id: 1, url: "https://a.test" }])).toBe("A [[1]](https://a.test) and [9] and [link](https://x.test).");
    expect(linkCitations("A [1].", [{ id: 1, url: "https://a.test" }], new Map([[1, 'He said "go" (twice)\nthen left']]))).toBe('A [[1]](https://a.test "“He said go twice then left”").');
  });
});
