import { SPEECH_RESPONSE_FORMATS, type SpeechResponseFormat } from "@/lib/providers/fish-audio";

/** Vercel functions reject request bodies above 4.5 MB before this code runs; the limit keeps room for multipart framing. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_SPEECH_INPUT_CHARS = 4096;

const SPEECH_FIELDS = new Set(["model", "input", "voice", "response_format", "speed"]);
const TRANSCRIPTION_FIELDS = new Set(["file", "model", "language", "response_format"]);
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})?$/;

export interface AudioValidationError {
  message: string;
  code: string;
  param: string;
}

export interface SpeechRequest {
  model: string;
  input: string;
  voice?: string;
  response_format: SpeechResponseFormat;
  speed?: number;
}

export function validateSpeechBody(value: unknown): { body?: SpeechRequest; error?: AudioValidationError } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: { message: "Request body must be a JSON object.", code: "invalid_request", param: "body" } };
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!SPEECH_FIELDS.has(key)) return { error: { message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  if (typeof body.model !== "string" || !body.model) return { error: { message: "model is required.", code: "missing_required_parameter", param: "model" } };
  if (typeof body.input !== "string" || !body.input.trim()) return { error: { message: "input must be a non-empty string.", code: "invalid_input", param: "input" } };
  if (body.input.length > MAX_SPEECH_INPUT_CHARS) return { error: { message: `input must be at most ${MAX_SPEECH_INPUT_CHARS} characters.`, code: "input_too_large", param: "input" } };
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

export async function readBoundedBody(request: Request, max = MAX_UPLOAD_BYTES): Promise<Blob> {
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

export interface TranscriptionRequest {
  file: File;
  model: string;
  language?: string;
  responseFormat: "json" | "text";
}

export function parseTranscriptionForm(form: FormData): { body?: TranscriptionRequest; error?: AudioValidationError } {
  for (const key of new Set(form.keys())) if (!TRANSCRIPTION_FIELDS.has(key)) return { error: { message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File) || files[0].size === 0) return { error: { message: "file must be one non-empty audio file.", code: "invalid_request", param: "file" } };
  const model = form.get("model");
  if (typeof model !== "string" || !model) return { error: { message: "model is required.", code: "missing_required_parameter", param: "model" } };
  const language = form.get("language");
  if (language !== null && typeof language !== "string") return { error: { message: "language must be a text field.", code: "invalid_language", param: "language" } };
  if (language && !LANGUAGE_PATTERN.test(language)) return { error: { message: "language must be an ISO 639 code such as en or zh.", code: "invalid_language", param: "language" } };
  const responseFormat = form.get("response_format") ?? "json";
  if (responseFormat !== "json" && responseFormat !== "text") return { error: { message: "response_format must be json or text.", code: "unsupported_parameter", param: "response_format" } };
  return { body: { file: files[0], model, language: language || undefined, responseFormat } };
}
