import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { requestKlingVideo } from "@/lib/providers/kling-video";

export const runtime = "nodejs";
export const maxDuration = 300;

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

  if (typeof parsed !== "object" || parsed === null || !("prompt" in parsed)) {
    return jsonError(400, "Field 'prompt' is required.", "invalid_request_body", requestId);
  }

  const { prompt, duration, aspect_ratio, mode } = parsed as {
    prompt: unknown;
    duration?: unknown;
    aspect_ratio?: unknown;
    mode?: unknown;
  };
  if (typeof prompt !== "string" || !prompt.trim()) {
    return jsonError(400, "'prompt' must be a non-empty string.", "invalid_request_body", requestId);
  }

  const auth = await authenticateClient(request, "video");
  if ("error" in auth) {
    return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  }

  try {
    const result = await requestKlingVideo({
      prompt,
      duration: typeof duration === "number" ? duration : undefined,
      aspect_ratio: aspect_ratio === "9:16" || aspect_ratio === "1:1" ? aspect_ratio : "16:9",
      mode: mode === "pro" ? "pro" : "std",
    });

    return Response.json(result, {
      headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": "kling/video-v1" },
    });
  } catch (error: any) {
    return jsonError(500, error?.message || "Video generation failed.", "video_generation_error", requestId);
  }
}
