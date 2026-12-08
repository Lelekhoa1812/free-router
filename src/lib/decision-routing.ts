import { jsonError } from "@/lib/http";
import { decisionToSystemOne, systemOneToDecision, type DecisionBackend } from "@/lib/jev";
import { OPENROUTER_DECISION_MODELS } from "@/lib/models/decision-catalog";
import { AudioProviderError } from "@/lib/providers/errors";
import { dispatchProviderRequest } from "@/lib/providers/provider-routing";

/** OpenRouter's Decisions API takes the same wire shape as Jev System One, with the slug unchanged. */
export const OPENROUTER_DECISION_BACKEND: DecisionBackend = {
  name: "OpenRouter",
  models: new Set(OPENROUTER_DECISION_MODELS.filter((model) => model.status === "ready").map((model) => model.id)),
  defaultModel: "perplexity/pplx-decider-v1.3:free",
  wireModel: (requested) => requested,
  publicModel: (requested) => requested,
  responseModel: (_result, requested) => requested,
};

export function isOpenRouterDecisionModel(model: unknown): boolean {
  return typeof model === "string" && OPENROUTER_DECISION_BACKEND.models.has(model);
}

/** Maps an OpenRouter failure to the gateway's classification, which drives failover and cooldowns. */
export function openRouterDecisionError(status: number, body: string, retryAfter?: string): AudioProviderError {
  let detail: string | undefined;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string") detail = parsed.error.message.slice(0, 200);
  } catch { /* plain-text bodies carry no detail */ }
  if (status === 402) return new AudioProviderError("OpenRouter reports the account has no credits", 402, "quota", detail);
  if (status === 401 || status === 403) return new AudioProviderError(`OpenRouter HTTP ${status}`, 401, "auth", detail);
  if (status === 429) return new AudioProviderError("OpenRouter rate limited the decision request", 429, "rate_limited", detail, retryAfter);
  if (status === 404) return new AudioProviderError("OpenRouter has no endpoint for this decision model", 400, "not_found", detail);
  if (status === 408 || status >= 500) return new AudioProviderError(`OpenRouter HTTP ${status}`, 503, "upstream_unavailable", detail, retryAfter);
  return new AudioProviderError(`OpenRouter rejected the decision request (HTTP ${status})`, 400, "invalid_request", detail);
}

export async function callOpenRouterDecision(credential: { secret: string }, wire: unknown, signal: AbortSignal): Promise<any> {
  const response = await fetch("https://openrouter.ai/api/alpha/decisions", {
    method: "POST",
    headers: { authorization: `Bearer ${credential.secret}`, "content-type": "application/json" },
    body: JSON.stringify(wire),
    cache: "no-store",
    signal,
  });
  const text = await response.text();
  if (!response.ok) throw openRouterDecisionError(response.status, text, response.headers.get("retry-after") ?? undefined);
  try {
    return JSON.parse(text);
  } catch {
    throw new AudioProviderError("OpenRouter returned an invalid decision response", 503, "upstream_invalid_response");
  }
}

/** Runs one Decisions request on healthy OpenRouter credentials, with the same rotation and failover as the other providers. */
export async function runOpenRouterDecision(input: { requestId: string; clientId: string; body: unknown }): Promise<Response> {
  let converted: ReturnType<typeof decisionToSystemOne>;
  try {
    converted = decisionToSystemOne(input.body, OPENROUTER_DECISION_BACKEND);
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : "Invalid Decisions request", "invalid_request", input.requestId);
  }
  const model = converted.model;
  const dispatched = await dispatchProviderRequest({
    requestId: input.requestId,
    clientId: input.clientId,
    protocol: "decisions.openrouter",
    model: { id: model, provider: "openrouter", upstream: converted.wire.model },
    call: (credential, signal) => callOpenRouterDecision(credential, converted.wire, signal),
  });
  if (!dispatched.ok) return dispatched.response;
  await dispatched.release();
  try {
    return Response.json(systemOneToDecision(dispatched.value, converted.maps, model, OPENROUTER_DECISION_BACKEND), {
      headers: {
        "cache-control": "no-store",
        "x-request-id": input.requestId,
        "x-freerouter-resolved-model": model,
        "x-freerouter-account-slot": String(dispatched.credential.slot),
      },
    });
  } catch {
    return jsonError(502, "OpenRouter returned an invalid decision response", "upstream_invalid_response", input.requestId);
  }
}
