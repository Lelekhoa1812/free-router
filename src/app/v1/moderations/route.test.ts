import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  requestSightengineModeration: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/sightengine-moderation", () => ({ requestSightengineModeration: mocks.requestSightengineModeration }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/moderations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/moderations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.requestSightengineModeration.mockResolvedValue({
      id: "mod-1",
      flagged: false,
      categories: { profanity: false, personal_data: false },
      category_scores: { profanity: 0.01, personal_data: 0.01 },
    });
  });

  it("authenticates with moderation scope and returns OpenAI-compatible moderation result", async () => {
    const res = await POST(request({ input: "Sample benign text" }));
    expect(res.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "moderation");
    const json = await res.json();
    expect(json.model).toBe("sightengine/standard");
    expect(json.results).toHaveLength(1);
    expect(json.results[0].flagged).toBe(false);
  });

  it("handles array inputs", async () => {
    const res = await POST(request({ input: ["Sample 1", "Sample 2"] }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.results).toHaveLength(2);
  });

  it("validates missing or empty input", async () => {
    const res = await POST(request({ input: "" }));
    expect(res.status).toBe(400);
  });
});
