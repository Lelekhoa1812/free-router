import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { validateModerationBody } from "@/lib/moderation-requests";
import { dispatchSightengineModeration } from "@/lib/providers/moderation-routing";
import { SIGHTENGINE_CATEGORIES, type SightengineTextResult } from "@/lib/providers/sightengine-moderation";

export const runtime = "nodejs";
export const maxDuration = 300;

function toResult(value: SightengineTextResult) {
  const categories = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, value.matches[category].length > 0]));
  return {
    flagged: Object.values(categories).some(Boolean),
    categories,
    matches: value.matches,
  };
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

  const validated = validateModerationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);

  const model = MODERATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Moderation model not found", "model_not_found", requestId, "model");

  const auth = await authenticateClient(request, "moderation", model.id);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const result = await dispatchSightengineModeration({
    requestId,
    clientId: auth.key._id.toString(),
    model,
    inputs: validated.inputs!,
    lang: validated.lang!,
  });
  if (!result.ok) return result.response;

  return Response.json({
    id: requestId,
    object: "moderation",
    model: model.id,
    results: result.results.map(toResult),
    usage: { operations: result.results.reduce((sum, item) => sum + item.operations, 0) },
  }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
