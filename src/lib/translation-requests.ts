export const TRANSLATION_MODEL_ID = "mymemory/translate";
export const TRANSLATION_MAX_INPUTS = 8;
/**
 * MyMemory's `get` endpoint accepts at most 500 Unicode code points per query. Its spec says "500 bytes", but live calls on
 * 2026-12-09 accepted 500 ASCII characters, 220 Japanese characters (660 bytes) and 300 emoji (1,200 bytes), and refused 501.
 */
export const TRANSLATION_MAX_CHARS = 500;
/** ISO 639-1 language, optionally with an ISO 3166 region (RFC 3066 style), as MyMemory's langpair takes them. */
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

export type TranslationInvalid = { status: number; message: string; code: string; param: string | null };

const TRANSLATION_FIELDS = new Set(["model", "input", "source", "target"]);

/** Counts Unicode code points, as MyMemory does: an emoji is one character, not two UTF-16 units. */
export function codePoints(text: string) {
  return [...text].length;
}

/** Accepts `en`, `EN`, `en-gb` and `en-GB`, and returns the canonical `en` or `en-GB` form. */
export function normalizeLanguage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parts = value.trim().split("-");
  if (parts.length > 2) return null;
  const [lang, region] = parts;
  const canonical = region === undefined ? lang.toLowerCase() : `${lang.toLowerCase()}-${region.toUpperCase()}`;
  return LANGUAGE.test(canonical) ? canonical : null;
}

export function validateTranslationBody(value: unknown): { inputs?: string[]; model?: string; source?: string; target?: string; error?: TranslationInvalid } {
  const invalid = (message: string, code: string, param: string | null): { error: TranslationInvalid } => ({ error: { status: 400, message, code, param } });
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Request body must be a JSON object.", "invalid_request", "body");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!TRANSLATION_FIELDS.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
  if (body.model !== undefined && typeof body.model !== "string") return invalid("model must be a string.", "invalid_request", "model");

  const source = normalizeLanguage(body.source);
  if (!source) return invalid("source must be a language code such as en or en-GB.", "invalid_language", "source");
  const target = normalizeLanguage(body.target);
  if (!target) return invalid("target must be a language code such as fr or pt-BR.", "invalid_language", "target");
  if (source === target) return invalid("source and target must differ.", "invalid_language", "target");

  const raw = typeof body.input === "string" ? [body.input] : body.input;
  if (!Array.isArray(raw) || raw.length < 1) return invalid("input must be a non-empty string or a non-empty array of strings.", "invalid_input", "input");
  if (raw.length > TRANSLATION_MAX_INPUTS) return invalid(`input supports at most ${TRANSLATION_MAX_INPUTS} texts per request.`, "batch_too_large", "input");
  if (!raw.every((item) => typeof item === "string" && item.trim().length > 0)) return invalid("Every input must be a non-empty string.", "invalid_input", "input");
  const texts = raw as string[];
  if (texts.some((text) => codePoints(text) > TRANSLATION_MAX_CHARS)) return invalid(`Each input must be at most ${TRANSLATION_MAX_CHARS} characters.`, "input_too_large", "input");
  return { inputs: texts, model: typeof body.model === "string" ? body.model : TRANSLATION_MODEL_ID, source, target };
}
