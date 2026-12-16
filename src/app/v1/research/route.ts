import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { env } from "@/lib/env";
import { acquireLock, releaseLock } from "@/lib/coordination";
import { jsonError, readJson } from "@/lib/http";
import { runResearch, type ResearchEvent } from "@/lib/research/agent";
import { buildResearchSettings, capReads, readyResearchSearchModels, toApiResponse, validateApiResearchBody } from "@/lib/research/api";
import { decisionDep, gatewayResearchDeps } from "@/lib/research/gateway-deps";
import { deterministicOrchestrator, jevOrchestrator, type ResearchOrchestrator } from "@/lib/research/orchestrator";
import { RESEARCH_TOTAL_MS } from "@/lib/research/settings";

export const runtime = "nodejs";
/** A research run is bounded by RESEARCH_TOTAL_MS (285 s); the platform limit is 300 s. */
export const maxDuration = 300;

/** One research run per client key at a time, so one caller cannot starve the shared free-tier limits. */
const lockName = (keyId: string) => `fr:v1:research:key:${keyId}`;

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const startedAt = Date.now();
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    if (message === "body_too_large") return jsonError(413, "Request body exceeds 4 MiB.", "request_too_large", requestId);
    if (message === "unsupported_content_type" || message === "unsupported_encoding") return jsonError(415, "Send an uncompressed application/json request.", "unsupported_media_type", requestId);
    return jsonError(400, "Request body is not valid JSON.", "invalid_json", requestId);
  }

  const validated = validateApiResearchBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const researchRequest = validated.request!;

  // A research run calls chat models and search providers, so the key needs both scopes.
  const auth = await authenticateClient(request, "search");
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);
  if (!auth.key.scopes.includes("chat")) return jsonError(403, "Research needs a key with the chat scope as well as search.", "insufficient_scope", requestId);

  const searchModels = readyResearchSearchModels();
  if (!searchModels.length) return jsonError(503, "No search provider is available for research right now.", "model_unavailable", requestId);

  const keyId = auth.key._id.toString();
  let locked = false;
  try { locked = await acquireLock(lockName(keyId), requestId, RESEARCH_TOTAL_MS + 20_000); }
  catch { return jsonError(503, "The coordination store is unavailable, so a research run cannot start.", "dependency_unavailable", requestId); }
  if (!locked) return jsonError(429, "Another research run for this key is in progress.", "rate_limit_exceeded", requestId);

  const deadlineAt = startedAt + RESEARCH_TOTAL_MS;
  const origin = new URL(request.url).origin;
  // Jev orchestrates only when it is configured and this key may use it; otherwise the deterministic check decides.
  const orchestrator: ResearchOrchestrator = env.jevKey && auth.key.allowJevRouting && auth.key.scopes.includes("decisions")
    ? jevOrchestrator(decisionDep(origin, auth.key))
    : deterministicOrchestrator;
  const settings = buildResearchSettings(researchRequest, { deadlineAt, today: new Date().toISOString().slice(0, 10), searchModels });
  const deps = capReads(gatewayResearchDeps({ origin, requestId, deadlineAt, key: auth.key, orchestrator }), researchRequest.maxSources);
  const aborter = new AbortController();
  if (request.signal.aborted) aborter.abort();
  else request.signal.addEventListener("abort", () => aborter.abort(), { once: true });
  const decisions: Extract<ResearchEvent, { type: "decision" }>[] = [];
  const record = (event: ResearchEvent) => { if (event.type === "decision") decisions.push(event); };

  if (!researchRequest.stream) {
    try {
      const final = await runResearch(settings, deps, record, aborter.signal);
      if (!final.report) return jsonError(503, final.stopReason || "The research run could not produce a report.", "research_failed", requestId);
      return Response.json(toApiResponse(requestId, researchRequest, final, decisions), { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    } catch {
      return jsonError(500, "The research run failed.", "research_failed", requestId);
    } finally {
      await releaseLock(lockName(keyId), requestId).catch(() => undefined);
    }
  }

  // Streaming: the same event names as the Playground run, then one `result` event carrying the API response.
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      const send = (name: string, data: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)); }
        catch { closed = true; aborter.abort(); }
      };
      send("status", { message: "Research accepted", id: requestId });
      const heartbeat = setInterval(() => send("heartbeat", { elapsedMs: Date.now() - startedAt }), 10_000);
      void (async () => {
        try {
          const final = await runResearch(settings, deps, (event) => { record(event); send(event.type, { ...event, elapsedMs: Date.now() - startedAt }); }, aborter.signal);
          if (final.report) send("result", toApiResponse(requestId, researchRequest, final, decisions));
          else send("failure", { id: requestId, code: "research_failed", message: final.stopReason });
        } catch (error) {
          send("failure", { id: requestId, code: "research_failed", message: error instanceof Error ? error.message : "The research run failed." });
        } finally {
          clearInterval(heartbeat);
          await releaseLock(lockName(keyId), requestId).catch(() => undefined);
          if (!closed) { closed = true; try { controller.close(); } catch { /* The client disconnected. */ } }
        }
      })();
    },
    cancel() { aborter.abort(); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", "x-request-id": requestId } });
}
