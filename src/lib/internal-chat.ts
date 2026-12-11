import { POST as chatCompletions } from "@/app/v1/chat/completions/route";
import { ObjectId } from "mongodb";
import { bindInternalClient, type ClientKey } from "@/lib/auth/client";

/**
 * Calls the gateway's chat route in process, as the given client key, so the call gets the same alias failover,
 * admission, quota and request records as a client call. The binding is in memory; no header can forge it.
 */
export async function callChatInProcess(input: { origin: string; key: ClientKey; body: Record<string, unknown>; signal?: AbortSignal }): Promise<Response> {
  const request = new Request(`${input.origin}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input.body),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  bindInternalClient(request, input.key);
  return chatCompletions(request);
}

/** The client identity for Playground calls made from the signed-in dashboard; quota and records count against it. */
export const PLAYGROUND_KEY: ClientKey = { _id: new ObjectId("00000000000000000000b1a7"), name: "Playground", scopes: ["chat", "decisions"], status: "active", allowJevRouting: false } as ClientKey;

/** The chat call a Decisions request makes: strict JSON Schema output, no streaming. */
export function chatDecisionCaller(origin: string, key: ClientKey, signal?: AbortSignal) {
  return async ({ model, system, user, schema, maxTokens }: { model: string; system: string; user: string; schema: unknown; maxTokens: number }) => {
    const response = await callChatInProcess({ origin, key, signal, body: { model, stream: false, stream_options: { include_usage: true }, max_completion_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: user }], response_format: { type: "json_schema", json_schema: { name: "decision", strict: true, schema } } } });
    return { status: response.status, body: await response.json().catch(() => null), headers: response.headers };
  };
}
