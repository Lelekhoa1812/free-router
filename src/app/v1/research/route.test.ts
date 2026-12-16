import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateClient: vi.fn(),
  acquireLock: vi.fn(),
  releaseLock: vi.fn(),
  gatewayResearchDeps: vi.fn(),
}));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient, consumeInternalClient: () => undefined }));
vi.mock("@/lib/coordination", () => ({ acquireLock: mocks.acquireLock, releaseLock: mocks.releaseLock }));
vi.mock("@/lib/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/env")>();
  return { ...actual, env: { ...actual.env, jevKey: undefined } };
});
/** MOCK gateway dependencies: a scripted chat model and search provider, so no provider is called. */
vi.mock("@/lib/research/gateway-deps", async () => {
  const actual = await vi.importActual<typeof import("@/lib/research/gateway-deps")>("@/lib/research/gateway-deps");
  return { ...actual, gatewayResearchDeps: mocks.gatewayResearchDeps };
});

import { POST } from "./route";

const KEY = { _id: { toString: () => "key-1" }, name: "test", scopes: ["chat", "search"], status: "active" as const };

function scriptedDeps() {
  return {
    chat: vi.fn(async ({ role }: { role: string }) => {
      const content = role === "planner"
        ? JSON.stringify({ objective: "Test", sub_questions: [{ id: "Q1", question: "What is it?" }], queries: ["what is it"] })
        : role === "verifier" ? JSON.stringify({ coverage: [{ id: "Q1", status: "answered", note: "" }], conflicts: [], sufficient: true, next_queries: [] })
        : role === "reviewer" ? JSON.stringify({ verdict: "pass", score: 7, issues: [], follow_up_queries: [] })
        : role === "writer" ? "It is a test answer [1]."
        : JSON.stringify({ relevant: false, facts: [] });
      return { content, resolvedModel: "mock-model", usage: { prompt_tokens: 1, completion_tokens: 1 }, durationMs: 1 };
    }),
    search: vi.fn(async () => ({ results: [{ title: "t", url: "https://example.test/a", publishedDate: null, highlights: ["x"] }], credits: 1, costUsd: null, durationMs: 1 })),
    read: vi.fn(async () => []),
    now: Date.now,
  };
}

function request(payload: unknown, headers: Record<string, string> = {}) {
  return new Request("https://freerouter.test/v1/research", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
}

describe("POST /v1/research", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: KEY });
    mocks.acquireLock.mockResolvedValue(true);
    mocks.releaseLock.mockResolvedValue(true);
    mocks.gatewayResearchDeps.mockImplementation(() => scriptedDeps());
  });

  it("rejects an unknown field with unsupported_parameter before any provider call", async () => {
    const response = await POST(request({ query: "x", model: "fr-quality" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "unsupported_parameter", param: "model" } });
    expect(mocks.authenticateClient).not.toHaveBeenCalled();
  });

  it("returns 401 for an unknown key", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ error: "invalid_api_key" });
    const response = await POST(request({ query: "x" }));
    expect(response.status).toBe(401);
  });

  it("returns 403 when the key lacks the chat scope, since research calls chat models", async () => {
    mocks.authenticateClient.mockResolvedValueOnce({ key: { ...KEY, scopes: ["search"] } });
    const response = await POST(request({ query: "x" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "insufficient_scope" } });
  });

  it("allows one run per key at a time", async () => {
    mocks.acquireLock.mockResolvedValueOnce(false);
    const response = await POST(request({ query: "x" }));
    expect(response.status).toBe(429);
    expect(mocks.gatewayResearchDeps).not.toHaveBeenCalled();
  });

  it("returns a structured report with cited sources, usage and the decision path, then releases the lock", async () => {
    const response = await POST(request({ query: "What is it?", depth: "quick", max_sources: 5 }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toMatch(/^fr_/);
    const body = await response.json();
    expect(body).toMatchObject({ object: "research", query: "What is it?", depth: "quick", report: expect.stringContaining("[1]") });
    expect(body.usage.llm_calls).toBeGreaterThan(0);
    expect(body.decisions).toEqual([]);
    expect(Array.isArray(body.sources)).toBe(true);
    expect(mocks.releaseLock).toHaveBeenCalledTimes(1);
    expect(mocks.gatewayResearchDeps).toHaveBeenCalledWith(expect.objectContaining({ key: KEY }));
  });

  it("streams progress and a final result event when stream is true", async () => {
    const response = await POST(request({ query: "What is it?", depth: "quick", stream: true }));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain("event: plan");
    expect(text).toContain("event: result");
    expect(text).not.toContain("event: failure");
  });

  it("returns 503 research_failed when no model answers the planner", async () => {
    mocks.gatewayResearchDeps.mockImplementationOnce(() => ({ ...scriptedDeps(), chat: vi.fn(async () => { throw new Error("upstream down"); }) }));
    const response = await POST(request({ query: "What is it?", depth: "quick" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "research_failed" } });
    expect(mocks.releaseLock).toHaveBeenCalledTimes(1);
  });
});
