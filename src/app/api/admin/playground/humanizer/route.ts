import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { buildHumanizerChatBody, HumanizerRequestError } from "@/lib/humanizer/request";
import { humanizerModels, HUMANIZER_ALIAS, HUMANIZER_EXCLUDED } from "@/lib/humanizer/models";
import { HUMANIZER_PROMPT_VERSION } from "@/lib/humanizer/prompt";
import { MODEL_CATALOG, ALIASES, MODEL_BY_ID } from "@/lib/models/catalog";
import { callChatInProcess, PLAYGROUND_KEY } from "@/lib/internal-chat";

export const runtime = "nodejs";
export const maxDuration = 300;

/** The alias, then the eligible models in the order fr-humanizer tries them, and the ready models left out with the reason. */
export async function GET() {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  const eligible = [{ id: HUMANIZER_ALIAS, name: "fr-humanizer", provider: "freerouter", context: null }, ...humanizerModels().map((model) => ({ id: model.id, name: model.label, provider: model.provider, context: model.context }))];
  const excluded = MODEL_CATALOG.filter((model) => model.status === "ready" && HUMANIZER_EXCLUDED[model.id]).map((model) => ({ id: model.id, reason: HUMANIZER_EXCLUDED[model.id] }));
  return Response.json({ alias: HUMANIZER_ALIAS, promptVersion: HUMANIZER_PROMPT_VERSION, data: eligible, excluded }, { headers: { "cache-control": "no-store" } });
}

/** Runs a /v1/humanizer request as the Playground client; the chat route's stream or JSON is returned unchanged. */
export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  let input: unknown;
  try { input = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    return jsonError(message === "body_too_large" ? 413 : message === "unsupported_content_type" || message === "unsupported_encoding" ? 415 : 400, message, "invalid_request");
  }
  let built: ReturnType<typeof buildHumanizerChatBody>;
  try { built = buildHumanizerChatBody(input); }
  catch (error) {
    if (error instanceof HumanizerRequestError) return jsonError(error.status, error.message, error.code, undefined, error.param);
    throw error;
  }
  // Determine the model's maxOutput cap from the catalog
  const modelId = String(built.body.model);
  const candidateIds = ALIASES[modelId] || [modelId];
  let modelMaxOutput = 8192; // default safety cap
  for (const id of candidateIds) {
    const profile = MODEL_BY_ID.get(id);
    if (profile && profile.status === "ready" && profile.text === "passed" && profile.maxOutput !== null && profile.maxOutput > modelMaxOutput) {
      modelMaxOutput = profile.maxOutput;
    }
  }
  const outputLimit = (built.body.max_completion_tokens ?? built.body.max_tokens) as number | undefined;
  if (outputLimit !== undefined && (!Number.isInteger(outputLimit) || outputLimit < 1 || outputLimit > modelMaxOutput)) return jsonError(400, `Output budget must be an integer between 1 and ${modelMaxOutput.toLocaleString()} tokens.`, "invalid_output_budget");
  const response = await callChatInProcess({ origin: new URL(request.url).origin, key: PLAYGROUND_KEY, body: built.body, signal: request.signal });
  const headers = new Headers(response.headers);
  headers.set("x-freerouter-humanizer", `${built.mode}; prompt=${HUMANIZER_PROMPT_VERSION}`);
  return new Response(response.body, { status: response.status, headers });
}
