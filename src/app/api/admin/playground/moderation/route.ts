import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { validateModerationBody } from "@/lib/moderation-requests";
import { dispatchSightengineModeration } from "@/lib/providers/moderation-routing";
import { SIGHTENGINE_CATEGORIES, type SightengineTextResult } from "@/lib/providers/sightengine-moderation";

export const runtime = "nodejs";
export const maxDuration = 300;

function toResult(value: SightengineTextResult) {
  const categories = Object.fromEntries(SIGHTENGINE_CATEGORIES.map((category) => [category, value.matches[category].length > 0]));
  return { flagged: Object.values(categories).some(Boolean), categories, matches: value.matches };
}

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
  const validated = validateModerationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const model = MODERATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Moderation model not found", "model_not_found", requestId, "model");

  const result = await dispatchSightengineModeration({ requestId, clientId: "admin-playground", model, inputs: validated.inputs!, lang: validated.lang! });
  if (!result.ok) return result.response;
  return Response.json({
    request_id: requestId,
    id: requestId,
    object: "moderation",
    model: model.id,
    results: result.results.map(toResult),
    usage: { operations: result.results.reduce((sum, item) => sum + item.operations, 0) },
  }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id } });
}
