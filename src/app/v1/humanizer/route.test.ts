import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), callChatInProcess: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));
vi.mock("@/lib/internal-chat", () => ({ callChatInProcess: mocks.callChatInProcess }));

import { POST } from "./route";

function request(payload: unknown) {
  return new Request("https://freerouter.test/v1/humanizer", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: JSON.stringify(payload) });
}
const messages = [{ role: "user", content: "Our product plays a pivotal role." }];

describe("POST /v1/humanizer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: "client-1", scopes: ["chat"] } });
    mocks.callChatInProcess.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "Our product matters." } }] }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "fr_1" } }));
  });

  it("needs the chat scope", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "insufficient_scope" });
    expect((await POST(request({ messages }))).status).toBe(403);
    expect(mocks.authenticateClient).toHaveBeenCalledWith(expect.any(Request), "chat");
  });

  it("sends the humanizer prompt first through the chat route as the caller's key", async () => {
    const response = await POST(request({ messages, humanizer: { mode: "rewrite" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-humanizer")).toMatch(/^rewrite; prompt=/);
    const sent = mocks.callChatInProcess.mock.calls[0][0];
    expect(sent.key).toEqual({ _id: "client-1", scopes: ["chat"] });
    expect(sent.body.model).toBe("fr-humanizer");
    expect(sent.body.messages[0].role).toBe("system");
    expect(sent.body.messages.slice(1)).toEqual(messages);
    expect(sent.body).not.toHaveProperty("humanizer");
  });

  it("refuses tools and ineligible models before any model call", async () => {
    const tools = await POST(request({ messages, tools: [{ type: "function", function: { name: "f" } }] }));
    expect(tools.status).toBe(400);
    expect((await tools.json()).error.code).toBe("unsupported_parameter");
    const small = await POST(request({ messages, model: "mistral/ministral-8b-2512" }));
    expect(small.status).toBe(400);
    expect((await small.json()).error.code).toBe("model_not_eligible");
    expect(mocks.callChatInProcess).not.toHaveBeenCalled();
  });

  it("applies the key's model allow-list", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ key: { _id: "client-1", scopes: ["chat"], models: ["fr-code"] } });
    const response = await POST(request({ messages }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("model_forbidden");
  });
});
