import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  requestJinaExtract: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/jina-extract", () => ({ requestJinaExtract: mocks.requestJinaExtract }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/extract", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/extract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.requestJinaExtract.mockResolvedValue({
      url: "https://example.com",
      title: "Example Domain",
      content: "Example text content",
    });
  });

  it("authenticates with extract scope and returns extracted content", async () => {
    const res = await POST(request({ url: "https://example.com" }));
    expect(res.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "extract");
    const json = await res.json();
    expect(json.content).toBe("Example text content");
  });

  it("validates missing url", async () => {
    const res = await POST(request({ url: "" }));
    expect(res.status).toBe(400);
  });
});
