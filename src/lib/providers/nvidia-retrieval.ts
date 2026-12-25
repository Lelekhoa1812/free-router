import { isDegradedFunction } from "@/lib/failures";
import type { RerankModelProfile, DocumentModelProfile } from "@/lib/models/retrieval-catalog";

export const NVIDIA_RETRIEVAL_BASE_URL = "https://ai.api.nvidia.com/v1/retrieval";
export const RERANK_TRUNCATE_MODES = ["NONE", "END"] as const;
export const PARSE_IMAGE_TYPES = ["image/png", "image/jpeg"] as const;
export type ParseImageType = (typeof PARSE_IMAGE_TYPES)[number];

export interface RetrievalCredential {
  secret: string;
}

export interface CanonicalRerankRequest {
  model: string;
  query: string;
  documents: string[];
  top_n?: number;
  truncate: (typeof RERANK_TRUNCATE_MODES)[number];
  return_documents: boolean;
}

export interface RerankResult {
  index: number;
  relevance_score: number;
  document?: { text: string };
}

export interface NormalizedRerankResponse {
  object: "list";
  model: string;
  results: RerankResult[];
  usage?: { total_tokens: number };
}

export interface ParseInput {
  bytes: Uint8Array;
  mime: ParseImageType;
  maxOutputTokens: number;
}

export interface NormalizedParseResponse {
  object: "document.parse";
  model: string;
  content: string;
  finish_reason: "stop" | "length";
  usage: { output_tokens: number };
}

export class RetrievalRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "RetrievalRequestError";
  }
}

export class RetrievalProviderError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly providerCode?: string, readonly retryAfter?: string) {
    super(message);
    this.name = "RetrievalProviderError";
  }
}

/** Detects the image type from its magic bytes; the declared filename and Content-Type are not trusted. */
export function detectParseImageType(bytes: Uint8Array): ParseImageType | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return undefined;
}

/** NVIDIA returns relevance logits; the sigmoid maps them to (0, 1) without changing their order. */
export function relevanceScore(logit: number) {
  return 1 / (1 + Math.exp(-logit));
}

/** Conservative character-to-token ratio used across the gateway's quota and window estimates. */
export const PAIR_CHARS_PER_TOKEN = 3.2;

/**
 * NVIDIA accepted 32,013 prompt tokens with truncate=NONE in live testing, so the
 * documented pair window is enforced here. A passage that does not fit is rejected
 * with truncate=NONE, or trimmed to fit with truncate=END.
 */
export function fitRerankDocuments(profile: RerankModelProfile, body: CanonicalRerankRequest): string[] {
  const budget = Math.floor(profile.maxPairTokens * PAIR_CHARS_PER_TOKEN);
  if (body.query.length >= budget) {
    throw new RetrievalRequestError("query is too long for this model's pair window.", 400, "input_too_large");
  }
  return body.documents.map((document, index) => {
    if (document.length + body.query.length <= budget) return document;
    if (body.truncate !== "END") {
      throw new RetrievalRequestError(`documents[${index}] exceeds this model's pair window. Set truncate to END to trim it.`, 400, "input_too_large");
    }
    return document.slice(0, budget - body.query.length);
  });
}

export function buildRerankBody(profile: RerankModelProfile, body: CanonicalRerankRequest) {
  return {
    model: profile.upstream,
    query: { text: body.query },
    passages: body.documents.map((text) => ({ text })),
    truncate: body.truncate,
  };
}

export function normalizeRerankResponse(profile: RerankModelProfile, payload: Record<string, unknown>, body: CanonicalRerankRequest): NormalizedRerankResponse {
  const invalid = () => new RetrievalProviderError("Retrieval provider returned an invalid response", 502, "upstream_invalid_response");
  if (!Array.isArray(payload.rankings)) throw invalid();
  const count = body.documents.length;
  if (payload.rankings.length !== count) throw invalid();

  const seen = new Set<number>();
  const ranked = payload.rankings.map((raw) => {
    if (!raw || typeof raw !== "object") throw invalid();
    const row = raw as Record<string, unknown>;
    const index = row.index;
    const logit = row.logit;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= count || seen.has(index)) throw invalid();
    if (typeof logit !== "number" || !Number.isFinite(logit)) throw invalid();
    seen.add(index);
    return { index, logit };
  });

  ranked.sort((a, b) => b.logit - a.logit || a.index - b.index);
  const limit = body.top_n ?? count;
  const results: RerankResult[] = ranked.slice(0, limit).map(({ index, logit }) => ({
    index,
    relevance_score: relevanceScore(logit),
    ...(body.return_documents ? { document: { text: body.documents[index] } } : {}),
  }));

  const usage = payload.usage && typeof payload.usage === "object" && !Array.isArray(payload.usage) ? payload.usage as Record<string, unknown> : undefined;
  const total = typeof usage?.total_tokens === "number" && Number.isFinite(usage.total_tokens)
    ? Math.max(0, Math.round(usage.total_tokens))
    : typeof usage?.prompt_tokens === "number" && Number.isFinite(usage.prompt_tokens) ? Math.max(0, Math.round(usage.prompt_tokens)) : undefined;
  return { object: "list", model: profile.id, results, ...(total !== undefined ? { usage: { total_tokens: total } } : {}) };
}

async function providerFailure(response: Response) {
  let providerCode: string | undefined;
  let status = response.status;
  try {
    const errorBody = await response.clone().json() as any;
    if (status === 400 && isDegradedFunction(errorBody)) status = 503;
    const code = errorBody?.error?.code ?? errorBody?.error?.type ?? errorBody?.code ?? errorBody?.status;
    if (typeof code === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(code)) providerCode = code;
  } catch {
    // Upstream bodies can echo the request text, so they are never copied to clients.
  }
  return new RetrievalProviderError("Retrieval provider request failed", status, "upstream_retrieval_error", providerCode, response.headers.get("retry-after") ?? undefined);
}

export async function upstreamRerank(profile: RerankModelProfile, credential: RetrievalCredential, body: CanonicalRerankRequest, signal?: AbortSignal): Promise<NormalizedRerankResponse> {
  const response = await fetch(`${NVIDIA_RETRIEVAL_BASE_URL}/${profile.upstream}/reranking`, {
    method: "POST",
    headers: { authorization: `Bearer ${credential.secret}`, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(buildRerankBody(profile, body)),
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await providerFailure(response);
  let payload: Record<string, unknown>;
  try {
    payload = await response.json() as Record<string, unknown>;
  } catch {
    throw new RetrievalProviderError("Retrieval provider returned an invalid response", 502, "upstream_invalid_response");
  }
  return normalizeRerankResponse(profile, payload, body);
}

export function normalizeParseResponse(profile: DocumentModelProfile, payload: Record<string, unknown>): NormalizedParseResponse {
  const invalid = () => new RetrievalProviderError("Retrieval provider returned an invalid response", 502, "upstream_invalid_response");
  if (typeof payload.content !== "string") throw invalid();
  if (payload.finish_reason !== "stop" && payload.finish_reason !== "length") throw invalid();
  const usage = payload.usage && typeof payload.usage === "object" ? payload.usage as Record<string, unknown> : undefined;
  if (typeof usage?.output_tokens !== "number" || !Number.isInteger(usage.output_tokens) || usage.output_tokens < 0) throw invalid();
  return { object: "document.parse", model: profile.id, content: payload.content, finish_reason: payload.finish_reason, usage: { output_tokens: usage.output_tokens } };
}

export async function upstreamParse(profile: DocumentModelProfile, credential: RetrievalCredential, input: ParseInput, signal?: AbortSignal): Promise<NormalizedParseResponse> {
  const form = new FormData();
  const extension = input.mime === "image/png" ? "png" : "jpg";
  form.append("document", new File([input.bytes as BlobPart], `page.${extension}`, { type: input.mime }));
  form.append("options", new File([JSON.stringify({ decoding: { max_output_tokens: input.maxOutputTokens } })], "options.json", { type: "application/json" }));
  const response = await fetch(`${NVIDIA_RETRIEVAL_BASE_URL}/${profile.upstream}/parse`, {
    method: "POST",
    headers: { authorization: `Bearer ${credential.secret}`, accept: "application/json" },
    body: form,
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw await providerFailure(response);
  let payload: Record<string, unknown>;
  try {
    payload = await response.json() as Record<string, unknown>;
  } catch {
    throw new RetrievalProviderError("Retrieval provider returned an invalid response", 502, "upstream_invalid_response");
  }
  return normalizeParseResponse(profile, payload);
}
