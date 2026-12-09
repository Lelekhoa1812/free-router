import type { ImageModelProfile } from "@/lib/models/image-catalog";

export const IMAGE_PROMPT_MAX_CHARS = 2048;
export const IMAGE_SIZE_RANGE = { minimum: 256, maximum: 1920, step: 16 } as const;
/** Sizes offered in the Playground. Each side is a multiple of 16 inside IMAGE_SIZE_RANGE. */
export const IMAGE_SIZE_PRESETS = ["512x512", "768x768", "1024x1024", "1024x576", "576x1024"] as const;
const IMAGE_STEPS_RANGE = { minimum: 1, maximum: 8 } as const;
const IMAGE_FIELDS = new Set(["model", "prompt", "n", "size", "response_format", "steps"]);

export interface ImageRequest {
  model: string;
  prompt: string;
  size?: { width: number; height: number };
  steps?: number;
}

export interface ImageValidationError {
  message: string;
  code: string;
  param: string;
}

function invalid(message: string, code: string, param: string): { error: ImageValidationError } {
  return { error: { message, code, param } };
}

function sideAllowed(value: number) {
  return value >= IMAGE_SIZE_RANGE.minimum && value <= IMAGE_SIZE_RANGE.maximum && value % IMAGE_SIZE_RANGE.step === 0;
}

/** Checks the shared OpenAI-style image fields. Model-specific rules run in checkImageForModel. */
export function validateImageBody(value: unknown): { body?: ImageRequest; error?: ImageValidationError } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Request body must be a JSON object.", "invalid_request", "body");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!IMAGE_FIELDS.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
  if (typeof body.model !== "string" || !body.model) return invalid("model is required.", "missing_required_parameter", "model");
  if (typeof body.prompt !== "string" || !body.prompt.trim()) return invalid("prompt must be a non-empty string.", "invalid_prompt", "prompt");
  if (body.prompt.length > IMAGE_PROMPT_MAX_CHARS) return invalid(`prompt must be at most ${IMAGE_PROMPT_MAX_CHARS} characters.`, "invalid_prompt", "prompt");
  if (body.n !== undefined && body.n !== 1) return invalid("n must be 1; each request returns one image.", "unsupported_parameter", "n");
  if (body.response_format !== undefined && body.response_format !== "b64_json") {
    return invalid("response_format must be b64_json; FreeRouter returns images inline and does not host them.", "unsupported_parameter", "response_format");
  }
  let size: ImageRequest["size"];
  if (body.size !== undefined) {
    const match = typeof body.size === "string" ? /^(\d{3,4})x(\d{3,4})$/.exec(body.size) : null;
    if (!match) return invalid("size must look like 1024x1024.", "invalid_size", "size");
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!sideAllowed(width) || !sideAllowed(height)) {
      return invalid(`Each side of size must be from ${IMAGE_SIZE_RANGE.minimum} to ${IMAGE_SIZE_RANGE.maximum} pixels, in steps of ${IMAGE_SIZE_RANGE.step}.`, "invalid_size", "size");
    }
    size = { width, height };
  }
  let steps: number | undefined;
  if (body.steps !== undefined) {
    if (!Number.isInteger(body.steps) || (body.steps as number) < IMAGE_STEPS_RANGE.minimum || (body.steps as number) > IMAGE_STEPS_RANGE.maximum) {
      return invalid(`steps must be an integer from ${IMAGE_STEPS_RANGE.minimum} to ${IMAGE_STEPS_RANGE.maximum}.`, "invalid_steps", "steps");
    }
    steps = body.steps as number;
  }
  return { body: { model: body.model, prompt: body.prompt, size, steps } };
}

/** Rejects a parameter the chosen model cannot take, before any credential is spent. */
export function checkImageForModel(model: ImageModelProfile, request: ImageRequest): ImageValidationError | null {
  if (model.input === "json" && request.size) {
    return { message: `size is not supported by ${model.label}; it renders at 1024x1024.`, code: "unsupported_parameter", param: "size" };
  }
  if (model.input === "multipart" && request.steps !== undefined) {
    return { message: `steps is not supported by ${model.label}.`, code: "unsupported_parameter", param: "steps" };
  }
  return null;
}
