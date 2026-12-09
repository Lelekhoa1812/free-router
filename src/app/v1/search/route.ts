import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { SEARCH_TOTAL_MS, dispatchExaSearch, searchPayload } from "@/lib/providers/search-routing";
import { validateSearchBody } from "@/lib/search-requests";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const startedAt = Date.now();
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    if (message === "body_too_large") return jsonError(413, "Request body exceeds 4 MiB.", "request_too_large", requestId);
    if (message === "unsupported_content_type" || message === "unsupported_encoding") return jsonError(415, "Send an uncompressed application/json request.", "unsupported_media_type", requestId);
    return jsonError(400, "Request body is not valid JSON.", "invalid_json", requestId);
  }

  const validated = validateSearchBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const searchRequest = validated.request!;

  const auth = await authenticateClient(request, "search", searchRequest.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = SEARCH_MODEL_BY_ID.get(searchRequest.model);
  if (!model || model.status !== "ready") return jsonError(404, "Search model not found", "model_not_found", requestId, "model");

  const result = await dispatchExaSearch({
    requestId,
    clientId: auth.key._id.toString(),
    model,
    request: searchRequest,
    signal: request.signal,
    deadlineAt: startedAt + SEARCH_TOTAL_MS,
  });
  if (!result.ok) return result.response;
  return Response.json({ id: requestId, ...searchPayload(model, result.value) }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
