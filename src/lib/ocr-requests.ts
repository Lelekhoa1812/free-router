import { PDFDocument } from "pdf-lib";
import { jsonError } from "@/lib/http";
import type { OcrModelProfile } from "@/lib/models/ocr-catalog";
import { runChandraOcr, type ChandraDocument } from "@/lib/providers/chandra-ocr";
import { dispatchProviderRequest } from "@/lib/providers/provider-routing";
import { detectParseImageType } from "@/lib/providers/nvidia-retrieval";
import type { RetrievalInvalid } from "@/lib/retrieval-requests";

export type OcrInvalid = RetrievalInvalid;

const OCR_FIELDS = new Set(["model", "file", "response_format"]);

export interface OcrRequest {
  model: string;
  responseFormat: "json" | "text";
  document: ChandraDocument;
}

function invalid(status: number, message: string, code: string, param: string | null): { error: OcrInvalid } {
  return { error: { status, message, code, param } };
}

/** Checks the multipart fields, the file type and the page count before any provider is called. */
export async function parseOcrForm(form: FormData, maxPages: number): Promise<{ request?: OcrRequest; error?: OcrInvalid }> {
  for (const key of new Set(form.keys())) if (!OCR_FIELDS.has(key)) return invalid(400, `Unsupported field: ${key}.`, "unsupported_parameter", key);
  const model = form.get("model");
  if (typeof model !== "string" || !model) return invalid(400, "model is required.", "missing_required_parameter", "model");
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File) || files[0].size === 0) return invalid(400, "Send exactly one non-empty file field containing a PDF, PNG or JPEG.", "invalid_file", "file");
  const responseFormat = form.get("response_format") ?? "json";
  if (responseFormat !== "json" && responseFormat !== "text") return invalid(400, "response_format must be json or text.", "unsupported_parameter", "response_format");

  const bytes = new Uint8Array(await files[0].arrayBuffer());
  let mime: string;
  let pageCount = 1;
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    mime = "application/pdf";
    try {
      pageCount = (await PDFDocument.load(bytes)).getPageCount();
    } catch (error) {
      const encrypted = error instanceof Error && /encrypt/i.test(error.name + error.message);
      return invalid(422, encrypted ? "The PDF is encrypted. Send an unlocked copy." : "The PDF could not be read.", "invalid_document", "file");
    }
    if (pageCount < 1) return invalid(422, "The PDF has no pages.", "invalid_document", "file");
  } else {
    const image = detectParseImageType(bytes);
    if (!image) return invalid(415, "Send a PDF, PNG or JPEG file.", "unsupported_media_type", "file");
    mime = image;
  }
  if (pageCount > maxPages) {
    return invalid(413, `This document has ${pageCount} pages. This model reads at most ${maxPages} pages per request; split the PDF and send the parts separately.`, "page_limit_exceeded", "file");
  }
  return {
    request: {
      model,
      responseFormat,
      document: { bytes, mime, fileName: files[0].name || (mime === "application/pdf" ? "document.pdf" : "page"), pageCount },
    },
  };
}

/** Reads one document on healthy Chandra slots and returns the JSON or Markdown response. */
export async function runOcrRequest(input: { requestId: string; clientId: string; model: OcrModelProfile; request: OcrRequest }): Promise<Response> {
  const { requestId, clientId, model, request } = input;
  const dispatched = await dispatchProviderRequest({
    requestId,
    clientId,
    protocol: "documents.ocr",
    model: { id: model.id, provider: model.provider, upstream: model.upstream },
    call: (credential, signal) => runChandraOcr(credential, request.document, signal),
  });
  if (!dispatched.ok) return dispatched.response;
  await dispatched.release();

  const read = dispatched.value;
  const headers = { "cache-control": "no-store", "x-request-id": requestId, "x-freerouter-resolved-model": model.id, "x-freerouter-account-slot": String(dispatched.credential.slot) };
  if (read.pages.size === 0) return jsonError(502, "No page of this document could be read.", "ocr_failed", requestId);
  const pages = [...read.pages.entries()].sort(([a], [b]) => a - b).map(([index, markdown]) => ({ page: index + 1, markdown }));
  const failedPages = [...read.failed.entries()].sort(([a], [b]) => a - b).map(([index, reason]) => ({ page: index + 1, reason }));
  const markdown = pages.map((page) => page.markdown).join("\n\n");
  if (request.responseFormat === "text") return new Response(markdown, { headers: { ...headers, "content-type": "text/markdown; charset=utf-8" } });
  return Response.json({ id: requestId, request_id: requestId, model: model.id, page_count: request.document.pageCount, markdown, pages, failed_pages: failedPages }, { headers });
}
