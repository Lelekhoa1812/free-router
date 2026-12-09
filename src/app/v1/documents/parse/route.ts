import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError } from "@/lib/http";
import { DOCUMENT_MODEL_BY_ID, type DocumentModelProfile } from "@/lib/models/retrieval-catalog";
import { readMultipartForm, readParsePage, validateParseForm } from "@/lib/retrieval-requests";
import { dispatchNvidiaRetrieval } from "@/lib/providers/retrieval-routing";
import { tokenCounts } from "@/lib/usage/tokens";
import { upstreamParse } from "@/lib/providers/nvidia-retrieval";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const parsed = await readMultipartForm(request);
  if (!parsed.form) return jsonError(parsed.error!.status, parsed.error!.message, parsed.error!.code, requestId, parsed.error!.param);
  const validated = validateParseForm(parsed.form);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const model = validated.model!;

  const auth = await authenticateClient(request, "documents", model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const profile: DocumentModelProfile | undefined = DOCUMENT_MODEL_BY_ID.get(model);
  if (!profile || profile.status !== "ready") return jsonError(404, "Document model not found.", "model_not_found", requestId, "model");

  const page = await readParsePage(validated.file!);
  if ("error" in page) return jsonError(page.error.status, page.error.message, page.error.code, requestId, page.error.param);
  const maxOutputTokens = validated.maxOutputTokens!;

  const result = await dispatchNvidiaRetrieval({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "documents.parse",
    model: { id: profile.id, provider: profile.provider, upstream: profile.upstream, label: profile.label, maxOutput: profile.maxOutputTokens },
    estimate: maxOutputTokens,
    call: (credential, signal) => upstreamParse(profile, credential, { bytes: page.bytes, mime: page.mime, maxOutputTokens }, signal),
    usageTotal: (value) => value.usage.output_tokens,
    usageTokens: (value) => tokenCounts({ output_tokens: value.usage.output_tokens }),
  });
  if (!result.ok) return result.response;

  return Response.json(result.value, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": profile.id },
  });
}
