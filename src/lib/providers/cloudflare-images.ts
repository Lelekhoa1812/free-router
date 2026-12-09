import type { ImageRequest } from "@/lib/image-requests";
import type { ImageModelProfile } from "@/lib/models/image-catalog";
import { AudioProviderError } from "@/lib/providers/errors";

export const CLOUDFLARE_BASE_URL = "https://api.cloudflare.com/client/v4";

const QUOTA_RE = /neuron|allocation|quota|insufficient|billing|payment|usage limit/i;

export interface CloudflareCredential {
  secret: string;
  fields: Record<string, string>;
}

/** Reads the first error in Cloudflare's {success, errors[]} envelope. Non-JSON bodies carry no code. */
export function cloudflareErrorDetail(body: string): { code: number | null; message: string | null } {
  try {
    const parsed = JSON.parse(body) as { errors?: Array<{ code?: unknown; message?: unknown }> };
    const first = Array.isArray(parsed.errors) ? parsed.errors[0] : undefined;
    return {
      code: typeof first?.code === "number" ? first.code : null,
      message: typeof first?.message === "string" ? first.message.slice(0, 200) : null,
    };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * Maps a Workers AI failure to the gateway's classification. Code 9109 means the token's
 * IP filter rejected this network, which is a credential problem rather than a request one.
 */
export function cloudflareHttpError(status: number, body: string, retryAfter?: string): AudioProviderError {
  const { code, message } = cloudflareErrorDetail(body);
  const text = message ?? body.slice(0, 200);
  const detail = text || undefined;
  if (code === 9109) return new AudioProviderError("Cloudflare refuses this token from the gateway's network (IP restriction)", 401, "auth", detail);
  if (status === 402 || ((status === 403 || status === 429) && QUOTA_RE.test(text))) return new AudioProviderError(`Cloudflare HTTP ${status}`, 402, "quota", detail);
  if (status === 401 || status === 403) return new AudioProviderError(`Cloudflare HTTP ${status}`, 401, "auth", detail);
  if (status === 429) return new AudioProviderError("Cloudflare rate limited the request", 429, "rate_limited", detail, retryAfter);
  if (status === 404 || code === 7000) return new AudioProviderError("Cloudflare could not find this model", 400, "not_found", detail);
  if (status === 408) return new AudioProviderError("Cloudflare timed out", 408, "timeout", detail, retryAfter);
  if (status >= 500) return new AudioProviderError(`Cloudflare HTTP ${status}`, 503, "upstream_unavailable", detail, retryAfter);
  return new AudioProviderError(`Cloudflare rejected the image request (HTTP ${status})`, 400, "invalid_request", detail);
}

/**
 * Runs one image on the slot's Workers AI account and returns the base64 JPEG. FLUX.1 takes a
 * JSON body; FLUX.2 takes a multipart form, which is why the two are built differently.
 */
export async function cloudflareImage(credential: CloudflareCredential, model: ImageModelProfile, request: ImageRequest, signal: AbortSignal): Promise<string> {
  const accountId = credential.fields.accountId;
  if (!accountId) throw new AudioProviderError("This Cloudflare slot has no account ID", 422, "invalid_credential");
  const url = `${CLOUDFLARE_BASE_URL}/accounts/${encodeURIComponent(accountId)}/ai/run/${model.upstream}`;
  const authorization = { authorization: `Bearer ${credential.secret}` };
  const init: RequestInit = model.input === "json"
    ? {
        method: "POST",
        headers: { ...authorization, "content-type": "application/json" },
        body: JSON.stringify({ prompt: request.prompt, ...(request.steps !== undefined ? { steps: request.steps } : {}) }),
      }
    : (() => {
        const form = new FormData();
        form.append("prompt", request.prompt);
        if (request.size) {
          form.append("width", String(request.size.width));
          form.append("height", String(request.size.height));
        }
        return { method: "POST", headers: authorization, body: form };
      })();
  const response = await fetch(url, { ...init, cache: "no-store", signal });
  const text = await response.text();
  if (!response.ok) throw cloudflareHttpError(response.status, text, response.headers.get("retry-after") ?? undefined);
  let parsed: { result?: { image?: unknown } };
  try {
    parsed = JSON.parse(text) as { result?: { image?: unknown } };
  } catch {
    throw new AudioProviderError("Cloudflare returned an invalid image response", 503, "upstream_invalid_response");
  }
  const image = parsed.result?.image;
  if (typeof image !== "string" || !image) throw new AudioProviderError("Cloudflare returned no image", 503, "upstream_invalid_response");
  return image;
}
