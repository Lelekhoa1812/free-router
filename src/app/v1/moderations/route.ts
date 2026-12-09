import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { requestSightengineModeration } from "@/lib/providers/sightengine-moderation";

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

  if (typeof parsed !== "object" || parsed === null || !("input" in parsed)) {
    return jsonError(400, "Field 'input' is required.", "invalid_request_body", requestId);
  }

  const { input } = parsed as { input: unknown };
  const inputs: string[] = typeof input === "string" ? (input.trim() ? [input] : []) : Array.isArray(input) ? input.filter((i): i is string => typeof i === "string" && Boolean(i.trim())) : [];

  if (inputs.length === 0) {
    return jsonError(400, "'input' must be a non-empty string or array of strings.", "invalid_request_body", requestId);
  }

  const auth = await authenticateClient(request, "moderation");
  if ("error" in auth) {
    return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  }

  try {
    const results = await Promise.all(inputs.map((text) => requestSightengineModeration({ input: text })));

    return Response.json({
      id: `mod-${randomUUID()}`,
      model: "sightengine/standard",
      results: results.map((r) => ({
        flagged: r.flagged,
        categories: r.categories,
        category_scores: r.category_scores,
      })),
    }, {
      headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": "sightengine/standard" },
    });
  } catch (error: any) {
    return jsonError(500, error?.message || "Moderation failed.", "moderation_error", requestId);
  }
}
