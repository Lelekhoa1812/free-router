import { afterEach, describe, expect, it, vi } from "vitest";
import { DOCUMENT_MODEL_BY_ID, RERANK_MODEL_BY_ID } from "@/lib/models/retrieval-catalog";
import {
  buildRerankBody,
  RetrievalRequestError,
  detectParseImageType,
  fitRerankDocuments,
  normalizeParseResponse,
  normalizeRerankResponse,
  relevanceScore,
  RetrievalProviderError,
  upstreamParse,
  upstreamRerank,
  type CanonicalRerankRequest,
} from "./nvidia-retrieval";

const rerank = RERANK_MODEL_BY_ID.get("nvidia/nvidia/nemotron-3.5-rerank-8b")!;
const parse = DOCUMENT_MODEL_BY_ID.get("nvidia/nvidia/nemotron-3.5-parse")!;
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function request(overrides: Partial<CanonicalRerankRequest> = {}): CanonicalRerankRequest {
  return { model: rerank.id, query: "capital of France", documents: ["Paris is the capital.", "Bananas are yellow.", "Lyon is a city."], truncate: "NONE", return_documents: false, ...overrides };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rerank request and response", () => {
  it("maps the canonical request onto NVIDIA's query and passage shape", () => {
    expect(buildRerankBody(rerank, request({ truncate: "END" }))).toEqual({
      model: "nvidia/nemotron-3.5-rerank-8b",
      query: { text: "capital of France" },
      passages: [{ text: "Paris is the capital." }, { text: "Bananas are yellow." }, { text: "Lyon is a city." }],
      truncate: "END",
    });
  });

  it("orders results by descending logit and keeps the original document indices", () => {
    const response = normalizeRerankResponse(rerank, {
      rankings: [{ index: 1, logit: -4 }, { index: 0, logit: 3 }, { index: 2, logit: 0.5 }],
      usage: { total_tokens: 91 },
    }, request());
    expect(response.results.map((row) => row.index)).toEqual([0, 2, 1]);
    expect(response.results[0].relevance_score).toBeGreaterThan(response.results[1].relevance_score);
    expect(response.results[0]).not.toHaveProperty("document");
    expect(response.usage).toEqual({ total_tokens: 91 });
    expect(response.model).toBe(rerank.id);
  });

  it("applies top_n after sorting and attaches document text only when requested", () => {
    const response = normalizeRerankResponse(rerank, {
      rankings: [{ index: 0, logit: 1 }, { index: 1, logit: -2 }, { index: 2, logit: 0 }],
    }, request({ top_n: 2, return_documents: true }));
    expect(response.results).toEqual([
      { index: 0, relevance_score: relevanceScore(1), document: { text: "Paris is the capital." } },
      { index: 2, relevance_score: relevanceScore(0), document: { text: "Lyon is a city." } },
    ]);
    expect(response.usage).toBeUndefined();
  });

  it("rejects rankings that are duplicated, out of range, non-finite, or incomplete", () => {
    const bad = [
      { rankings: [{ index: 0, logit: 1 }, { index: 0, logit: 2 }, { index: 2, logit: 3 }] },
      { rankings: [{ index: 0, logit: 1 }, { index: 1, logit: 2 }, { index: 5, logit: 3 }] },
      { rankings: [{ index: 0, logit: 1 }, { index: 1, logit: Number.NaN }, { index: 2, logit: 3 }] },
      { rankings: [{ index: 0, logit: 1 }, { index: 1, logit: 2 }] },
      { rankings: "nope" },
    ];
    for (const payload of bad) {
      expect(() => normalizeRerankResponse(rerank, payload, request())).toThrow(RetrievalProviderError);
    }
  });

  it("keeps relevance scores monotonic and bounded", () => {
    expect(relevanceScore(-10)).toBeLessThan(relevanceScore(0));
    expect(relevanceScore(0)).toBe(0.5);
    expect(relevanceScore(12)).toBeLessThanOrEqual(1);
  });

  it("posts to the retrieval host with bearer auth and never echoes upstream error bodies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "rate_limited" }, detail: "secret passage text" }), { status: 429, headers: { "retry-after": "7" } }));
    vi.stubGlobal("fetch", fetchMock);
    const error = await upstreamRerank(rerank, { secret: "nvapi-test" }, request()).catch((caught) => caught);
    expect(fetchMock).toHaveBeenCalledWith("https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ authorization: "Bearer nvapi-test" }),
    }));
    expect(error).toBeInstanceOf(RetrievalProviderError);
    expect(error).toMatchObject({ status: 429, code: "upstream_retrieval_error", providerCode: "rate_limited", retryAfter: "7" });
    expect(error.message).not.toContain("secret passage");
  });

  it("returns a normalized list from a successful upstream response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ rankings: [{ index: 0, logit: 2 }, { index: 1, logit: -1 }, { index: 2, logit: 0 }], usage: { prompt_tokens: 40, total_tokens: 40 } })));
    const response = await upstreamRerank(rerank, { secret: "k" }, request({ top_n: 1 }));
    expect(response.results).toHaveLength(1);
    expect(response.results[0].index).toBe(0);
    expect(response.usage).toEqual({ total_tokens: 40 });
  });
});

describe("rerank pair window", () => {
  const window = Math.floor(rerank.maxPairTokens * 3.2);

  it("passes passages that fit the window unchanged", () => {
    expect(fitRerankDocuments(rerank, request())).toEqual(request().documents);
  });

  it("rejects an overlong passage with a 400 that names it when truncate is NONE", () => {
    const body = request({ documents: ["short", "x".repeat(window)] });
    expect(() => fitRerankDocuments(rerank, body)).toThrow(RetrievalRequestError);
    try {
      fitRerankDocuments(rerank, body);
    } catch (error) {
      expect(error).toMatchObject({ status: 400, code: "input_too_large" });
      expect((error as Error).message).toContain("documents[1]");
    }
  });

  it("trims an overlong passage to the window when truncate is END", () => {
    const fitted = fitRerankDocuments(rerank, request({ query: "capital", documents: ["short", "y".repeat(window * 2)], truncate: "END" }));
    expect(fitted[0]).toBe("short");
    expect(fitted[1].length).toBe(window - "capital".length);
  });

  it("rejects a query that alone fills the window", () => {
    expect(() => fitRerankDocuments(rerank, request({ query: "q".repeat(window) }))).toThrow(RetrievalRequestError);
  });
});

describe("document parse", () => {
  it("detects PNG and JPEG by magic bytes and rejects other content", () => {
    expect(detectParseImageType(new Uint8Array([...PNG_HEADER, 0, 0]))).toBe("image/png");
    expect(detectParseImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectParseImageType(new TextEncoder().encode("%PDF-1.7"))).toBeUndefined();
    expect(detectParseImageType(new Uint8Array([0x89, 0x50]))).toBeUndefined();
  });

  it("validates the parse response envelope", () => {
    expect(normalizeParseResponse(parse, { content: "# Title", finish_reason: "stop", usage: { output_tokens: 3 } })).toEqual({
      object: "document.parse",
      model: parse.id,
      content: "# Title",
      finish_reason: "stop",
      usage: { output_tokens: 3 },
    });
    expect(() => normalizeParseResponse(parse, { content: 1, finish_reason: "stop", usage: { output_tokens: 1 } })).toThrow(RetrievalProviderError);
    expect(() => normalizeParseResponse(parse, { content: "x", finish_reason: "error", usage: { output_tokens: 1 } })).toThrow(RetrievalProviderError);
    expect(() => normalizeParseResponse(parse, { content: "x", finish_reason: "stop", usage: { output_tokens: -1 } })).toThrow(RetrievalProviderError);
  });

  it("sends the page and decoding options as multipart parts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ content: "page", finish_reason: "length", usage: { output_tokens: 1024 } }));
    vi.stubGlobal("fetch", fetchMock);
    const bytes = new Uint8Array([...PNG_HEADER, 1, 2, 3]);
    const response = await upstreamParse(parse, { secret: "k" }, { bytes, mime: "image/png", maxOutputTokens: 1024 });
    expect(response.finish_reason).toBe("length");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-parse/parse");
    const form = init.body as FormData;
    const document = form.get("document") as File;
    expect(document.type).toBe("image/png");
    expect(document.size).toBe(bytes.length);
    expect(JSON.parse(await (form.get("options") as File).text())).toEqual({ decoding: { max_output_tokens: 1024 } });
  });
});
