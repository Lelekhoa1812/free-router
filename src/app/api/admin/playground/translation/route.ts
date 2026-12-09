import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { TRANSLATION_MODEL_BY_ID } from "@/lib/models/translation-catalog";
import { TRANSLATION_TOTAL_MS, dispatchMyMemoryTranslation, translationPayload } from "@/lib/providers/translation-routing";
import { validateTranslationBody } from "@/lib/translation-requests";

export const runtime = "nodejs";
export const maxDuration = 60;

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
  const validated = validateTranslationBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);

  const model = TRANSLATION_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Translation model not found", "model_not_found", requestId, "model");

  const result = await dispatchMyMemoryTranslation({
    requestId,
    clientId: "admin-playground",
    inputs: validated.inputs!,
    source: validated.source!,
    target: validated.target!,
    signal: request.signal,
    deadlineAt: startedAt + TRANSLATION_TOTAL_MS,
  });
  if (!result.ok) return result.response;
  return Response.json({ id: requestId, request_id: requestId, ...translationPayload(result.results, validated.source!, validated.target!) }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
