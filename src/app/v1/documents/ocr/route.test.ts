import { PDFDocument } from "pdf-lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchProviderRequest: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));

import { POST } from "./route";

async function pdf(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([200, 200]);
  return new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" });
}

async function ocrRequest(fields: Record<string, string | Blob>, token = "sk-fr-test") {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  return new Request("https://freerouter.test/v1/documents/ocr", { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
}

describe("POST /v1/documents/ocr", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
  });

  it("requires a multipart body and an authenticated key with the documents scope", async () => {
    const json = await POST(new Request("https://freerouter.test/v1/documents/ocr", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(json.status).toBe(415);
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    expect((await POST(await ocrRequest({ model: "chandra/ocr", file: await pdf(1) }))).status).toBe(401);
    mocks.authenticateClient.mockResolvedValueOnce({ error: "insufficient_scope" });
    expect((await POST(await ocrRequest({ model: "chandra/ocr", file: await pdf(1) }))).status).toBe(403);
    expect(mocks.authenticateClient).toHaveBeenLastCalledWith(expect.any(Request), "documents", "chandra/ocr");
  });

  it("rejects unknown models and over-long documents before dispatching to Datalab", async () => {
    expect((await POST(await ocrRequest({ model: "fr-auto", file: await pdf(1) }))).status).toBe(404);
    const long = await POST(await ocrRequest({ model: "chandra/ocr", file: await pdf(31) }));
    expect(long.status).toBe(413);
    expect(await long.json()).toMatchObject({ error: { code: "page_limit_exceeded" } });
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });

  it("reads a document through the dispatcher and returns the pages", async () => {
    mocks.dispatchProviderRequest.mockImplementationOnce(async (input: { call: (c: unknown, s: AbortSignal) => unknown; protocol: string; model: { id: string } }) => {
      expect(input.protocol).toBe("documents.ocr");
      expect(input.model.id).toBe("chandra/ocr");
      return { ok: true, credential: { slot: 2 }, release: vi.fn(), value: { pages: new Map([[0, "Invoice 42"]]), failed: new Map() } };
    });
    const response = await POST(await ocrRequest({ model: "chandra/ocr", file: await pdf(1) }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-account-slot")).toBe("2");
    expect(await response.json()).toMatchObject({ model: "chandra/ocr", page_count: 1, markdown: "Invoice 42", pages: [{ page: 1, markdown: "Invoice 42" }] });
  });
});
