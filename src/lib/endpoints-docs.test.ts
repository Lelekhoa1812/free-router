import { describe, expect, it } from "vitest";
import { DOCUMENTED_EMBEDDING_POLICY, ENDPOINT_DOCS } from "@/lib/endpoints-docs";

describe("public endpoint reference inventory", () => {
  it("documents the public Chat, Responses, decisions, and native Jev paths", () => {
    expect(ENDPOINT_DOCS.llm.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v1/models",
      "GET /v1/models/{model}",
      "POST /v1/chat/completions",
      "POST /v1/responses",
      "GET /v1/responses/{id}",
      "GET /v1/responses/{id}/input_items",
      "DELETE /v1/responses/{id}",
    ]);
    expect(ENDPOINT_DOCS.humanizer.map(({ method, path }) => `${method} ${path}`)).toEqual(["POST /v1/humanizer", "GET /v1/models?type=humanizer"]);
    expect(ENDPOINT_DOCS.decisions.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v1/models?type=decision",
      "GET /v1/systemone/models",
      "POST /v1/decisions",
      "POST /v1/systemone",
    ]);
  });

  it("keeps embeddings model-specific and discoverable through the model list", () => {
    expect(DOCUMENTED_EMBEDDING_POLICY).toEqual({
      autoRouted: false,
      modelRequired: true,
      discoveryPath: "/v1/models?type=embedding",
      endpointPath: "/v1/embeddings",
    });
    expect(ENDPOINT_DOCS.embeddings.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v1/models?type=embedding",
      "POST /v1/embeddings",
    ]);
    expect(ENDPOINT_DOCS.embeddings.some(({ path }) => /fr-auto|fr-(?:fast|code|quality)/.test(path))).toBe(false);
  });

  it("includes explanatory copy for every listed endpoint", () => {
    for (const endpoint of Object.values(ENDPOINT_DOCS).flat()) {
      expect(endpoint.title.length).toBeGreaterThan(3);
      expect(endpoint.description.length).toBeGreaterThan(20);
      expect(endpoint.auth).toBe("client");
    }
  });

  it("documents rerank and document parsing as explicit, scoped routes without aliases", () => {
    expect(ENDPOINT_DOCS.retrieval.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "GET /v1/models?type=rerank rerank",
      "POST /v1/rerank rerank",
      "GET /v1/models?type=document documents",
      "POST /v1/documents/parse documents",
    ]);
    expect(ENDPOINT_DOCS.retrieval.some(({ path }) => /fr-auto|fr-(?:fast|code|quality)/.test(path))).toBe(false);
  });

  it("documents document OCR as a documents-scoped route without aliases", () => {
    expect(ENDPOINT_DOCS.ocr.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual(["POST /v1/documents/ocr documents"]);
    expect(ENDPOINT_DOCS.ocr.some(({ path }) => /fr-auto|fr-(?:fast|code|quality)/.test(path))).toBe(false);
  });

  it("documents speech and transcription as audio-scoped routes without aliases", () => {
    expect(ENDPOINT_DOCS.audio.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "POST /v1/audio/speech audio",
      "POST /v1/audio/transcriptions audio",
    ]);
    expect(ENDPOINT_DOCS.audio.some(({ path }) => /fr-auto|fr-(?:fast|code|quality)/.test(path))).toBe(false);
  });

  it("documents moderation and extract as scoped routes without aliases", () => {
    expect(ENDPOINT_DOCS.moderation.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "GET /v1/models?type=moderation moderation",
      "POST /v1/moderations moderation",
    ]);
    expect(ENDPOINT_DOCS.extract.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "GET /v1/models?type=extract extract",
      "POST /v1/extract extract",
    ]);
    for (const endpoint of [...ENDPOINT_DOCS.moderation, ...ENDPOINT_DOCS.extract]) {
      expect(endpoint.path).not.toMatch(/fr-auto|fr-(?:fast|code|quality)/);
    }
  });

  it("documents no retired route family", () => {
    const paths = Object.values(ENDPOINT_DOCS).flat().map(({ path }) => path);
    expect(paths.some((path) => /video|moderations\/ensemble/.test(path))).toBe(false);
  });

  it("documents the rebuilt translation and search routes with their own scopes and no aliases", () => {
    expect(ENDPOINT_DOCS.translation.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "GET /v1/models?type=translation translation",
      "POST /v1/translations translation",
    ]);
    expect(ENDPOINT_DOCS.search.map(({ method, path, scope }) => `${method} ${path} ${scope}`)).toEqual([
      "GET /v1/models?type=search search",
      "POST /v1/search search",
    ]);
  });
});
