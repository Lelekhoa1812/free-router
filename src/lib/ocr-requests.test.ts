import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ dispatchProviderRequest: vi.fn() }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));

import { OCR_MODEL_BY_ID } from "@/lib/models/ocr-catalog";
import { parseOcrForm, runOcrRequest } from "./ocr-requests";

async function pdfWithPages(count: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i += 1) doc.addPage([200, 200]);
  return new Uint8Array(await doc.save());
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

function form(fields: Record<string, string | Blob | File>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value as string | Blob);
  return body;
}

describe("parseOcrForm", () => {
  it("accepts a PDF within the page cap and counts its pages", async () => {
    const result = await parseOcrForm(form({ model: "chandra/ocr", file: new File([await pdfWithPages(3)], "scan.pdf", { type: "application/pdf" }) }), 30);
    expect(result.error).toBeUndefined();
    expect(result.request).toMatchObject({ model: "chandra/ocr", responseFormat: "json", document: { mime: "application/pdf", pageCount: 3, fileName: "scan.pdf" } });
  });

  it("rejects a PDF longer than the model's page cap before any provider call", async () => {
    const result = await parseOcrForm(form({ model: "chandra/ocr", file: new File([await pdfWithPages(31)], "long.pdf", { type: "application/pdf" }) }), 30);
    expect(result.error).toMatchObject({ status: 413, code: "page_limit_exceeded" });
    expect(result.error?.message).toContain("31 pages");
  });

  it("accepts a PNG page as one page and rejects other file types", async () => {
    const png = await parseOcrForm(form({ model: "chandra/ocr", file: new File([PNG], "page.png", { type: "image/png" }) }), 30);
    expect(png.request?.document).toMatchObject({ mime: "image/png", pageCount: 1 });
    const text = await parseOcrForm(form({ model: "chandra/ocr", file: new File(["hello"], "notes.txt", { type: "text/plain" }) }), 30);
    expect(text.error).toMatchObject({ status: 415, code: "unsupported_media_type" });
  });

  it("rejects unreadable PDFs, unknown fields, missing files and bad response formats", async () => {
    const broken = await parseOcrForm(form({ model: "chandra/ocr", file: new File([new TextEncoder().encode("%PDF-1.4 truncated")], "bad.pdf", { type: "application/pdf" }) }), 30);
    expect(broken.error).toMatchObject({ status: 422, code: "invalid_document" });
    expect((await parseOcrForm(form({ model: "chandra/ocr", file: new File([PNG], "a.png"), prompt: "x" }), 30)).error?.code).toBe("unsupported_parameter");
    expect((await parseOcrForm(form({ model: "chandra/ocr" }), 30)).error?.code).toBe("invalid_file");
    expect((await parseOcrForm(form({ model: "chandra/ocr", file: new File([PNG], "a.png"), response_format: "html" }), 30)).error?.code).toBe("unsupported_parameter");
  });
});

describe("runOcrRequest", () => {
  const model = OCR_MODEL_BY_ID.get("chandra/ocr")!;
  const request = { model: "chandra/ocr", responseFormat: "json" as const, document: { bytes: PNG as Uint8Array<ArrayBuffer>, mime: "image/png", fileName: "page.png", pageCount: 3 } };

  it("returns 1-based pages, the joined Markdown and the pages that failed", async () => {
    const release = vi.fn(async () => undefined);
    mocks.dispatchProviderRequest.mockResolvedValueOnce({
      ok: true,
      credential: { slot: 4 },
      release,
      value: { pages: new Map([[0, "First"], [2, "Third"]]), failed: new Map([[1, "Chandra could not read this page."]]) },
    });
    const response = await runOcrRequest({ requestId: "fr_1", clientId: "client-1", model, request });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-account-slot")).toBe("4");
    expect(await response.json()).toMatchObject({
      model: "chandra/ocr",
      page_count: 3,
      markdown: "First\n\nThird",
      pages: [{ page: 1, markdown: "First" }, { page: 3, markdown: "Third" }],
      failed_pages: [{ page: 2, reason: "Chandra could not read this page." }],
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("returns plain Markdown when text is requested, and 502 when no page was read", async () => {
    mocks.dispatchProviderRequest.mockResolvedValueOnce({ ok: true, credential: { slot: 1 }, release: vi.fn(), value: { pages: new Map([[0, "# Title"]]), failed: new Map() } });
    const text = await runOcrRequest({ requestId: "fr_2", clientId: "c", model, request: { ...request, responseFormat: "text", document: { ...request.document, pageCount: 1 } } });
    expect(text.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await text.text()).toBe("# Title");
    mocks.dispatchProviderRequest.mockResolvedValueOnce({ ok: true, credential: { slot: 1 }, release: vi.fn(), value: { pages: new Map(), failed: new Map([[0, "Chandra returned nothing for this page."]]) } });
    const empty = await runOcrRequest({ requestId: "fr_3", clientId: "c", model, request: { ...request, document: { ...request.document, pageCount: 1 } } });
    expect(empty.status).toBe(502);
    expect(await empty.json()).toMatchObject({ error: { code: "ocr_failed" } });
  });

  it("passes dispatch failures through unchanged", async () => {
    mocks.dispatchProviderRequest.mockResolvedValueOnce({ ok: false, response: new Response("busy", { status: 429 }) });
    const response = await runOcrRequest({ requestId: "fr_4", clientId: "c", model, request });
    expect(response.status).toBe(429);
  });
});
