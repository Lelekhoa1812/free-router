import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth/admin";
import { jsonError, readJson, sameOrigin } from "@/lib/http";
import { runResearch, type ResearchEvent } from "@/lib/research/agent";
import { gatewayResearchDeps } from "@/lib/research/gateway-deps";
import { RESEARCH_TOTAL_MS, resolveRoleModels, validateResearchBody } from "@/lib/research/settings";

export const runtime = "nodejs";
export const maxDuration = 300;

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
      const heartbeat = setInterval(() => send("heartbeat", { elapsedMs: Date.now() - startedAt }), 10_000);
      void (async () => {
        try {
          await runResearch(settings, gatewayResearchDeps({ origin, requestId, deadlineAt }), (event: ResearchEvent) => send(event.type, { ...event, elapsedMs: Date.now() - startedAt }), aborter.signal);
        } catch (error) {
          send("failure", { requestId, message: error instanceof Error ? error.message : "The research run failed." });
        } finally {
          clearInterval(heartbeat);
          if (!closed) { closed = true; try { controller.close(); } catch { /* The client disconnected. */ } }
        }
      })();
    },
    cancel() { aborter.abort(); },
  });

  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", "x-request-id": requestId } });
}
