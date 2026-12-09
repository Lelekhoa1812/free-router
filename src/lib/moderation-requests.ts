export const MODERATION_MODEL_ID = "sightengine/text-rules";
export const MODERATION_MAX_INPUTS = 16;
/** Sightengine rejects text longer than 10,000 characters. */
export const MODERATION_MAX_CHARS = 10_000;
const DEFAULT_LANG = "en";
const LANG_PATTERN = /^[a-z]{2}(,[a-z]{2}){0,4}$/;
/** The ISO 639-1 codes Sightengine's rule-based text model supports (https://sightengine.com/docs/text-moderation-rule-based). */
export const MODERATION_LANGUAGES = ["en", "zh", "da", "nl", "fi", "fr", "de", "it", "ko", "no", "pl", "pt", "ro", "ru", "es", "sv", "tl", "tr"] as const;
const SUPPORTED_LANGS = new Set<string>(MODERATION_LANGUAGES);

export type ModerationInvalid = { status: number; message: string; code: string; param: string | null };

const MODERATION_FIELDS = new Set(["model", "input", "lang"]);

export function validateModerationBody(value: unknown): { inputs?: string[]; model?: string; lang?: string; error?: ModerationInvalid } {
  const invalid = (message: string, code: string, param: string | null): { error: ModerationInvalid } => ({ error: { status: 400, message, code, param } });
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Request body must be a JSON object.", "invalid_request", "body");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!MODERATION_FIELDS.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
  if (body.model !== undefined && typeof body.model !== "string") return invalid("model must be a string.", "invalid_request", "model");
  if (body.lang !== undefined && (typeof body.lang !== "string" || !LANG_PATTERN.test(body.lang))) {
    return invalid("lang must be one to five ISO 639-1 codes separated by commas, such as en or en,fr.", "invalid_language", "lang");
  }
  if (typeof body.lang === "string") {
    const unsupported = body.lang.split(",").filter((code) => !SUPPORTED_LANGS.has(code));
    if (unsupported.length) return invalid(`Unsupported language: ${unsupported.join(", ")}. Supported: ${MODERATION_LANGUAGES.join(", ")}.`, "invalid_language", "lang");
  }
  const raw = typeof body.input === "string" ? [body.input] : body.input;
  if (!Array.isArray(raw) || raw.length < 1) return invalid("input must be a non-empty string or a non-empty array of strings.", "invalid_input", "input");
  if (raw.length > MODERATION_MAX_INPUTS) return invalid(`input supports at most ${MODERATION_MAX_INPUTS} texts per request.`, "batch_too_large", "input");
  if (!raw.every((item) => typeof item === "string" && item.trim().length > 0)) return invalid("Every input must be a non-empty string.", "invalid_input", "input");
  const texts = raw as string[];
  if (texts.some((text) => text.length > MODERATION_MAX_CHARS)) return invalid(`Each input must be at most ${MODERATION_MAX_CHARS} characters.`, "input_too_large", "input");
  return { inputs: texts, model: typeof body.model === "string" ? body.model : MODERATION_MODEL_ID, lang: typeof body.lang === "string" ? body.lang : DEFAULT_LANG };
}
