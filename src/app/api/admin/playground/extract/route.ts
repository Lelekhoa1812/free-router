import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { EXTRACT_MODEL_BY_ID } from "@/lib/models/extract-catalog";
import { validateExtractBody } from "@/lib/extract-requests";
import { dispatchJinaExtract } from "@/lib/providers/extract-routing";

export const runtime = "nodejs";
export const maxDuration = 60;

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
  const validated = validateExtractBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const model = EXTRACT_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Extract model not found", "model_not_found", requestId, "model");

  const result = await dispatchJinaExtract({ requestId, clientId: "admin-playground", url: validated.url! });
  if (!result.ok) return result.response;
  return Response.json({
    request_id: requestId,
    id: requestId,
    object: "extract",
    model: model.id,
    url: result.page.url,
    final_url: result.page.finalUrl,
    title: result.page.title,
    description: result.page.description,
    content: result.page.content,
    truncated: result.page.truncated,
  }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id } });
}
