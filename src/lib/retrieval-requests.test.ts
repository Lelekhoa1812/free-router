import { describe, expect, it } from "vitest";
import { readMultipartForm, readParsePage, validateParseForm, validateRerankBody, RERANK_MAX_DOCUMENTS } from "./retrieval-requests";

const valid = { model: "nvidia/nvidia/nemotron-3.5-rerank-8b", query: "capital", documents: ["Paris", "Bananas"] };

describe("validateRerankBody", () => {
  it("accepts a minimal request and applies the documented defaults", () => {
    expect(validateRerankBody(valid).body).toEqual({ ...valid, top_n: undefined, truncate: "NONE", return_documents: false });
  });

  it("rejects malformed shapes with a parameter name", () => {
    expect(validateRerankBody([])).toMatchObject({ error: { code: "invalid_request" } });
    expect(validateRerankBody({ ...valid, extra: 1 })).toMatchObject({ error: { code: "unsupported_parameter", param: "extra" } });
    expect(validateRerankBody({ ...valid, query: " " })).toMatchObject({ error: { param: "query" } });
    expect(validateRerankBody({ ...valid, documents: Array.from({ length: RERANK_MAX_DOCUMENTS + 1 }, () => "d") })).toMatchObject({ error: { code: "batch_too_large" } });
    expect(validateRerankBody({ ...valid, documents: ["ok", "  "] })).toMatchObject({ error: { param: "documents" } });
    expect(validateRerankBody({ ...valid, top_n: 3 })).toMatchObject({ error: { code: "invalid_top_n", param: "top_n" } });
    expect(validateRerankBody({ ...valid, truncate: "START" })).toMatchObject({ error: { code: "invalid_truncate" } });
    expect(validateRerankBody({ ...valid, return_documents: "yes" })).toMatchObject({ error: { code: "invalid_return_documents" } });
  });
});

function form(fields: Record<string, string | File | undefined>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) body.append(key, value);
  return body;
}

describe("validateParseForm", () => {
  const page = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], "page.png", { type: "image/png" });

  it("requires one file and bounds the token budget", () => {
    expect(validateParseForm(form({ model: "nvidia/nvidia/nemotron-3.5-parse", file: page }))).toMatchObject({ maxOutputTokens: 9000 });
    expect(validateParseForm(form({ model: "nvidia/nvidia/nemotron-3.5-parse", file: page, max_output_tokens: "512" }))).toMatchObject({ maxOutputTokens: 512 });
    expect(validateParseForm(form({ model: "nvidia/nvidia/nemotron-3.5-parse" }))).toMatchObject({ error: { param: "file" } });
    expect(validateParseForm(form({ file: page }))).toMatchObject({ error: { param: "model" } });
    expect(validateParseForm(form({ model: "m", file: page, max_output_tokens: "9001" }))).toMatchObject({ error: { code: "invalid_max_output_tokens" } });
    expect(validateParseForm(form({ model: "m", file: page, prompt: "x" }))).toMatchObject({ error: { code: "unsupported_parameter" } });
  });
});

describe("readParsePage", () => {
  it("identifies the page by its bytes, not by its declared type", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "x.jpg", { type: "image/jpeg" });
    expect(await readParsePage(png)).toMatchObject({ mime: "image/png" });
    const pdf = new File([new TextEncoder().encode("%PDF-1.7")], "x.png", { type: "image/png" });
    expect(await readParsePage(pdf)).toMatchObject({ error: { status: 415 } });
  });
});

describe("readMultipartForm", () => {
  it("refuses bodies declared over the limit and non-multipart types", async () => {
    const declared = new Request("https://x.test", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=a", "content-length": "9000" }, body: "x" });
    expect(await readMultipartForm(declared, 100)).toMatchObject({ error: { status: 413 } });
    const json = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(await readMultipartForm(json)).toMatchObject({ error: { status: 415 } });
  });

  it("parses a valid multipart body", async () => {
    const body = new FormData();
    body.append("model", "nvidia/nvidia/nemotron-3.5-parse");
    const result = await readMultipartForm(new Request("https://x.test", { method: "POST", body }));
    expect(result.form?.get("model")).toBe("nvidia/nvidia/nemotron-3.5-parse");
  });
});
