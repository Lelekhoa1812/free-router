import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { requestSerperSearch } from "@/lib/providers/serper-search";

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

  if (typeof parsed !== "object" || parsed === null || !("q" in parsed)) {
    return jsonError(400, "Field 'q' is required.", "invalid_request_body", requestId);
  }

  const { q, num, gl, hl } = parsed as { q: unknown; num?: unknown; gl?: unknown; hl?: unknown };
  if (typeof q !== "string" || !q.trim()) {
    return jsonError(400, "'q' must be a non-empty string.", "invalid_request_body", requestId);
  }

  const auth = await authenticateClient(request, "search");
  if ("error" in auth) {
    return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  }

  try {
    const result = await requestSerperSearch({
      q,
      num: typeof num === "number" ? num : undefined,
      gl: typeof gl === "string" ? gl : undefined,
      hl: typeof hl === "string" ? hl : undefined,
    });

    return Response.json(result, {
      headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": "serper/search" },
    });
  } catch (error: any) {
    return jsonError(500, error?.message || "Search failed.", "search_error", requestId);
  }
}
