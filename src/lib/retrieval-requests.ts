import { detectParseImageType, RERANK_TRUNCATE_MODES, type CanonicalRerankRequest } from "@/lib/providers/nvidia-retrieval";

export const RERANK_MAX_DOCUMENTS = 100;
export const RERANK_MAX_QUERY_CHARS = 8_192;
export const RERANK_MAX_DOCUMENT_CHARS = 200_000;
export const RERANK_MAX_TOTAL_CHARS = 256_000;
/** Vercel caps function request bodies near 4.5 MB, so multipart bodies are limited to 4 MiB. */
export const RETRIEVAL_MAX_BODY_BYTES = 4 * 1024 * 1024;

export type RetrievalInvalid = { status: number; message: string; code: string; param: string | null };

const RERANK_FIELDS = new Set(["model", "query", "documents", "top_n", "truncate", "return_documents"]);

export function validateRerankBody(value: unknown): { body?: CanonicalRerankRequest; error?: RetrievalInvalid } {
  const invalid = (message: string, code: string, param: string | null): { error: RetrievalInvalid } => ({ error: { status: 400, message, code, param } });
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Request body must be a JSON object.", "invalid_request", "body");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!RERANK_FIELDS.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
  if (typeof body.model !== "string" || !body.model) return invalid("model is required.", "missing_required_parameter", "model");
  if (typeof body.query !== "string" || !body.query.trim()) return invalid("query must be a non-empty string.", "invalid_query", "query");
  if (body.query.length > RERANK_MAX_QUERY_CHARS) return invalid(`query must be at most ${RERANK_MAX_QUERY_CHARS} characters.`, "input_too_large", "query");
  if (!Array.isArray(body.documents) || body.documents.length < 1) return invalid("documents must be a non-empty array of strings.", "invalid_documents", "documents");
  if (body.documents.length > RERANK_MAX_DOCUMENTS) return invalid(`documents supports at most ${RERANK_MAX_DOCUMENTS} passages per request.`, "batch_too_large", "documents");
  if (!body.documents.every((document) => typeof document === "string" && document.trim().length > 0)) return invalid("Every document must be a non-empty string.", "invalid_documents", "documents");
  const documents = body.documents as string[];
  if (documents.some((document) => document.length > RERANK_MAX_DOCUMENT_CHARS)) return invalid(`Each document must be at most ${RERANK_MAX_DOCUMENT_CHARS} characters.`, "input_too_large", "documents");
  if (documents.reduce((sum, document) => sum + document.length, body.query.length) > RERANK_MAX_TOTAL_CHARS) return invalid(`query and documents together must be at most ${RERANK_MAX_TOTAL_CHARS} characters.`, "input_too_large", "documents");
  if (body.top_n !== undefined && (!Number.isSafeInteger(body.top_n) || Number(body.top_n) < 1 || Number(body.top_n) > documents.length)) {
    return invalid("top_n must be an integer from 1 to the number of documents.", "invalid_top_n", "top_n");
  }
  const truncate = body.truncate ?? "NONE";
  if (typeof truncate !== "string" || !(RERANK_TRUNCATE_MODES as readonly string[]).includes(truncate)) return invalid("truncate must be NONE or END.", "invalid_truncate", "truncate");
  if (body.return_documents !== undefined && typeof body.return_documents !== "boolean") return invalid("return_documents must be a boolean.", "invalid_return_documents", "return_documents");
  return {
    body: {
      model: body.model,
      query: body.query,
      documents,
      top_n: body.top_n as number | undefined,
      truncate: truncate as CanonicalRerankRequest["truncate"],
      return_documents: body.return_documents === true,
    },
  };
}

/** Reads a multipart body into memory, refusing anything over the byte limit before parsing it. */
export async function readMultipartForm(request: Request, maxBytes = RETRIEVAL_MAX_BODY_BYTES): Promise<{ form?: FormData; error?: RetrievalInvalid }> {
  const type = request.headers.get("content-type") || "";
  if (!type.toLowerCase().includes("multipart/form-data")) return { error: { status: 415, message: "Send a multipart/form-data request.", code: "unsupported_media_type", param: null } };
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return { error: { status: 415, message: "Send an uncompressed multipart request.", code: "unsupported_media_type", param: null } };
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) return { error: { status: 413, message: "Request body exceeds 4 MiB.", code: "request_too_large", param: null } };

  const reader = request.body?.getReader();
  if (!reader) return { error: { status: 400, message: "Request body is required.", code: "invalid_request", param: null } };
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) return { error: { status: 413, message: "Request body exceeds 4 MiB.", code: "request_too_large", param: null } };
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

const PARSE_FIELDS = new Set(["model", "file", "max_output_tokens"]);
export const PARSE_MAX_OUTPUT_TOKENS = 9000;

export function validateParseForm(form: FormData): { model?: string; file?: File; maxOutputTokens?: number; error?: RetrievalInvalid } {
  for (const key of new Set(form.keys())) {
    if (!PARSE_FIELDS.has(key)) return { error: { status: 400, message: `Unsupported field: ${key}.`, code: "unsupported_parameter", param: key } };
  }
  const model = form.get("model");
  if (typeof model !== "string" || !model) return { error: { status: 400, message: "model is required.", code: "missing_required_parameter", param: "model" } };
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) return { error: { status: 400, message: "Send exactly one file field containing one PNG or JPEG page.", code: "invalid_file", param: "file" } };
  const file = files[0] as File;
  if (file.size < 1) return { error: { status: 400, message: "file must not be empty.", code: "invalid_file", param: "file" } };
  let maxOutputTokens = PARSE_MAX_OUTPUT_TOKENS;
  const rawTokens = form.get("max_output_tokens");
  if (rawTokens !== null) {
    if (typeof rawTokens !== "string" || !/^\d+$/.test(rawTokens) || Number(rawTokens) < 1 || Number(rawTokens) > PARSE_MAX_OUTPUT_TOKENS) {
      return { error: { status: 400, message: `max_output_tokens must be an integer from 1 to ${PARSE_MAX_OUTPUT_TOKENS}.`, code: "invalid_max_output_tokens", param: "max_output_tokens" } };
    }
    maxOutputTokens = Number(rawTokens);
  }
  return { model, file, maxOutputTokens };
}

/** Reads the uploaded page and checks its type from the leading bytes. */
export async function readParsePage(file: File): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | { error: RetrievalInvalid }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectParseImageType(bytes);
  if (!mime) return { error: { status: 415, message: "file must be a PNG or JPEG page image.", code: "unsupported_media_type", param: "file" } };
  return { bytes, mime };
}
