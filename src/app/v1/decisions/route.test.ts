import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn(), dispatchProviderRequest: vi.fn(), useDailyBudget: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient, consumeInternalClient: () => undefined }));
vi.mock("@/lib/providers/provider-routing", () => ({ dispatchProviderRequest: mocks.dispatchProviderRequest }));
vi.mock("@/lib/coordination", () => ({ useDailyBudget: mocks.useDailyBudget }));

import { POST } from "./route";

const body = {
  model: "perplexity/pplx-decider-flash-v1.3:free",
  input: "Checkout shows a blank screen.",
  questions: [{ type: "predicate", name: "is_bug", instructions: "Is this a defect?" }],
};

function request(payload: unknown) {
  return new Request("https://freerouter.test/v1/decisions", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: JSON.stringify(payload) });
}

describe("POST /v1/decisions with an OpenRouter decision model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    mocks.useDailyBudget.mockResolvedValue(true);
  });

  it("answers through the OpenRouter pool without spending the Jev daily allowance", async () => {
    mocks.dispatchProviderRequest.mockResolvedValueOnce({
      ok: true,
      value: { model: "perplexity/pplx-decider-flash-v1.3-20261112", answers: { q0: { type: "noul", noul: 0.9 } }, usage: { input_tokens: 10, output_tokens: 2 } },
      credential: { slot: 1 },
      release: vi.fn(async () => undefined),
    });
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ model: "perplexity/pplx-decider-flash-v1.3:free", answers: [{ type: "predicate", name: "is_bug", probability: 0.9 }] });
    expect(mocks.useDailyBudget).not.toHaveBeenCalled();
  });

  it("keeps the Jev path, and its daily allowance, for Jev models", async () => {
    mocks.useDailyBudget.mockResolvedValueOnce(false);
    const response = await POST(request({ ...body, model: "jev/jev-latest" }));
    expect(response.status).toBe(429);
    expect(mocks.useDailyBudget).toHaveBeenCalledWith(expect.stringMatching(/^jev-total:/), 10_000);
    expect(mocks.dispatchProviderRequest).not.toHaveBeenCalled();
  });
});
