import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { EXTRACT_MODEL_BY_ID } from "@/lib/models/extract-catalog";
import { validateExtractBody } from "@/lib/extract-requests";
import { dispatchJinaExtract } from "@/lib/providers/extract-routing";

export const runtime = "nodejs";
export const maxDuration = 60;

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

  const validated = validateExtractBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);

  const model = EXTRACT_MODEL_BY_ID.get(validated.model!);
  if (!model || model.status !== "ready") return jsonError(404, "Extract model not found", "model_not_found", requestId, "model");

  const auth = await authenticateClient(request, "extract", model.id);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const result = await dispatchJinaExtract({ requestId, clientId: auth.key._id.toString(), url: validated.url! });
  if (!result.ok) return result.response;

  return Response.json({
    id: requestId,
    object: "extract",
    model: model.id,
    url: result.page.url,
    final_url: result.page.finalUrl,
    title: result.page.title,
    description: result.page.description,
    content: result.page.content,
    truncated: result.page.truncated,
  }, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id },
  });
}
