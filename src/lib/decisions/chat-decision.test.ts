import { describe, expect, it, vi } from "vitest";
import { chatAnswersToNative, decisionSchema, runChatDecision, CHAT_DECISION_BACKEND, isChatDecisionModel } from "@/lib/decisions/chat-decision";
import { chatDeciderModels, CHAT_DECIDER_ALIAS, CHAT_DECIDER_EXCLUDED } from "@/lib/decisions/chat-decider-models";

const questions = {
  q0: { type: "noul" as const, instructions: "Is this a defect?" },
  q1: { type: "choice" as const, instructions: "Which team?", criteria: { o0: "Payments", o1: "Search" } },
  q2: { type: "score" as const, instructions: "How urgent?", criteria: ["Low", "Medium", "High"] },
};

describe("chat decider models", () => {
  it("uses only ready models that passed the strict schema probe", () => {
    const models = chatDeciderModels();
    expect(models.length).toBeGreaterThan(3);
    for (const model of models) expect(model.status === "ready" && model.text === "passed" && model.schema === "passed").toBe(true);
    for (const id of Object.keys(CHAT_DECIDER_EXCLUDED)) expect(models.map((model) => model.id)).not.toContain(id);
    expect(isChatDecisionModel(CHAT_DECIDER_ALIAS)).toBe(true);
    expect(isChatDecisionModel("jev/jev-latest")).toBe(false);
    expect(isChatDecisionModel("perplexity/pplx-decider-v1.3:free")).toBe(false);
  });
});

describe("decisionSchema", () => {
  it("asks for a probability for every option and level", () => {
    const schema = decisionSchema(questions) as any;
    const answers = schema.properties.answers;
    expect(answers.required).toEqual(["q0", "q1", "q2"]);
    expect(answers.properties.q1.properties.probabilities.required).toEqual(["o0", "o1"]);
    expect(answers.properties.q2.properties.probabilities.required).toEqual(["l0", "l1", "l2"]);
    expect(answers.properties.q0.additionalProperties).toBe(false);
  });
});

describe("chatAnswersToNative", () => {
  it("normalises probabilities and derives the choice and score from them", () => {
    const native = chatAnswersToNative({ answers: { q0: { noul: 1.4 }, q1: { probabilities: { o0: 3, o1: 1 }, confidence: 0.8 }, q2: { probabilities: { l0: 0, l1: 0, l2: 0 }, confidence: -1 } } }, questions) as any;
    expect(native.q0).toEqual({ type: "noul", noul: 1 });
    expect(native.q1).toMatchObject({ type: "choice", choice: "o0", probabilities: { o0: 0.75, o1: 0.25 }, confidence: 0.8 });
    expect(native.q2.score).toBeCloseTo(1);
    expect(native.q2.probabilities).toEqual({ "0": 1 / 3, "1": 1 / 3, "2": 1 / 3 });
    expect(native.q2.confidence).toBe(0);
  });

  it("fails when a question is not answered", () => {
    expect(() => chatAnswersToNative({ answers: { q0: { noul: 0.2 } } }, questions)).toThrow(/q1/);
  });
});

describe("runChatDecision", () => {
  const body = { model: CHAT_DECIDER_ALIAS, input: "Checkout returns 500 after payment.", questions: [
    { type: "predicate", name: "is_bug", instructions: "Is this a defect?" },
    { type: "choice", name: "team", instructions: "Which team owns it?", choices: [{ value: "payments", description: "Payments" }, { value: "search", description: "Search" }] },
  ] };

  it("returns OpenAI Decisions answers from the chat model's JSON", async () => {
    const call = vi.fn(async () => ({ status: 200, headers: new Headers({ "x-freerouter-resolved-model": "google/gemini-3.5-flash-lite" }), body: { choices: [{ message: { content: JSON.stringify({ answers: { q0: { type: "noul", noul: 0.9 }, q1: { type: "choice", probabilities: { o0: 0.8, o1: 0.2 }, confidence: 0.7 } } }) } }], usage: { prompt_tokens: 120, completion_tokens: 40 } } }));
    const response = await runChatDecision({ requestId: "fr_test", body, call });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-freerouter-resolved-model")).toBe("google/gemini-3.5-flash-lite");
    const result = await response.json();
    expect(result).toMatchObject({ model: CHAT_DECIDER_ALIAS, answers: [{ type: "predicate", name: "is_bug", probability: 0.9 }, { type: "choice", name: "team", choice: "payments" }] });
    const sent = (call.mock.calls[0] as any[])[0];
    expect(sent.model).toBe(CHAT_DECIDER_ALIAS);
    expect(sent.user).toMatch(/Checkout returns 500/);
  });

  it("passes an upstream failure through and reports an unusable answer as 502", async () => {
    const failed = await runChatDecision({ requestId: "fr_test", body, call: async () => ({ status: 503, headers: new Headers(), body: { error: { code: "no_capacity" } } }) });
    expect(failed.status).toBe(503);
    const garbled = await runChatDecision({ requestId: "fr_test", body, call: async () => ({ status: 200, headers: new Headers(), body: { choices: [{ message: { content: "not json" } }] } }) });
    expect(garbled.status).toBe(502);
  });

  it("rejects invalid requests and too many questions before any call", async () => {
    const call = vi.fn();
    expect((await runChatDecision({ requestId: "fr_test", body: { model: CHAT_DECIDER_ALIAS, input: "x", questions: [] }, call })).status).toBe(400);
    const many = Array.from({ length: 41 }, (_, i) => ({ type: "predicate", instructions: `Q${i}?` }));
    expect((await runChatDecision({ requestId: "fr_test", body: { model: CHAT_DECIDER_ALIAS, input: "x", questions: many }, call })).status).toBe(400);
    expect(call).not.toHaveBeenCalled();
  });

  it("names the backend for responses", () => {
    expect(CHAT_DECISION_BACKEND.responseModel({}, "google/gemini-3.6-flash")).toBe("google/gemini-3.6-flash");
  });
});
