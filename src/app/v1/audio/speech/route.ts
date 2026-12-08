import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { validateSpeechBody } from "@/lib/audio-requests";
import { jsonError, readJson } from "@/lib/http";
import { SPEECH_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { dispatchProviderRequest, streamWithRelease } from "@/lib/providers/provider-routing";
import { checkSpeechForModel, speechCallFor } from "@/lib/providers/audio-models";
import { SPEECH_CONTENT_TYPES } from "@/lib/providers/fish-audio";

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
  const validated = validateSpeechBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
  const body = validated.body;

  const auth = await authenticateClient(request, "audio", body.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = SPEECH_MODEL_BY_ID.get(body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Speech model not found.", "model_not_found", requestId, "model");

  const modelError = checkSpeechForModel(model, body);
  if (modelError) return jsonError(400, modelError.message, modelError.code, requestId, modelError.param);
  const dispatched = await dispatchProviderRequest({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "audio.speech",
    model,
    call: speechCallFor(model, body),
  });
  if (!dispatched.ok) return dispatched.response;

  const audio = dispatched.value;
  return new Response(streamWithRelease(audio.body, dispatched.release), {
    headers: {
      "cache-control": "no-store",
      "content-type": audio.contentType ?? SPEECH_CONTENT_TYPES[body.response_format],
      "x-request-id": requestId,
      "x-freerouter-resolved-model": model.id,
      "x-freerouter-account-slot": String(dispatched.credential.slot),
    },
  });
}
