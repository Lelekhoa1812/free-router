import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  requestKlingVideo: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/kling-video", () => ({ requestKlingVideo: mocks.requestKlingVideo }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/video/generations", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/video/generations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.requestKlingVideo.mockResolvedValue({
      id: "kling-123",
      status: "processing",
      created_at: 1700000000,
    });
  });

  it("authenticates with video scope and returns task status", async () => {
    const res = await POST(request({ prompt: "A cinematic sunset over ocean" }));
    expect(res.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "video");
    const json = await res.json();
    expect(json.id).toBe("kling-123");
  });

  it("validates missing prompt", async () => {
    const res = await POST(request({ prompt: "" }));
    expect(res.status).toBe(400);
  });
});
