export const EXTRACT_MODEL_ID = "jina/reader";
export const EXTRACT_MAX_URL_CHARS = 2_048;

export type ExtractInvalid = { status: number; message: string; code: string; param: string | null };

const EXTRACT_FIELDS = new Set(["model", "url"]);

/** Rejects addresses a public reader has no business fetching, so a caller cannot probe the gateway's own network. */
function isPrivateHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host.includes(":")) return host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  const octets = host.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export function validateExtractUrl(value: unknown): { url?: string; error?: ExtractInvalid } {
  const invalid = (message: string, code: string): { error: ExtractInvalid } => ({ error: { status: 400, message, code, param: "url" } });
  if (typeof value !== "string" || !value.trim()) return invalid("url must be a non-empty string.", "invalid_url");
  const trimmed = value.trim();
  if (trimmed.length > EXTRACT_MAX_URL_CHARS) return invalid(`url must be at most ${EXTRACT_MAX_URL_CHARS} characters.`, "invalid_url");
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return invalid("url must be an absolute http or https URL.", "invalid_url"); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return invalid("url must use http or https.", "invalid_url");
  if (parsed.username || parsed.password) return invalid("url must not contain credentials.", "invalid_url");
  if (isPrivateHostname(parsed.hostname)) return invalid("url must point to a public host.", "invalid_url");
  return { url: parsed.toString() };
}

export function validateExtractBody(value: unknown): { url?: string; model?: string; error?: ExtractInvalid } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: { status: 400, message: "Request body must be a JSON object.", code: "invalid_request", param: "body" } };
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!EXTRACT_FIELDS.has(key)) return { error: { status: 400, message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  if (body.model !== undefined && typeof body.model !== "string") return { error: { status: 400, message: "model must be a string.", code: "invalid_request", param: "model" } };
  const checked = validateExtractUrl(body.url);
  if (checked.error) return { error: checked.error };
  return { url: checked.url, model: typeof body.model === "string" ? body.model : EXTRACT_MODEL_ID };
}
