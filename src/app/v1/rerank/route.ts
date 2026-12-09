import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { RERANK_MODEL_BY_ID, type RerankModelProfile } from "@/lib/models/retrieval-catalog";
import { validateRerankBody } from "@/lib/retrieval-requests";
import { dispatchNvidiaRetrieval } from "@/lib/providers/retrieval-routing";
import { tokenCounts } from "@/lib/usage/tokens";
import { fitRerankDocuments, RetrievalRequestError, upstreamRerank, type CanonicalRerankRequest } from "@/lib/providers/nvidia-retrieval";

export const runtime = "nodejs";
export const maxDuration = 300;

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
  const validated = validateRerankBody(parsed);
  if (!validated.body) return jsonError(validated.error!.status, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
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
    usageTokens: (value) => tokenCounts({ total_tokens: value.usage?.total_tokens }),
  });
  if (!result.ok) return result.response;

  return Response.json(result.value, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
