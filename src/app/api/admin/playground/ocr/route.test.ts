import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), dispatchProviderRequest: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));

import { POST } from "./route";
import { GET as listModels } from "./models/route";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

describe("admin OCR playground", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ email: "owner@example.test" });
  });

  it("requires an admin session and a same-origin request before reading a document", async () => {
    const body = new FormData();
    body.append("model", "chandra/ocr");
    body.append("file", new File([PNG], "page.png", { type: "image/png" }));
    mocks.getAdminSession.mockResolvedValueOnce(null);
    expect((await POST(new Request("https://freerouter.test/api/admin/playground/ocr", { method: "POST", body }))).status).toBe(401);
    expect((await POST(new Request("https://freerouter.test/api/admin/playground/ocr", { method: "POST", headers: { origin: "https://evil.example" }, body }))).status).toBe(403);
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });

  it("lists the OCR model with its page limit", async () => {
    const response = await listModels();
    expect(await response.json()).toEqual({ data: [{ id: "chandra/ocr", name: "Chandra OCR", provider: "chandra", kind: "ocr", tier: "credit", max_pages: 30 }] });
  });
});
