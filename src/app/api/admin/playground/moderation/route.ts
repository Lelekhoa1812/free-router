import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";
import { validateModerationBody } from "@/lib/moderation-requests";
import { MODERATION_TOTAL_MS, dispatchSightengineModeration, moderationOperations, moderationResult } from "@/lib/providers/moderation-routing";

export const runtime = "nodejs";
export const maxDuration = 300;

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
  const validated = validateModerationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const model = MODERATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Moderation model not found", "model_not_found", requestId, "model");

  const result = await dispatchSightengineModeration({ requestId, clientId: "admin-playground", model, inputs: validated.inputs!, lang: validated.lang!, signal: request.signal, deadlineAt: startedAt + MODERATION_TOTAL_MS });
  if (!result.ok) return result.response;
  return Response.json({
    request_id: requestId,
    id: requestId,
    object: "moderation",
    model: model.id,
    results: result.results.map(moderationResult),
    usage: { operations: moderationOperations(result.results) },
  }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id } });
}
