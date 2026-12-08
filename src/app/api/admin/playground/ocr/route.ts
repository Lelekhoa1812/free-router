import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, sameOrigin } from "@/lib/http";
import { OCR_MODEL_BY_ID } from "@/lib/models/ocr-catalog";
import { parseOcrForm, runOcrRequest } from "@/lib/ocr-requests";
import { readMultipartForm } from "@/lib/retrieval-requests";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  const requestId = `fr_${randomUUID()}`;
  const body = await readMultipartForm(request);
  if (!body.form) return jsonError(body.error!.status, body.error!.message, body.error!.code, requestId, body.error!.param);
  const modelName = typeof body.form.get("model") === "string" ? String(body.form.get("model")) : "";
  const profile = OCR_MODEL_BY_ID.get(modelName);
  const parsed = await parseOcrForm(body.form, profile?.maxPages ?? 30);
  if (!parsed.request) return jsonError(parsed.error!.status, parsed.error!.message, parsed.error!.code, requestId, parsed.error!.param);
  if (!profile || profile.status !== "ready") return jsonError(404, "OCR model not found", "model_not_found", requestId, "model");
  return runOcrRequest({ requestId, clientId: "admin-playground", model: profile, request: parsed.request });
}
