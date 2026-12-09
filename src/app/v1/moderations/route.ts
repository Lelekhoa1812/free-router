import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { validateModerationBody } from "@/lib/moderation-requests";
import { MODERATION_TOTAL_MS, dispatchSightengineModeration, moderationOperations, moderationResult } from "@/lib/providers/moderation-routing";

export const runtime = "nodejs";
export const maxDuration = 300;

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

  const validated = validateModerationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);

  const auth = await authenticateClient(request, "moderation", validated.model!);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = MODERATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Moderation model not found", "model_not_found", requestId, "model");

  const result = await dispatchSightengineModeration({
    requestId,
    clientId: auth.key._id.toString(),
    model,
    inputs: validated.inputs!,
    lang: validated.lang!,
    signal: request.signal,
    deadlineAt: startedAt + MODERATION_TOTAL_MS,
  });
  if (!result.ok) return result.response;

  return Response.json({
    id: requestId,
    object: "moderation",
    model: model.id,
    results: result.results.map(moderationResult),
    usage: { operations: moderationOperations(result.results) },
  }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
