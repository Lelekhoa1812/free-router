import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ dispatchProviderRequest: vi.fn() }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));

import { OPENROUTER_DECISION_MODELS } from "@/lib/models/decision-catalog";
import { callOpenRouterDecision, isOpenRouterDecisionModel, openRouterDecisionError, OPENROUTER_DECISION_BACKEND, runOpenRouterDecision } from "./decision-routing";
import { decisionToSystemOne, systemOneToDecision } from "./jev";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

const request = {
  model: "perplexity/pplx-decider-v1.3:free",
  input: "Checkout shows a blank screen after Pay.",
  questions: [
    { type: "predicate", name: "is_bug", instructions: "Is this a software defect?" },
    { type: "choice", name: "team", instructions: "Which team?", choices: [{ value: "billing" }, { value: "account" }] },
  ],
};

const upstreamAnswer = {
  model: "perplexity/pplx-decider-v1.3-20261112",
  answers: {
    q0: { type: "noul", noul: 0.99 },
    q1: { type: "choice", choice: "o0", probabilities: { o0: 0.98, o1: 0.02 }, confidence: 0.97 },
  },
  usage: { input_tokens: 40, output_tokens: 6 },
};

describe("OpenRouter decision backend", () => {
  it("accepts only ready :free slugs and maps the wire model unchanged", () => {
    expect(isOpenRouterDecisionModel("perplexity/pplx-decider-v1.3:free")).toBe(true);
    expect(isOpenRouterDecisionModel("perplexity/pplx-decider-v1.3")).toBe(false);
    expect(isOpenRouterDecisionModel("jev/jev-latest")).toBe(false);
    const { wire, model } = decisionToSystemOne(request, OPENROUTER_DECISION_BACKEND);
    expect(wire.model).toBe("perplexity/pplx-decider-v1.3:free");
    expect(model).toBe("perplexity/pplx-decider-v1.3:free");
  });

  it("rejects a paid slug before anything reaches OpenRouter", () => {
    expect(() => decisionToSystemOne({ ...request, model: "perplexity/pplx-decider-v1.3" }, OPENROUTER_DECISION_BACKEND)).toThrow(/OpenRouter decision model/);
  });

  it("maps typed answers back to the OpenAI Decisions shape and names the requested model", () => {
    const { maps } = decisionToSystemOne(request, OPENROUTER_DECISION_BACKEND);
    const result = systemOneToDecision(upstreamAnswer, maps, "perplexity/pplx-decider-v1.3:free", OPENROUTER_DECISION_BACKEND);
    expect(result.model).toBe("perplexity/pplx-decider-v1.3:free");
    expect(result.answers).toEqual([
      { type: "predicate", name: "is_bug", probability: 0.99 },
      { type: "choice", name: "team", choice: "billing", probabilities: [{ value: "billing", probability: 0.98 }, { value: "account", probability: 0.02 }], confidence: 0.97 },
    ]);
    expect(result.usage).toMatchObject({ input_tokens: 40, output_tokens: 6, total_tokens: 46 });
  });

  it("keeps every ready model on a :free slug", () => {
    for (const model of OPENROUTER_DECISION_MODELS.filter((item) => item.status === "ready")) expect(model.id).toMatch(/:free$/);
  });
});

describe("openRouterDecisionError", () => {
  it.each([
    [402, "{}", "quota", 402],
    [401, "{}", "auth", 401],
    [403, "{}", "auth", 401],
    [429, "{}", "rate_limited", 429],
    [404, "{}", "not_found", 400],
    [500, "", "upstream_unavailable", 503],
    [400, JSON.stringify({ error: { message: "bad state" } }), "invalid_request", 400],
  ])("maps HTTP %i to %s", (status, body, code, mapped) => {
    const error = openRouterDecisionError(status, body, "5");
    expect(error.code).toBe(code);
    expect(error.status).toBe(mapped);
  });
});

describe("callOpenRouterDecision", () => {
  it("posts the wire body with a Bearer key and returns the parsed answer", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(upstreamAnswer), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const value = await callOpenRouterDecision({ secret: "sk-or-test" }, { model: "perplexity/pplx-decider-v1.3:free", state: "x", questions: {} }, new AbortController().signal);
    expect(value).toEqual(upstreamAnswer);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-or-test");
  });

  it("classifies an upstream failure instead of returning a partial answer", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Insufficient credits" } }), { status: 402 })) as unknown as typeof fetch;
    await expect(callOpenRouterDecision({ secret: "k" }, {}, new AbortController().signal)).rejects.toMatchObject({ status: 402, code: "quota" });
  });
});

describe("runOpenRouterDecision", () => {
  beforeEach(() => mocks.dispatchProviderRequest.mockReset());

  it("dispatches on the OpenRouter pool and returns the mapped decision with the slot header", async () => {
    mocks.dispatchProviderRequest.mockImplementationOnce(async (input: { protocol: string; model: { provider: string; upstream: string }; call: (c: unknown, s: AbortSignal) => unknown }) => {
      expect(input.protocol).toBe("decisions.openrouter");
      expect(input.model).toEqual({ id: "perplexity/pplx-decider-v1.3:free", provider: "openrouter", upstream: "perplexity/pplx-decider-v1.3:free" });
      return { ok: true, value: upstreamAnswer, credential: { slot: 3 }, release: vi.fn(async () => undefined) };
    });
    const response = await runOpenRouterDecision({ requestId: "fr_1", clientId: "client-1", body: request });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-account-slot")).toBe("3");
    expect(await response.json()).toMatchObject({ model: "perplexity/pplx-decider-v1.3:free", answers: [{ type: "predicate" }, { type: "choice", choice: "billing" }] });
  });

  it("returns a dispatch failure unchanged and rejects an invalid request before dispatch", async () => {
    mocks.dispatchProviderRequest.mockResolvedValueOnce({ ok: false, response: new Response("busy", { status: 429 }) });
    expect((await runOpenRouterDecision({ requestId: "fr_2", clientId: "c", body: request })).status).toBe(429);
    const bad = await runOpenRouterDecision({ requestId: "fr_3", clientId: "c", body: { ...request, model: "perplexity/pplx-decider-v1.3" } });
    expect(bad.status).toBe(400);
    expect(mocks.dispatchProviderRequest).toHaveBeenCalledTimes(1);
  });
});
