import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { RERANK_MODEL_BY_ID, type RerankModelProfile } from "@/lib/models/retrieval-catalog";
import { dispatchNvidiaRetrieval } from "@/lib/providers/retrieval-routing";
import { fitRerankDocuments, RERANK_TRUNCATE_MODES, RetrievalRequestError, upstreamRerank, type CanonicalRerankRequest } from "@/lib/providers/nvidia-retrieval";

export const runtime = "nodejs";
export const maxDuration = 300;

const allowedFields = new Set(["model", "query", "documents", "top_n", "truncate", "return_documents"]);
const MAX_DOCUMENTS = 100;
const MAX_QUERY_CHARS = 8_192;
const MAX_DOCUMENT_CHARS = 200_000;
const MAX_TOTAL_CHARS = 256_000;

type Invalid = { message: string; code: string; param: string };

function validateBody(value: unknown): { body?: CanonicalRerankRequest; error?: Invalid } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: { message: "Request body must be a JSON object.", code: "invalid_request", param: "body" } };
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!allowedFields.has(key)) return { error: { message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  if (typeof body.model !== "string" || !body.model) return { error: { message: "model is required.", code: "missing_required_parameter", param: "model" } };
  if (typeof body.query !== "string" || !body.query.trim()) return { error: { message: "query must be a non-empty string.", code: "invalid_query", param: "query" } };
  if (body.query.length > MAX_QUERY_CHARS) return { error: { message: `query must be at most ${MAX_QUERY_CHARS} characters.`, code: "input_too_large", param: "query" } };
  if (!Array.isArray(body.documents) || body.documents.length < 1) return { error: { message: "documents must be a non-empty array of strings.", code: "invalid_documents", param: "documents" } };
  if (body.documents.length > MAX_DOCUMENTS) return { error: { message: `documents supports at most ${MAX_DOCUMENTS} passages per request.`, code: "batch_too_large", param: "documents" } };
  if (!body.documents.every((document) => typeof document === "string" && document.trim().length > 0)) {
    return { error: { message: "Every document must be a non-empty string.", code: "invalid_documents", param: "documents" } };
  }
  const documents = body.documents as string[];
  if (documents.some((document) => document.length > MAX_DOCUMENT_CHARS)) return { error: { message: `Each document must be at most ${MAX_DOCUMENT_CHARS} characters.`, code: "input_too_large", param: "documents" } };
  if (documents.reduce((sum, document) => sum + document.length, body.query.length) > MAX_TOTAL_CHARS) {
    return { error: { message: `query and documents together must be at most ${MAX_TOTAL_CHARS} characters.`, code: "input_too_large", param: "documents" } };
  }
  if (body.top_n !== undefined && (!Number.isSafeInteger(body.top_n) || Number(body.top_n) < 1 || Number(body.top_n) > documents.length)) {
    return { error: { message: "top_n must be an integer from 1 to the number of documents.", code: "invalid_top_n", param: "top_n" } };
  }
  const truncate = body.truncate ?? "NONE";
  if (typeof truncate !== "string" || !(RERANK_TRUNCATE_MODES as readonly string[]).includes(truncate)) {
    return { error: { message: "truncate must be NONE or END.", code: "invalid_truncate", param: "truncate" } };
  }
  if (body.return_documents !== undefined && typeof body.return_documents !== "boolean") {
    return { error: { message: "return_documents must be a boolean.", code: "invalid_return_documents", param: "return_documents" } };
  }
  return {
    body: {
      model: body.model,
      query: body.query,
      documents,
      top_n: body.top_n as number | undefined,
      truncate: truncate as CanonicalRerankRequest["truncate"],
      return_documents: body.return_documents === true,
    },
  };
}

/** Each passage is scored with the query, so the query is counted once per passage. */
function tokenEstimate(query: string, documents: string[]) {
  return Math.max(1, documents.reduce((total, document) => total + Math.ceil((query.length + document.length) / 3.2), 0));
}

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    if (message === "body_too_large") return jsonError(413, "Request body exceeds 4 MiB.", "request_too_large", requestId);
    if (message === "unsupported_content_type" || message === "unsupported_encoding") return jsonError(415, "Send an uncompressed application/json request.", "unsupported_media_type", requestId);
    return jsonError(400, "Request body is not valid JSON.", "invalid_json", requestId);
  }
  const validated = validateBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
  const body = validated.body;

  const auth = await authenticateClient(request, "rerank", body.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model: RerankModelProfile | undefined = RERANK_MODEL_BY_ID.get(body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Rerank model not found.", "model_not_found", requestId, "model");

  let scored: CanonicalRerankRequest;
  try {
    scored = { ...body, documents: fitRerankDocuments(model, body) };
  } catch (error) {
    if (error instanceof RetrievalRequestError) return jsonError(error.status, error.message, error.code, requestId, "documents");
    throw error;
  }

  const result = await dispatchNvidiaRetrieval({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "rerank",
    model: { id: model.id, provider: model.provider, upstream: model.upstream, label: model.label },
    estimate: tokenEstimate(scored.query, scored.documents),
    call: (credential, signal) => upstreamRerank(model, credential, scored, signal),
    usageTotal: (value) => value.usage?.total_tokens,
  });
  if (!result.ok) return result.response;

  return Response.json(result.value, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
