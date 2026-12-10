import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { SEARCH_TOTAL_MS, SEARCH_WITH_READ_TOTAL_MS, dispatchSearch, searchPayload } from "@/lib/providers/search-routing";
import { readSearchResults } from "@/lib/providers/search-reading";
import { validateSearchBody } from "@/lib/search-requests";

export const runtime = "nodejs";
/** Reading result pages after the search needs more than the 60 s a bare search does. */
export const maxDuration = 120;

export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  const requestId = `fr_${randomUUID()}`;
  const startedAt = Date.now();
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    return jsonError(message === "body_too_large" ? 413 : message === "unsupported_content_type" || message === "unsupported_encoding" ? 415 : 400, message, "invalid_request", requestId);
  }
  const validated = validateSearchBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const searchRequest = validated.request!;

  const model = SEARCH_MODEL_BY_ID.get(searchRequest.model);
  if (!model || model.status !== "ready") return jsonError(404, "Search model not found", "model_not_found", requestId, "model");

  const result = await dispatchSearch({
    requestId,
    clientId: "admin-playground",
    model,
    request: searchRequest,
    signal: request.signal,
    deadlineAt: startedAt + SEARCH_TOTAL_MS,
  });
  if (!result.ok) return result.response;
  const reads = searchRequest.readResults
    ? await readSearchResults({ requestId, clientId: "admin-playground", results: result.value.results, count: searchRequest.readResults, maxChars: searchRequest.readMaxChars ?? 12_000, deadlineAt: startedAt + SEARCH_WITH_READ_TOTAL_MS, signal: request.signal })
    : [];
  return Response.json({ id: requestId, request_id: requestId, ...searchPayload(model, result.value, reads) }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
