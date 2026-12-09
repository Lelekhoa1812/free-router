import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { validateImageBody } from "@/lib/image-requests";
import { runImageGeneration } from "@/lib/image-generation";
import { jsonError, readJson } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 300;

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
  const validated = validateImageBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);

  const auth = await authenticateClient(request, "images", validated.body.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  return runImageGeneration({ requestId, clientId: auth.key._id.toString(), body: validated.body });
}
