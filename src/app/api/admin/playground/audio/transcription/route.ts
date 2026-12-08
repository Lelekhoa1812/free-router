import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { MAX_UPLOAD_BYTES, parseTranscriptionForm, readBoundedBody } from "@/lib/audio-requests";
import { jsonError, sameOrigin } from "@/lib/http";
import { TRANSCRIPTION_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { dispatchProviderRequest } from "@/lib/providers/provider-routing";
import { fishTranscribe } from "@/lib/providers/fish-audio";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  const requestId = `fr_${randomUUID()}`;
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) return jsonError(415, "Send the audio as multipart/form-data.", "unsupported_media_type", requestId);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return jsonError(413, "Audio upload exceeds 4 MiB.", "request_too_large", requestId);

  let bytes: Blob;
  try { bytes = await readBoundedBody(request, MAX_UPLOAD_BYTES); }
  catch (error) {
    if (error instanceof Error && error.message === "body_too_large") return jsonError(413, "Audio upload exceeds 4 MiB.", "request_too_large", requestId);
    return jsonError(400, "The request body could not be read.", "invalid_request", requestId);
  }
  let form: FormData;
  try { form = await new Response(bytes, { headers: { "content-type": contentType } }).formData(); }
  catch { return jsonError(400, "The multipart body could not be parsed.", "invalid_multipart", requestId); }

  const parsed = parseTranscriptionForm(form);
  if (!parsed.body) return jsonError(400, parsed.error!.message, parsed.error!.code, requestId, parsed.error!.param);
  const input = parsed.body;
  const model = TRANSCRIPTION_MODEL_BY_ID.get(input.model);
  if (!model || model.status !== "ready") return jsonError(404, "Transcription model not found", "model_not_found", requestId, "model");

  const dispatched = await dispatchProviderRequest({
    requestId,
    clientId: "admin-playground",
    protocol: "audio.transcriptions",
    model,
    call: (credential, signal) => fishTranscribe(credential, model.upstream, input.file, input.language, signal),
  });
  if (!dispatched.ok) return dispatched.response;
  await dispatched.release();

  const transcript = dispatched.value;
  return Response.json({
    text: transcript.text,
    ...(transcript.duration !== undefined ? { duration: transcript.duration } : {}),
    ...(transcript.language ? { language: transcript.language } : {}),
    model: model.id,
    request_id: requestId,
  }, { headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id, "x-freerouter-account-slot": String(dispatched.credential.slot) } });
}
