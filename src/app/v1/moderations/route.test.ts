import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchSightengineModeration: vi.fn() }));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/models/moderation-catalog", () => {
  const model = { id: "sightengine/text-rules", kind: "moderation", provider: "sightengine", upstream: "rules", label: "Sightengine rule-based text moderation", status: "ready", evidence: "test" };
  return { MODERATION_MODELS: [model], MODERATION_MODEL_BY_ID: new Map([[model.id, model]]) };
});
vi.mock("@/lib/providers/moderation-routing", async () => ({ ...await vi.importActual<any>("@/lib/providers/moderation-routing"), dispatchSightengineModeration: mocks.dispatchSightengineModeration }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/moderations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const categories = { profanity: [{ type: "insult", intensity: "low", match: "stupid", start: 8, end: 15 }], link: [] };
function matches(overrides: Record<string, unknown[]> = {}) {
  return { profanity: [], personal: [], link: [], drug: [], weapon: [], violence: [], "self-harm": [], medical: [], extremism: [], spam: [], "content-trade": [], "money-transaction": [], ...overrides };
}

describe("POST /v1/moderations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.dispatchSightengineModeration.mockResolvedValue({ ok: true, results: [{ requestId: "req_1", operations: 1, matches: matches(categories) }] });
  });

  it("authenticates with the moderation scope and reports flagged plus each category without scores", async () => {
    const response = await POST(request({ input: "you are stupid" }));
    expect(response.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "moderation", "sightengine/text-rules");
    const body = await response.json();
    expect(body).toMatchObject({ object: "moderation", model: "sightengine/text-rules", usage: { operations: 1 } });
    expect(body.results[0].flagged).toBe(true);
    expect(body.results[0].categories.profanity).toBe(true);
    expect(body.results[0].categories.link).toBe(false);
    expect(body.results[0].matches.profanity).toEqual(categories.profanity);
    expect(JSON.stringify(body)).not.toContain("category_scores");
  });

  it("reports a clean text as not flagged", async () => {
    mocks.dispatchSightengineModeration.mockResolvedValue({ ok: true, results: [{ operations: 1, matches: matches() }] });
    const body = await (await POST(request({ input: "good morning" }))).json();
    expect(body.results[0]).toMatchObject({ flagged: false });
  });

  it("passes a batch and the language through and totals the operations", async () => {
    mocks.dispatchSightengineModeration.mockResolvedValue({ ok: true, results: [{ operations: 1, matches: matches() }, { operations: 1, matches: matches() }] });
    const body = await (await POST(request({ input: ["a", "b"], lang: "en,fr" }))).json();
    expect(mocks.dispatchSightengineModeration).toHaveBeenCalledWith(expect.objectContaining({ inputs: ["a", "b"], lang: "en,fr", clientId: "client-1" }));
    expect(body.results).toHaveLength(2);
    expect(body.usage.operations).toBe(2);
  });

  it("rejects invalid bodies and unknown models before any provider call", async () => {
    expect((await POST(request({ input: [] }))).status).toBe(400);
    expect((await POST(request({ input: "x", category_scores: true }))).status).toBe(400);
    const unknown = await POST(request({ input: "x", model: "sightengine/unknown" }));
    expect(unknown.status).toBe(404);
    expect(mocks.dispatchSightengineModeration).not.toHaveBeenCalled();
  });

  it("maps invalid keys to 401 and missing scopes to 403", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    expect((await POST(request({ input: "x" }))).status).toBe(401);
    mocks.authenticateClient.mockResolvedValueOnce({ error: "insufficient_scope" });
    expect((await POST(request({ input: "x" }))).status).toBe(403);
    expect(mocks.dispatchSightengineModeration).not.toHaveBeenCalled();
  });
});
