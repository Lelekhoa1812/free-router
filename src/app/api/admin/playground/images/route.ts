import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { runImageGeneration } from "@/lib/image-generation";
import { validateImageBody } from "@/lib/image-requests";
import { jsonError, readJson, sameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 300;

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
  const validated = validateImageBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);

  return runImageGeneration({ requestId, clientId: "admin-playground", body: validated.body });
}
