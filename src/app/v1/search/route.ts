import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { SEARCH_TOTAL_MS, SEARCH_WITH_READ_TOTAL_MS, dispatchSearch, searchPayload } from "@/lib/providers/search-routing";
import { readSearchResults } from "@/lib/providers/search-reading";
import { validateSearchBody } from "@/lib/search-requests";

export const runtime = "nodejs";
/** Reading result pages after the search needs more than the 60 s a bare search does. */
export const maxDuration = 120;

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

  // Reading result pages is extract work, so the key must hold the extract scope too.
  if (searchRequest.readResults && !auth.key.scopes.includes("extract")) return jsonError(403, "Reading result pages needs a key with the extract scope.", "insufficient_scope", requestId, "read_results");

  const model = SEARCH_MODEL_BY_ID.get(searchRequest.model);
  if (!model || model.status !== "ready") return jsonError(404, "Search model not found", "model_not_found", requestId, "model");

  const result = await dispatchSearch({
    requestId,
    clientId: auth.key._id.toString(),
    model,
    request: searchRequest,
    signal: request.signal,
    deadlineAt: startedAt + SEARCH_TOTAL_MS,
  });
  if (!result.ok) return result.response;
  const reads = searchRequest.readResults
    ? await readSearchResults({ requestId, clientId: auth.key._id.toString(), results: result.value.results, count: searchRequest.readResults, maxChars: searchRequest.readMaxChars ?? 12_000, deadlineAt: startedAt + SEARCH_WITH_READ_TOTAL_MS, signal: request.signal })
    : [];
  return Response.json({ id: requestId, ...searchPayload(model, result.value, reads) }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
