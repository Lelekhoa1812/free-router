import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  requestSerperSearch: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/providers/serper-search", () => ({ requestSerperSearch: mocks.requestSerperSearch }));

import { POST } from "./route";

function request(body: unknown) {
  return new Request("https://freerouter.test/v1/search", {
    method: "POST",
    headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.requestSerperSearch.mockResolvedValue({
      query: "OpenAI",
      organic: [{ title: "OpenAI", link: "https://openai.com", snippet: "AI research", position: 1 }],
    });
  });

  it("authenticates with search scope and returns search results", async () => {
    const res = await POST(request({ q: "OpenAI" }));
    expect(res.status).toBe(200);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "search");
    const json = await res.json();
    expect(json.organic).toHaveLength(1);
    expect(json.organic[0].title).toBe("OpenAI");
  });

  it("validates missing query", async () => {
    const res = await POST(request({ q: "" }));
    expect(res.status).toBe(400);
  });
});
