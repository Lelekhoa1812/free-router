import { randomUUID } from "node:crypto";
import { authenticateClient } from "@/lib/auth/client";
import { jsonError } from "@/lib/http";
import { DOCUMENT_MODEL_BY_ID, type DocumentModelProfile } from "@/lib/models/retrieval-catalog";
import { dispatchNvidiaRetrieval } from "@/lib/providers/retrieval-routing";
import { detectParseImageType, upstreamParse } from "@/lib/providers/nvidia-retrieval";

export const runtime = "nodejs";
export const maxDuration = 300;

const allowedFields = new Set(["model", "file", "max_output_tokens"]);
/** Vercel caps function request bodies near 4.5 MB, so the whole multipart body is limited to 4 MiB. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

type Invalid = { status: number; message: string; code: string; param: string | null };

async function readMultipart(request: Request): Promise<{ form?: FormData; error?: Invalid }> {
  const type = request.headers.get("content-type") || "";
  if (!type.toLowerCase().includes("multipart/form-data")) return { error: { status: 415, message: "Send a multipart/form-data request.", code: "unsupported_media_type", param: null } };
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return { error: { status: 415, message: "Send an uncompressed multipart request.", code: "unsupported_media_type", param: null } };
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { error: { status: 413, message: "Request body exceeds 4 MiB.", code: "request_too_large", param: null } };

  const reader = request.body?.getReader();
  if (!reader) return { error: { status: 400, message: "Request body is required.", code: "invalid_request", param: null } };
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) return { error: { status: 413, message: "Request body exceeds 4 MiB.", code: "request_too_large", param: null } };
      parts.push(value);
    }
  } catch {
    return { error: { status: 400, message: "Request body could not be read.", code: "invalid_request", param: null } };
  }
  try {
    const form = await new Response(Buffer.concat(parts.map((part) => Buffer.from(part))), { headers: { "content-type": type } }).formData();
    return { form };
  } catch {
    return { error: { status: 400, message: "Request body is not valid multipart form data.", code: "invalid_multipart", param: null } };
  }
}

function validateForm(form: FormData): { model?: string; file?: File; maxOutputTokens?: number; error?: Invalid } {
  for (const key of new Set(form.keys())) {
    if (!allowedFields.has(key)) return { error: { status: 400, message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  }
  const model = form.get("model");
  if (typeof model !== "string" || !model) return { error: { status: 400, message: "model is required.", code: "missing_required_parameter", param: "model" } };
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) return { error: { status: 400, message: "Send exactly one file field containing one PNG or JPEG page.", code: "invalid_file", param: "file" } };
  const file = files[0] as File;
  if (file.size < 1) return { error: { status: 400, message: "file must not be empty.", code: "invalid_file", param: "file" } };
  let maxOutputTokens = 9000;
  const rawTokens = form.get("max_output_tokens");
  if (rawTokens !== null) {
    if (typeof rawTokens !== "string" || !/^\d+$/.test(rawTokens) || Number(rawTokens) < 1 || Number(rawTokens) > 9000) {
      return { error: { status: 400, message: "max_output_tokens must be an integer from 1 to 9000.", code: "invalid_max_output_tokens", param: "max_output_tokens" } };
    }
    maxOutputTokens = Number(rawTokens);
  }
  return { model, file, maxOutputTokens };
}

export async function POST(request: Request) {
  const requestId = `fr_${randomUUID()}`;
  const parsed = await readMultipart(request);
  if (!parsed.form) return jsonError(parsed.error!.status, parsed.error!.message, parsed.error!.code, requestId, parsed.error!.param);
  const validated = validateForm(parsed.form);
  if (validated.error) return jsonError(validated.error.status, validated.error.message, validated.error.code, requestId, validated.error.param);
  const model = validated.model!;

  const auth = await authenticateClient(request, "documents", model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key." : "API key cannot access this request.", auth.error || "authentication_error", requestId);

  const profile: DocumentModelProfile | undefined = DOCUMENT_MODEL_BY_ID.get(model);
  if (!profile || profile.status !== "ready") return jsonError(404, "Document model not found.", "model_not_found", requestId, "model");

  const bytes = new Uint8Array(await validated.file!.arrayBuffer());
  const mime = detectParseImageType(bytes);
  if (!mime) return jsonError(415, "file must be a PNG or JPEG page image.", "unsupported_media_type", requestId, "file");
  const maxOutputTokens = validated.maxOutputTokens!;

  const result = await dispatchNvidiaRetrieval({
    requestId,
    clientId: auth.key._id.toString(),
    protocol: "documents.parse",
    model: { id: profile.id, provider: profile.provider, upstream: profile.upstream, label: profile.label, maxOutput: profile.maxOutputTokens },
    estimate: maxOutputTokens,
    call: (credential, signal) => upstreamParse(profile, credential, { bytes, mime, maxOutputTokens }, signal),
    usageTotal: (value) => value.usage.output_tokens,
  });
  if (!result.ok) return result.response;

  return Response.json(result.value, {
    headers: { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": profile.id },
  });
}
