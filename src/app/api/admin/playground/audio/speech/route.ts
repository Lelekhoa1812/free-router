import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { validateSpeechBody } from "@/lib/audio-requests";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { SPEECH_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { dispatchProviderRequest, streamWithRelease } from "@/lib/providers/provider-routing";
import { checkSpeechForModel, speechCallFor } from "@/lib/providers/audio-models";
import { SPEECH_CONTENT_TYPES } from "@/lib/providers/fish-audio";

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
  const validated = validateSpeechBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
  const body = validated.body;

  const model = SPEECH_MODEL_BY_ID.get(body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Speech model not found", "model_not_found", requestId, "model");

  const modelError = checkSpeechForModel(model, body);
  if (modelError) return jsonError(400, modelError.message, modelError.code, requestId, modelError.param);
  const dispatched = await dispatchProviderRequest({
    requestId,
    clientId: "admin-playground",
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
