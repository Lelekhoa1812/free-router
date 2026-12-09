import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { requestJinaExtract } from "@/lib/providers/jina-extract";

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

  if (typeof parsed !== "object" || parsed === null || !("url" in parsed)) {
    return jsonError(400, "Field 'url' is required.", "invalid_request_body", requestId);
  }

  const { url } = parsed as { url: unknown };
  if (typeof url !== "string" || !url.trim()) {
    return jsonError(400, "'url' must be a non-empty string.", "invalid_request_body", requestId);
  }

  const auth = await authenticateClient(request, "extract");
  if ("error" in auth) {
    return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  }

  try {
    const result = await requestJinaExtract({ url });

    return Response.json(result, {
      headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": "jina/reader" },
    });
  } catch (error: any) {
    return jsonError(500, error?.message || "Extract failed.", "extract_error", requestId);
  }
}
