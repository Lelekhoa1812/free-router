import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), dispatchSightengineModeration: vi.fn(), dispatchJinaExtract: vi.fn(), availablePublicModerationModels: vi.fn(), }));

vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/providers/moderation-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/moderation-routing"), dispatchSightengineModeration: mocks.dispatchSightengineModeration }));
vi.mock("@/lib/models/moderation-catalog", () => {
  const model = { id: "sightengine/text-rules", kind: "moderation", provider: "sightengine", upstream: "rules", label: "Sightengine rule-based text moderation", status: "ready", evidence: "test" };
  return { MODERATION_MODELS: [model], MODERATION_MODEL_BY_ID: new Map([[model.id, model]]) };
});
vi.mock("@/lib/providers/extract-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/extract-routing"), dispatchJinaExtract: mocks.dispatchJinaExtract }));
vi.mock("@/lib/models/service-availability", () => ({ availablePublicModerationModels: mocks.availablePublicModerationModels, availablePublicExtractModels: () => [{ id: "jina/reader", object: "model", created: 1, owned_by: "jina", name: "Jina Reader (keyless)" }] }));

import { POST as moderationPost } from "./moderation/route";
import { GET as moderationModels } from "./moderation/models/route";
import { POST as extractPost } from "./extract/route";
import { GET as extractModels } from "./extract/models/route";

const ORIGIN = "https://freerouter.test";
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(`${ORIGIN}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("admin Playground moderation and extract routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ id: "admin" });
    mocks.availablePublicModerationModels.mockResolvedValue([{ id: "sightengine/text-rules", object: "model", created: 1, owned_by: "sightengine", name: "Sightengine" }]);
    mocks.dispatchSightengineModeration.mockResolvedValue({ ok: true, results: [{ operations: 1, matches: { profanity: [], personal: [], link: [], drug: [], weapon: [], violence: [], "self-harm": [], medical: [], extremism: [], spam: [], "content-trade": [], "money-transaction": [] } }] });
    mocks.dispatchJinaExtract.mockResolvedValue({ ok: true, page: { url: "https://example.com/", finalUrl: "https://example.com/", title: "Example", description: "", content: "# Example", truncated: false } });
  });

  it("requires an admin session for every route", async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await moderationPost(post("/api/admin/playground/moderation", { input: "x" }))).status).toBe(401);
    expect((await extractPost(post("/api/admin/playground/extract", { url: "https://example.com" }))).status).toBe(401);
    expect((await moderationModels()).status).toBe(401);
    expect((await extractModels()).status).toBe(401);
    expect(mocks.dispatchSightengineModeration).not.toHaveBeenCalled();
    expect(mocks.dispatchJinaExtract).not.toHaveBeenCalled();
  });

  it("refuses cross-origin posts without dispatching", async () => {
    const response = await moderationPost(post("/api/admin/playground/moderation", { input: "x" }, { origin: "https://evil.example" }));
    expect(response.status).toBe(403);
    expect(mocks.dispatchSightengineModeration).not.toHaveBeenCalled();
  });

  it("moderates through the same dispatcher as the public route, under the admin client identity", async () => {
    const response = await moderationPost(post("/api/admin/playground/moderation", { input: "hello", lang: "en" }));
    expect(response.status).toBe(200);
    expect(mocks.dispatchSightengineModeration).toHaveBeenCalledWith(expect.objectContaining({ clientId: "admin-playground", inputs: ["hello"], lang: "en" }));
    const body = await response.json();
    expect(body.request_id).toMatch(/^fr_/);
    expect(body.results[0].flagged).toBe(false);
  });

  it("reads a page through the keyless extract dispatcher", async () => {
    const response = await extractPost(post("/api/admin/playground/extract", { url: "https://example.com" }));
    expect(response.status).toBe(200);
    expect(mocks.dispatchJinaExtract).toHaveBeenCalledWith(expect.objectContaining({ clientId: "admin-playground", url: "https://example.com/" }));
    expect(await response.json()).toMatchObject({ title: "Example", content: "# Example" });
  });

  it("lists only ready models, with a display name", async () => {
    expect((await moderationModels()).status).toBe(200);
    expect(await (await moderationModels()).json()).toMatchObject({ data: [{ id: "sightengine/text-rules", name: "Sightengine rule-based text moderation" }] });
    expect(await (await extractModels()).json()).toMatchObject({ data: [{ id: "jina/reader", name: "Jina Reader (keyless)" }] });
  });
});
