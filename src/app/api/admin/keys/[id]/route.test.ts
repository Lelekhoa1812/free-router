import { beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectId } from "mongodb";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getAdminSessionEmail: vi.fn(), recordAudit: vi.fn(), getDb: vi.fn(), findOne: vi.fn(), updateOne: vi.fn(), deleteMany: vi.fn() }));

vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession, getAdminSessionEmail: mocks.getAdminSessionEmail }));
vi.mock("@/lib/audit", () => ({ recordAudit: mocks.recordAudit }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));

import { PATCH } from "./route";

const ID = new ObjectId().toHexString();
const ORIGIN = "https://freerouter.test";

function patch(body: unknown, origin = ORIGIN) {
  return PATCH(new Request(`${ORIGIN}/api/admin/keys/${ID}`, { method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: ID }) });
}

describe("PATCH /api/admin/keys/[id] scopes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ email: "admin@example.com" });
    mocks.getAdminSessionEmail.mockResolvedValue("admin@example.com");
    mocks.findOne.mockResolvedValue({ _id: new ObjectId(ID), status: "active" });
    mocks.updateOne.mockResolvedValue({});
    mocks.deleteMany.mockResolvedValue({});
    mocks.recordAudit.mockResolvedValue(undefined);
    mocks.getDb.mockResolvedValue({ collection: vi.fn((name: string) => (name === "responses" ? { deleteMany: mocks.deleteMany } : { findOne: mocks.findOne, updateOne: mocks.updateOne })), });
  });

  it("requires an admin session and a same-origin request", async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await patch({ action: "scopes", scopes: ["chat"] })).status).toBe(401);
    mocks.getAdminSession.mockResolvedValue({ email: "admin@example.com" });
    expect((await patch({ action: "scopes", scopes: ["chat"] }, "https://evil.test")).status).toBe(403);
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });

  it("rejects unknown, empty and non-array scope lists without writing", async () => {
    expect((await patch({ action: "scopes", scopes: ["chat", "admin"] })).status).toBe(400);
    expect((await patch({ action: "scopes", scopes: [] })).status).toBe(400);
    expect((await patch({ action: "scopes", scopes: "chat" })).status).toBe(400);
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });

  it("stores de-duplicated scopes, including rerank and documents, and audits the change", async () => {
    const response = await patch({ action: "scopes", scopes: ["chat", "rerank", "documents", "rerank"] });
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith({ _id: new ObjectId(ID) }, { $set: { scopes: ["chat", "rerank", "documents"] } });
    expect(mocks.recordAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "client-key-updated", detail: { scopes: "chat,rerank,documents" } }));
  });

  it("refuses to change scopes on a revoked or missing key", async () => {
    mocks.findOne.mockResolvedValueOnce({ _id: new ObjectId(ID), status: "revoked" });
    expect((await patch({ action: "scopes", scopes: ["chat"] })).status).toBe(409);
    mocks.findOne.mockResolvedValueOnce(null);
    expect((await patch({ action: "scopes", scopes: ["chat"] })).status).toBe(409);
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });
});
