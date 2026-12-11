import { MODEL_BY_ID } from "@/lib/models/catalog";
import { humanizerEligibility, HUMANIZER_ALIAS } from "@/lib/humanizer/models";
import { humanizerSystemPrompt, type HumanizerMode } from "@/lib/humanizer/prompt";

export const HUMANIZER_MAX_VOICE_SAMPLE = 8_000;
/** Fields that would turn a prose request into something else; the humanizer answers in text only. */
const REFUSED_FIELDS = ["tools", "tool_choice", "functions", "function_call", "response_format", "parallel_tool_calls"];

export class HumanizerRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly param: string | null = null) { super(message); }
}

/**
 * Validates a /v1/humanizer body and returns the chat body to send in process: the humanizer system prompt
 * first, then the caller's messages unchanged. The `humanizer` options object is consumed here.
 */
export function buildHumanizerChatBody(input: unknown): { body: Record<string, unknown>; mode: HumanizerMode; model: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HumanizerRequestError("Request body must be a JSON object.", 400, "invalid_request", "body");
  const { humanizer, ...rest } = input as Record<string, unknown>;
  for (const field of REFUSED_FIELDS) if (rest[field] !== undefined) throw new HumanizerRequestError(`${field} is not supported by /v1/humanizer, which returns prose only.`, 400, "unsupported_parameter", field);
  if (rest.n !== undefined && rest.n !== 1) throw new HumanizerRequestError("n must be 1.", 400, "unsupported_parameter", "n");
  if (!Array.isArray(rest.messages) || rest.messages.length === 0) throw new HumanizerRequestError("messages must be a non-empty array.", 400, "invalid_request", "messages");

  const model = rest.model === undefined ? HUMANIZER_ALIAS : rest.model;
  if (typeof model !== "string") throw new HumanizerRequestError("model must be a string.", 400, "invalid_request", "model");
  if (model !== HUMANIZER_ALIAS) {
    const profile = MODEL_BY_ID.get(model);
    if (!profile) throw new HumanizerRequestError(`Unknown model. Use ${HUMANIZER_ALIAS} or a model from GET /v1/models?type=humanizer.`, 404, "model_not_found", "model");
    const eligibility = humanizerEligibility(profile);
    if (!eligibility.eligible) throw new HumanizerRequestError(`${model} is not eligible for the humanizer: ${eligibility.reason}`, 400, "model_not_eligible", "model");
  }

  let mode: HumanizerMode = "respond";
  let voiceSample: string | undefined;
  if (humanizer !== undefined) {
    if (!humanizer || typeof humanizer !== "object" || Array.isArray(humanizer)) throw new HumanizerRequestError("humanizer must be an object.", 400, "invalid_request", "humanizer");
    const options = humanizer as Record<string, unknown>;
    const unknown = Object.keys(options).find((key) => key !== "mode" && key !== "voice_sample");
    if (unknown) throw new HumanizerRequestError(`Unsupported humanizer field: ${unknown}.`, 400, "invalid_request", `humanizer.${unknown}`);
    if (options.mode !== undefined) {
      if (options.mode !== "respond" && options.mode !== "rewrite") throw new HumanizerRequestError("humanizer.mode must be respond or rewrite.", 400, "invalid_request", "humanizer.mode");
      mode = options.mode;
    }
    if (options.voice_sample !== undefined) {
      if (typeof options.voice_sample !== "string" || options.voice_sample.length > HUMANIZER_MAX_VOICE_SAMPLE) throw new HumanizerRequestError(`humanizer.voice_sample must be a string of at most ${HUMANIZER_MAX_VOICE_SAMPLE} characters.`, 400, "invalid_request", "humanizer.voice_sample");
      voiceSample = options.voice_sample;
    }
  }

  return { model, mode, body: { ...rest, model, messages: [{ role: "system", content: humanizerSystemPrompt(mode, voiceSample) }, ...rest.messages] } };
}
