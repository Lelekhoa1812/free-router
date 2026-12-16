import { ObjectId } from "mongodb";
import { POST as chatCompletions } from "@/app/v1/chat/completions/route";
import { bindInternalClient, type ClientKey } from "@/lib/auth/client";
import { SEARCH_MODEL_BY_ID } from "@/lib/models/search-catalog";
import { dispatchSearch } from "@/lib/providers/search-routing";
import { readSearchResults } from "@/lib/providers/search-reading";
import { POST as decisionsRoute } from "@/app/v1/decisions/route";
import type { ChatCall, ResearchDeps } from "@/lib/research/agent";
import type { DecisionCall, ResearchOrchestrator } from "@/lib/research/orchestrator";

/**
 * The Playground's research agent. Its model calls go through the gateway's own chat route in process,
 * so every call gets the same alias failover, admission, quota and request records as a client call. The
 * calls are recorded under this fixed internal key id, which no client token can authenticate as.
 */
/** Searches and page reads of research runs are admitted and recorded under this client id, apart from manual Playground use. */
export const RESEARCH_CLIENT_ID = "admin-playground-research";
const AGENT_KEY: ClientKey = { _id: new ObjectId("00000000000000000000a9e7"), name: "Playground research agent", scopes: ["chat"], status: "active", allowJevRouting: false };

export function chatDep(origin: string, key: ClientKey = AGENT_KEY): ResearchDeps["chat"] {
  return async (call: ChatCall) => {
    const started = Date.now();
    const internal = new Request(`${origin}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: call.model,
        messages: [{ role: "system", content: call.system }, { role: "user", content: call.user }],
        max_completion_tokens: call.maxTokens,
        stream: false,
        stream_options: { include_usage: true },
      }),
      signal: AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(call.signal ? [call.signal] : [])]),
    });
    bindInternalClient(internal, key);
    const response = await chatCompletions(internal);
    const body = await response.json().catch(() => null) as any;
    if (!response.ok) throw new Error(body?.error?.message ? `${body.error.message} (HTTP ${response.status})` : `Model call failed (HTTP ${response.status})`);
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("The model returned no text.");
    return { content, resolvedModel: response.headers.get("x-freerouter-resolved-model") || call.model, usage: body?.usage, durationMs: Date.now() - started };
  };
}

export function searchDep(requestId: string, clientId: string = RESEARCH_CLIENT_ID): ResearchDeps["search"] {
  let count = 0;
  return async ({ model, query, numResults, signal }) => {
    const profile = SEARCH_MODEL_BY_ID.get(model);
    if (!profile) throw new Error(`${model} is not a search model.`);
    const started = Date.now();
    const result = await dispatchSearch({ requestId: `${requestId}_s${++count}`, clientId, model: profile, request: { model, query: query.slice(0, 400), numResults, contents: "highlights" }, signal });
    if (!result.ok) {
      const body = await result.response.json().catch(() => null) as any;
      throw new Error(body?.error?.message || `Search failed (HTTP ${result.response.status})`);
    }
    return {
      results: result.value.results.map((item) => ({ title: item.title, url: item.url, publishedDate: item.publishedDate, highlights: item.highlights, text: item.text })),
      credits: result.value.credits ?? null,
      costUsd: result.value.costUsd,
      durationMs: Date.now() - started,
    };
  };
}

export function readDep(requestId: string, deadlineAt: number, clientId: string = RESEARCH_CLIENT_ID): ResearchDeps["read"] {
  let round = 0;
  return async ({ hits, maxChars, signal }) => {
    round += 1;
    const outcomes = await readSearchResults({
      requestId: `${requestId}_p${round}`,
      clientId,
      results: hits.map((hit) => ({ title: hit.title, url: hit.url, publishedDate: hit.publishedDate, author: null, favicon: null, ...(hit.text ? { text: hit.text } : {}) })),
      count: hits.length,
      maxChars,
      // A stalled page must not hold up the round: each read gets about 25 s, and the writer keeps its share of the run.
      deadlineAt: Math.min(deadlineAt - 75_000, Date.now() + 28_000),
      signal,
    });
    return outcomes.map((outcome) => "page" in outcome
      ? { index: outcome.index, content: outcome.page.content, title: outcome.page.title, finalUrl: outcome.page.final_url, truncated: outcome.page.truncated, source: outcome.page.source }
      : { index: outcome.index, error: outcome.error.code });
  };
}


/** A decision must return within this time or the run continues on the verifier verdict. */
export const DECISION_TIMEOUT_MS = 30_000;

/** One Decisions request through the gateway's own route in process, under the caller's already-authenticated key. */
export function decisionDep(origin: string, key: ClientKey): DecisionCall {
  return async (body) => {
    const internal = new Request(`${origin}/v1/decisions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    bindInternalClient(internal, key);
    // The decisions route waits up to 90 s on Jev and does not take this request's signal, so the run bounds the wait itself.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), DECISION_TIMEOUT_MS); });
    const response = await Promise.race([decisionsRoute(internal).catch(() => null), timedOut]).finally(() => clearTimeout(timer));
    if (!response || !response.ok) return { ok: false, body: null };
    return { ok: true, body: await response.json().catch(() => null) };
  };
}

/**
 * The research agent's dependencies wired to the gateway's real chat, search and Reader routes. With a client key, every
 * call is admitted and recorded under that key; without one, the Playground's fixed internal key is used.
 */
export function gatewayResearchDeps(input: { origin: string; requestId: string; deadlineAt: number; key?: ClientKey; orchestrator?: ResearchOrchestrator }): ResearchDeps {
  const key = input.key ?? AGENT_KEY;
  const clientId = input.key ? input.key._id.toString() : RESEARCH_CLIENT_ID;
  return {
    chat: chatDep(input.origin, key),
    search: searchDep(input.requestId, clientId),
    read: readDep(input.requestId, input.deadlineAt, clientId),
    now: Date.now,
    ...(input.orchestrator ? { orchestrator: input.orchestrator } : {}),
  };
}
