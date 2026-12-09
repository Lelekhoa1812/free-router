import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { TRANSLATION_MODEL_BY_ID } from "@/lib/models/translation-catalog";
import { TRANSLATION_TOTAL_MS, dispatchMyMemoryTranslation, translationPayload } from "@/lib/providers/translation-routing";
import { validateTranslationBody } from "@/lib/translation-requests";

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

  const validated = validateTranslationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);

  const auth = await authenticateClient(request, "translation", validated.model!);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = TRANSLATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Translation model not found", "model_not_found", requestId, "model");

  const result = await dispatchMyMemoryTranslation({
    requestId,
    clientId: auth.key._id.toString(),
    inputs: validated.inputs!,
    source: validated.source!,
    target: validated.target!,
    signal: request.signal,
    deadlineAt: startedAt + TRANSLATION_TOTAL_MS,
  });
  if (!result.ok) return result.response;
  return Response.json({ id: requestId, ...translationPayload(result.results, validated.source!, validated.target!) }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
