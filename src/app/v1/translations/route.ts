import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { requestLibreTranslation } from "@/lib/providers/libre-translate";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  let parsed: unknown;
  try {
    parsed = await readJson(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    if (message === "body_too_large") return jsonError(413, "Request body exceeds 4 MiB.", "request_too_large", requestId);
    return jsonError(400, "Request body is not valid JSON.", "invalid_json", requestId);
  }

  if (typeof parsed !== "object" || parsed === null || !("q" in parsed) || !("target" in parsed)) {
    return jsonError(400, "Fields 'q' and 'target' are required.", "invalid_request_body", requestId);
  }

  const { q, target, source, format } = parsed as { q: unknown; target: unknown; source?: unknown; format?: unknown };
  if (typeof q !== "string" || !q.trim() || typeof target !== "string" || !target.trim()) {
    return jsonError(400, "'q' and 'target' must be non-empty strings.", "invalid_request_body", requestId);
  }

  const auth = await authenticateClient(request, "translation");
  if ("error" in auth) {
    return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  }

  try {
    const result = await requestLibreTranslation({
      q,
      target,
      source: typeof source === "string" ? source : undefined,
      format: format === "html" ? "html" : "text",
    });

    return Response.json(result, {
      headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": "libre/translate" },
    });
  } catch (error: any) {
    return jsonError(500, error?.message || "Translation failed.", "translation_error", requestId);
  }
}
