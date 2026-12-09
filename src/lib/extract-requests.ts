export const EXTRACT_MODEL_ID = "jina/reader";
export const EXTRACT_MAX_URL_CHARS = 2_048;

export type ExtractInvalid = { status: number; message: string; code: string; param: string | null };

const EXTRACT_FIELDS = new Set(["model", "url"]);

function privateIpv4(octets: number[]) {
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0 && c === 0);
}

function parseIpv4(host: string) {
  const octets = host.split(".").map(Number);
  return octets.length === 4 && octets.every((part, index) => Number.isInteger(part) && part >= 0 && part <= 255 && host.split(".")[index] !== "") ? octets : null;
}

/** The IPv4 address carried inside an IPv4-mapped, IPv4-compatible or NAT64 IPv6 address, if any. */
function embeddedIpv4(host: string) {
  const match = /^(?:::ffff:|::|64:ff9b::)(?:([0-9a-f]{1,4}):([0-9a-f]{1,4})|(\d+\.\d+\.\d+\.\d+))$/.exec(host);
  if (!match) return null;
  if (match[3]) return parseIpv4(match[3]);
  const high = parseInt(match[1], 16);
  const low = parseInt(match[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255];
}

/**
 * Best-effort refusal of addresses a public reader has no business fetching. Reader, not the gateway,
 * makes the fetch, and a public name can still resolve or redirect to a private address, so this is
 * defence in depth rather than a network boundary.
 */
export function isPrivateHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;
  if (host.includes(":")) {
    const mapped = embeddedIpv4(host);
    if (mapped) return privateIpv4(mapped);
    return host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || /^ff/.test(host);
  }
  const octets = parseIpv4(host);
  if (octets) return privateIpv4(octets);
  return !host.includes(".");
}

/** Reader fetches ordinary web pages; other ports are refused so the route cannot be used to probe services. */
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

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
  if (!ALLOWED_PORTS.has(parsed.port)) return invalid("url must use a standard web port (80, 443, 8080 or 8443).", "invalid_url");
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
