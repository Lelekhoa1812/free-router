import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { RERANK_MODEL_BY_ID } from "@/lib/models/retrieval-catalog";
import { validateRerankBody } from "@/lib/retrieval-requests";
import { dispatchNvidiaRetrieval } from "@/lib/providers/retrieval-routing";
import { tokenCounts } from "@/lib/usage/tokens";
import { fitRerankDocuments, RetrievalRequestError, upstreamRerank, type CanonicalRerankRequest } from "@/lib/providers/nvidia-retrieval";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  const requestId = `fr_${randomUUID()}`;
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    return jsonError(message === "body_too_large" ? 413 : message === "unsupported_content_type" || message === "unsupported_encoding" ? 415 : 400, message, "invalid_request", requestId);
  }
  const validated = validateRerankBody(parsed);
  if (!validated.body) return jsonError(validated.error!.status, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
  const body = validated.body;

  const model = RERANK_MODEL_BY_ID.get(body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Rerank model not found", "model_not_found", requestId, "model");

  let scored: CanonicalRerankRequest;
  try {
    scored = { ...body, documents: fitRerankDocuments(model, body) };
  } catch (error) {
    if (error instanceof RetrievalRequestError) return jsonError(error.status, error.message, error.code, requestId, "documents");
    throw error;
  }

  const estimate = Math.max(1, scored.documents.reduce((total, document) => total + Math.ceil((scored.query.length + document.length) / 3.2), 0));
  const result = await dispatchNvidiaRetrieval({
    requestId,
    clientId: "admin-playground",
    protocol: "rerank",
    model: { id: model.id, provider: model.provider, upstream: model.upstream, label: model.label },
    estimate,
    call: (credential, signal) => upstreamRerank(model, credential, scored, signal),
    usageTotal: (value) => value.usage?.total_tokens,
    usageTokens: (value) => tokenCounts({ total_tokens: value.usage?.total_tokens }),
  });
  if (!result.ok) return result.response;
  return Response.json({ ...result.value, request_id: requestId }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id } });
}
