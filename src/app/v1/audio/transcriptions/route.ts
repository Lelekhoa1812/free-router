import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError } from "@/lib/http";
import { TRANSCRIPTION_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { dispatchFishAudio } from "@/lib/providers/audio-routing";
import { fishTranscribe } from "@/lib/providers/fish-audio";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Vercel functions reject request bodies above 4.5 MB before this code runs; the limit keeps room for multipart framing. */
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const allowedFields = new Set(["file", "model", "language", "response_format"]);
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})?$/;

async function readBounded(request: Request, max: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid_body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error("body_too_large");
    }
    chunks.push(value);
  }
  return new Blob(chunks as BlobPart[]);
}

function invalid(message: string, code: string, param: string) {
  return { error: { message, code, param } };
}

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return jsonError(415, "Send the audio as multipart/form-data in the file field.", "unsupported_media_type", requestId);
  }
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return jsonError(415, "Send an uncompressed multipart request.", "unsupported_media_type", requestId);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) return jsonError(413, "Audio upload exceeds 4 MiB.", "request_too_large", requestId);

  let bytes: Blob;
  try { bytes = await readBounded(request, MAX_UPLOAD_BYTES); }
  catch (error) {
    if (error instanceof Error && error.message === "body_too_large") return jsonError(413, "Audio upload exceeds 4 MiB.", "request_too_large", requestId);
    return jsonError(400, "The request body could not be read.", "invalid_request", requestId);
  }

  let form: FormData;
  try { form = await new Response(bytes, { headers: { "content-type": contentType } }).formData(); }
  catch { return jsonError(400, "The multipart body could not be parsed.", "invalid_multipart", requestId); }

  const invalidField = (() => {
    for (const key of new Set(form.keys())) if (!allowedFields.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
    const files = form.getAll("file");
    if (files.length !== 1 || !(files[0] instanceof File) || files[0].size === 0) return invalid("file must be one non-empty audio file.", "invalid_request", "file");
    const model = form.get("model");
    if (typeof model !== "string" || !model) return invalid("model is required.", "missing_required_parameter", "model");
    const language = form.get("language");
    if (language !== null && typeof language !== "string") return invalid("language must be a text field.", "invalid_language", "language");
    if (language && !LANGUAGE_PATTERN.test(language)) return invalid("language must be an ISO 639 code such as en or zh.", "invalid_language", "language");
    const responseFormat = form.get("response_format") ?? "json";
    if (responseFormat !== "json" && responseFormat !== "text") return invalid("response_format must be json or text.", "unsupported_parameter", "response_format");
    return undefined;
  })();
  if (invalidField) return jsonError(400, invalidField.error.message, invalidField.error.code, requestId, invalidField.error.param);

  const file = form.get("file") as File;
  const modelId = form.get("model") as string;
  const language = (form.get("language") as string | null) || undefined;
  const responseFormat = (form.get("response_format") as string | null) ?? "json";

  const auth = await authenticateClient(request, "audio", modelId);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = TRANSCRIPTION_MODEL_BY_ID.get(modelId);
  if (!model || model.status !== "ready") return jsonError(404, "Transcription model not found.", "model_not_found", requestId, "model");

  const dispatched = await dispatchFishAudio({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "audio.transcriptions",
    model,
    call: (credential, signal) => fishTranscribe(credential, model.upstream, file, language, signal),
  });
  if (!dispatched.ok) return dispatched.response;
  await dispatched.release();

  const transcript = dispatched.value;
  const headers = { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id, "x-freerouter-account-slot": String(dispatched.credential.slot) };
  if (responseFormat === "text") return new Response(transcript.text, { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  return Response.json({
    text: transcript.text,
    ...(transcript.duration !== undefined ? { duration: transcript.duration } : {}),
    ...(transcript.language ? { language: transcript.language } : {}),
  }, { headers });
}
