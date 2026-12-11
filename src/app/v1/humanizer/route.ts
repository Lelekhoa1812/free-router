import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError, readJson } from "@/lib/http";
import { buildHumanizerChatBody, HumanizerRequestError } from "@/lib/humanizer/request";
import { HUMANIZER_PROMPT_VERSION } from "@/lib/humanizer/prompt";
import { callChatInProcess } from "@/lib/internal-chat";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * An OpenAI-compatible chat completion that writes like a person: the humanizer system prompt is prepended and
 * the call runs through the chat route on eligible models only. Uses the client key's chat scope.
 */
export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const auth = await authenticateClient(request, "chat");
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key" : "API key cannot access this request", String(auth.error), requestId);

  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    return jsonError(message === "body_too_large" ? 413 : message === "unsupported_content_type" || message === "unsupported_encoding" ? 415 : 400, message, "invalid_request", requestId);
  }

  let built: ReturnType<typeof buildHumanizerChatBody>;
  try { built = buildHumanizerChatBody(parsed); }
  catch (error) {
    if (error instanceof HumanizerRequestError) return jsonError(error.status, error.message, error.code, requestId, error.param);
    throw error;
  }
  // Same rule as the chat route: a key limited to listed models must list the model or alias it names.
  if (auth.key.models && !auth.key.models.includes("*") && !auth.key.models.includes(built.model)) {
    return jsonError(403, "API key cannot access this request", "model_forbidden", requestId, "model");
  }

  const response = await callChatInProcess({ origin: new URL(request.url).origin, key: auth.key, body: built.body, signal: request.signal });
  const headers = new Headers(response.headers);
  headers.set("x-freerouter-humanizer", `${built.mode}; prompt=${HUMANIZER_PROMPT_VERSION}`);
  return new Response(response.body, { status: response.status, headers });
}
