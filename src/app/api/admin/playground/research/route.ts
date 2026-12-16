import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { runResearch, type ResearchEvent } from "@/lib/research/agent";
import { gatewayResearchDeps } from "@/lib/research/gateway-deps";
import { capReads } from "@/lib/research/api";
import { acquireLock, flagLockHolderToStop, releaseLock, stopRequested } from "@/lib/coordination";
import { RESEARCH_TOTAL_MS, resolveRoleModels, validateResearchBody } from "@/lib/research/settings";

export const runtime = "nodejs";
export const maxDuration = 300;
/** One research run at a time across the gateway: two runs share the same free provider limits and slow each other down. */
const RESEARCH_LOCK = "fr:v1:research:lock";

export async function POST(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  const requestId = `fr_${randomUUID()}`;
  const startedAt = Date.now();
  let parsed: unknown;
  try { parsed = await readJson(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : "invalid_json";
    return jsonError(message === "body_too_large" ? 413 : message === "unsupported_content_type" || message === "unsupported_encoding" ? 415 : 400, message, "invalid_request", requestId);
  }
  const validated = validateResearchBody(parsed);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, "invalid_request", requestId, validated.error.param);

  let locked = false;
  try { locked = await acquireLock(RESEARCH_LOCK, requestId, RESEARCH_TOTAL_MS + 20_000); }
  catch { return jsonError(503, "The coordination store is unavailable, so a research run cannot start.", "dependency_unavailable", requestId); }
  if (!locked) return jsonError(409, "Another research run is in progress. Wait for it to finish or stop it first.", "research_in_progress", requestId);

  const deadlineAt = startedAt + RESEARCH_TOTAL_MS;
  const settings = { ...validated.settings!, models: resolveRoleModels(validated.settings!.models), deadlineAt, today: new Date().toISOString().slice(0, 10) };
  const origin = new URL(request.url).origin;
  const aborter = new AbortController();
  if (request.signal.aborted) aborter.abort();
  else request.signal.addEventListener("abort", () => aborter.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      const send = (name: string, data: unknown) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)); }
        catch { closed = true; aborter.abort(); }
      };
      send("status", { message: "Research accepted", requestId });
      // The platform does not always pass a client disconnect through, so Stop also flags the run in the coordination store,
      // and the heartbeat checks that flag (one command every 10 s).
      const heartbeat = setInterval(() => {
        send("heartbeat", { elapsedMs: Date.now() - startedAt });
        void stopRequested(RESEARCH_LOCK, requestId).then((stop) => { if (stop) aborter.abort(); }).catch(() => undefined);
      }, 10_000);
      void (async () => {
        try {
          await runResearch(settings, capReads(gatewayResearchDeps({ origin, requestId, deadlineAt }), settings.maxRounds * settings.pagesPerRound), (event: ResearchEvent) => send(event.type, { ...event, elapsedMs: Date.now() - startedAt }), aborter.signal);
        } catch (error) {
          send("failure", { requestId, message: error instanceof Error ? error.message : "The research run failed." });
        } finally {
          clearInterval(heartbeat);
          await releaseLock(RESEARCH_LOCK, requestId).catch(() => undefined);
          if (!closed) { closed = true; try { controller.close(); } catch { /* The client disconnected. */ } }
        }
      })();
    },
    cancel() { aborter.abort(); },
  });

  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", "x-request-id": requestId } });
}

/** Stops the research run in progress, even when its stream is no longer connected. */
export async function DELETE(request: Request) {
  if (!await getAdminSession()) return jsonError(401, "Unauthorized", "unauthorized");
  if (!sameOrigin(request)) return jsonError(403, "Cross-origin request rejected", "cross_origin_request");
  try {
    const stopped = await flagLockHolderToStop(RESEARCH_LOCK, RESEARCH_TOTAL_MS + 20_000);
    return Response.json({ stopped });
  } catch {
    return jsonError(503, "The coordination store is unavailable, so the run cannot be stopped.", "dependency_unavailable");
  }
}
