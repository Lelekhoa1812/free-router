import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), dispatchNvidiaRetrieval: vi.fn(), availablePublicRerankModels: vi.fn(), availablePublicDocumentModels: vi.fn() }));

vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/providers/retrieval-routing", () => ({ dispatchNvidiaRetrieval: mocks.dispatchNvidiaRetrieval }));
vi.mock("@/lib/models/retrieval-availability", () => ({ availablePublicRerankModels: mocks.availablePublicRerankModels, availablePublicDocumentModels: mocks.availablePublicDocumentModels }));

import { POST as rerankPost } from "./rerank/route";
import { POST as documentsPost } from "./documents/route";
import { GET as rerankModels } from "./rerank/models/route";
import { GET as documentModels } from "./documents/models/route";

const ORIGIN = "https://freerouter.test";
const MODEL = "nvidia/nvidia/nemotron-3.5-rerank-8b";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

function json(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/admin/playground/rerank`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

function multipart(fields: Record<string, string | Uint8Array>, headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Uint8Array) form.append(key, new File([value as BlobPart], "page.png", { type: "image/png" }));
    else form.append(key, value);
  }
  return new Request(`${ORIGIN}/api/admin/playground/documents`, { method: "POST", headers: { origin: ORIGIN, ...headers }, body: form });
}

const okRerank = { object: "list", model: MODEL, results: [{ index: 1, relevance_score: 0.9, document: { text: "Paris" } }] };

describe("admin playground retrieval routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ email: "admin@example.com" });
    mocks.dispatchNvidiaRetrieval.mockResolvedValue({ ok: true, value: okRerank, credential: { slot: 1 } });
  });

  it("requires an admin session and a same-origin request for rerank and documents", async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await rerankPost(json({ model: MODEL, query: "q", documents: ["d"] }))).status).toBe(401);
    mocks.getAdminSession.mockResolvedValue({ email: "admin@example.com" });
    const cross = new Request(`${ORIGIN}/api/admin/playground/rerank`, { method: "POST", headers: { origin: "https://evil.test", "content-type": "application/json" }, body: "{}" });
    expect((await rerankPost(cross)).status).toBe(403);
    expect((await documentsPost(multipart({ model: "nvidia/nvidia/nemotron-3.5-parse", file: PNG }, { origin: "https://evil.test" }))).status).toBe(403);
    expect(mocks.dispatchNvidiaRetrieval).not.toHaveBeenCalled();
  });

  it("dispatches a validated rerank with the playground actor and returns the request id", async () => {
    const response = await rerankPost(json({ model: MODEL, query: "capital", documents: ["Bananas", "Paris"], return_documents: true }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ object: "list", results: [{ index: 1, document: { text: "Paris" } }], request_id: expect.stringMatching(/^fr_/) });
    expect(mocks.dispatchNvidiaRetrieval).toHaveBeenCalledWith(expect.objectContaining({ clientId: "admin-playground", protocol: "rerank" }));
  });

  it("rejects invalid rerank bodies, aliases and oversize passages before dispatch", async () => {
    expect((await rerankPost(json({ model: MODEL, query: "q", documents: [] }))).status).toBe(400);
    expect((await rerankPost(json({ model: "fr-auto", query: "q", documents: ["d"] }))).status).toBe(404);
    expect((await rerankPost(json({ model: MODEL, query: "q", documents: ["w".repeat(120_000)] }))).status).toBe(400);
    expect(mocks.dispatchNvidiaRetrieval).not.toHaveBeenCalled();
  });

  it("dispatches a validated page parse and rejects non-image uploads", async () => {
    mocks.dispatchNvidiaRetrieval.mockResolvedValue({ ok: true, value: { object: "document.parse", model: "nvidia/nvidia/nemotron-3.5-parse", content: "# Page", finish_reason: "stop", usage: { output_tokens: 3 } }, credential: { slot: 1 } });
    const ok = await documentsPost(multipart({ model: "nvidia/nvidia/nemotron-3.5-parse", file: PNG, max_output_tokens: "256" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ content: "# Page", request_id: expect.stringMatching(/^fr_/) });
    expect(mocks.dispatchNvidiaRetrieval).toHaveBeenCalledWith(expect.objectContaining({ clientId: "admin-playground", protocol: "documents.parse", estimate: 256 }));
    const pdf = await documentsPost(multipart({ model: "nvidia/nvidia/nemotron-3.5-parse", file: new TextEncoder().encode("%PDF-1.7") }));
    expect(pdf.status).toBe(415);
  });

  it("lists only models the availability helpers report as usable", async () => {
    mocks.availablePublicRerankModels.mockResolvedValue([{ id: MODEL, task: "rerank" }]);
    const rerank = await (await rerankModels()).json();
    expect(rerank.data).toEqual([{ id: MODEL, task: "rerank", name: "Nemotron 3.5 Rerank 8B" }]);
    mocks.availablePublicDocumentModels.mockResolvedValue([]);
    expect((await (await documentModels()).json()).data).toEqual([]);
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await rerankModels()).status).toBe(401);
  });
});
