import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { SPEECH_MODEL_BY_ID } from "@/lib/models/audio-catalog";
import { dispatchFishAudio, streamWithRelease } from "@/lib/providers/audio-routing";
import { buildFishSpeechBody, fishSpeech, SPEECH_CONTENT_TYPES, SPEECH_RESPONSE_FORMATS, type SpeechResponseFormat } from "@/lib/providers/fish-audio";

export const runtime = "nodejs";
export const maxDuration = 300;

const allowedFields = new Set(["model", "input", "voice", "response_format", "speed"]);
const MAX_INPUT_CHARS = 4096;

interface SpeechRequest {
  model: string;
  input: string;
  voice?: string;
  response_format: SpeechResponseFormat;
  speed?: number;
}

type Invalid = { message: string; code: string; param: string };

function validateBody(value: unknown): { body?: SpeechRequest; error?: Invalid } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: { message: "Request body must be a JSON object.", code: "invalid_request", param: "body" } };
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!allowedFields.has(key)) return { error: { message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  if (typeof body.model !== "string" || !body.model) return { error: { message: "model is required.", code: "missing_required_parameter", param: "model" } };
  if (typeof body.input !== "string" || !body.input.trim()) return { error: { message: "input must be a non-empty string.", code: "invalid_input", param: "input" } };
  if (body.input.length > MAX_INPUT_CHARS) return { error: { message: `input must be at most ${MAX_INPUT_CHARS} characters.`, code: "input_too_large", param: "input" } };
  if (body.voice !== undefined && (typeof body.voice !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.voice))) {
    return { error: { message: "voice must be a Fish Audio voice model ID.", code: "invalid_voice", param: "voice" } };
  }
  const format = body.response_format ?? "mp3";
  if (typeof format !== "string" || !(SPEECH_RESPONSE_FORMATS as readonly string[]).includes(format)) {
    return { error: { message: `response_format must be one of ${SPEECH_RESPONSE_FORMATS.join(", ")}.`, code: "unsupported_parameter", param: "response_format" } };
  }
  if (body.speed !== undefined && (typeof body.speed !== "number" || !Number.isFinite(body.speed) || body.speed < 0.5 || body.speed > 2)) {
    return { error: { message: "speed must be a number from 0.5 to 2.", code: "invalid_speed", param: "speed" } };
  }
  return { body: { model: body.model, input: body.input, voice: body.voice as string | undefined, response_format: format as SpeechResponseFormat, speed: body.speed as number | undefined } };
}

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
  const validated = validateBody(parsed);
  if (!validated.body) return jsonError(400, validated.error!.message, validated.error!.code, requestId, validated.error!.param);
  const body = validated.body;

  const auth = await authenticateClient(request, "audio", body.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const model = SPEECH_MODEL_BY_ID.get(body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Speech model not found.", "model_not_found", requestId, "model");

  const providerBody = buildFishSpeechBody({ text: body.input, voice: body.voice, format: body.response_format, speed: body.speed });
  const dispatched = await dispatchFishAudio({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "audio.speech",
    model,
    call: (credential, signal) => fishSpeech(credential, model.upstream, providerBody, signal),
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
