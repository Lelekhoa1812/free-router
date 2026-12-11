import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), getDb: vi.fn(), findOne: vi.fn(), updateOne: vi.fn(), insertOne: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));

import { GET, PUT } from "./route";
import { DEFAULT_DASHBOARD_VISIBILITY } from "@/lib/dashboard-visibility";

const put = (body: unknown, origin = "https://freerouter.test") => new Request("https://freerouter.test/api/admin/settings/visibility", { method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("admin dashboard visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ actor: "admin" });
    mocks.findOne.mockResolvedValue(null);
    mocks.getDb.mockResolvedValue({ collection: vi.fn(() => ({ findOne: mocks.findOne, updateOne: mocks.updateOne, insertOne: mocks.insertOne })) });
  });

  it("requires an admin session", async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await PUT(put({ providers: [], models: [] }))).status).toBe(401);
  });

  it("returns the defaults until a setting is saved, and the saved setting after", async () => {
    expect(await (await GET()).json()).toMatchObject({ ...DEFAULT_DASHBOARD_VISIBILITY, source: "default" });
    mocks.findOne.mockResolvedValue({ providers: ["groq"], models: [] });
    expect(await (await GET()).json()).toMatchObject({ providers: ["groq"], models: [], source: "saved", defaults: DEFAULT_DASHBOARD_VISIBILITY });
  });

  it("keeps the defaults when the store is down", async () => {
    mocks.getDb.mockRejectedValue(new Error("down"));
    expect(await (await GET()).json()).toMatchObject({ ...DEFAULT_DASHBOARD_VISIBILITY, degraded: true });
  });

  it("saves a valid setting and audits it", async () => {
    const response = await PUT(put({ providers: ["azure"], models: ["groq/llama-3.1-8b-instant"] }));
    expect(response.status).toBe(200);
    expect(mocks.updateOne).toHaveBeenCalledWith({ _id: "dashboard-visibility" }, { $set: expect.objectContaining({ providers: ["azure"], models: ["groq/llama-3.1-8b-instant"] }) }, { upsert: true });
    expect(mocks.insertOne).toHaveBeenCalledWith(expect.objectContaining({ action: "dashboard-visibility-updated" }));
  });

  it("refuses unknown entries and cross-origin writes", async () => {
    expect((await PUT(put({ providers: ["nope"], models: [] }))).status).toBe(400);
    expect((await PUT(put({ providers: [], models: [] }, "https://evil.test"))).status).toBe(403);
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });
});
