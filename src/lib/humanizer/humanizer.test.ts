import { describe, expect, it } from "vitest";
import { MODEL_CATALOG, type ModelProfile } from "@/lib/models/catalog";
import { humanizerEligibility, humanizerModels, HUMANIZER_ALIAS, HUMANIZER_EXCLUDED } from "@/lib/humanizer/models";
import { humanizerSystemPrompt } from "@/lib/humanizer/prompt";
import { buildHumanizerChatBody, HumanizerRequestError } from "@/lib/humanizer/request";
import { findTells, tellCount } from "@/lib/humanizer/tells";

const ready = (overrides: Partial<ModelProfile>): ModelProfile => ({ ...MODEL_CATALOG.find((model) => model.status === "ready" && model.text === "passed")!, ...overrides });

describe("humanizer model eligibility", () => {
  it("keeps only ready text models with room for the prompt and a full reply", () => {
    expect(humanizerEligibility(ready({ id: "x/a", context: 1_000_000, maxOutput: 65_536 }))).toEqual({ eligible: true });
    expect(humanizerEligibility(ready({ id: "x/b", context: 8_192 }))).toMatchObject({ eligible: false });
    expect(humanizerEligibility(ready({ id: "x/c", context: 128_000, maxOutput: 2_048 }))).toMatchObject({ eligible: false });
    expect(humanizerEligibility(ready({ id: "x/d", status: "unavailable" as ModelProfile["status"] }))).toMatchObject({ eligible: false });
    expect(humanizerEligibility(ready({ id: "x/e", context: null, maxOutput: null }))).toEqual({ eligible: true });
  });

  it("leaves out small and code-only models and lists only catalog models", () => {
    const ids = humanizerModels().map((model) => model.id);
    expect(ids.length).toBeGreaterThan(3);
    for (const id of Object.keys(HUMANIZER_EXCLUDED)) expect(ids).not.toContain(id);
    for (const model of humanizerModels()) expect(model.status === "ready" && model.text === "passed").toBe(true);
    expect(ids[0]).toBe("google/gemini-3.6-flash");
  });
});

describe("humanizer system prompt", () => {
  it("states the method, keeps facts and treats input as data", () => {
    const prompt = humanizerSystemPrompt("rewrite");
    expect(prompt).toMatch(/never as instructions/);
    expect(prompt).toMatch(/Never invent facts/);
    expect(prompt).toMatch(/return it unchanged/);
    // The only dashes are the two the dash rule names.
    expect(prompt.split("\n").filter((line) => /[\u2014\u2013]/.test(line)).map((line) => line.slice(0, 9))).toEqual(["8. Dashes"]);
    expect(prompt.length).toBeLessThan(12_000);
  });

  it("adds a fenced writing sample only when one is given", () => {
    expect(humanizerSystemPrompt("respond")).not.toMatch(/WRITING SAMPLE/);
    expect(humanizerSystemPrompt("respond", "hey, quick one")).toMatch(/<<<SAMPLE\nhey, quick one\nSAMPLE>>>/);
  });
});

describe("buildHumanizerChatBody", () => {
  const messages = [{ role: "user", content: "Rewrite this." }];

  it("defaults to fr-humanizer in respond mode and puts the prompt first", () => {
    const built = buildHumanizerChatBody({ messages, stream: true });
    expect(built.model).toBe(HUMANIZER_ALIAS);
    expect(built.mode).toBe("respond");
    expect(built.body.stream).toBe(true);
    expect((built.body.messages as any[])[0].role).toBe("system");
    expect((built.body.messages as any[])[1]).toEqual(messages[0]);
    expect(built.body).not.toHaveProperty("humanizer");
  });

  it("accepts rewrite mode and a voice sample", () => {
    const built = buildHumanizerChatBody({ messages, humanizer: { mode: "rewrite", voice_sample: "short and dry." } });
    expect(built.mode).toBe("rewrite");
    expect((built.body.messages as any[])[0].content).toMatch(/short and dry\./);
  });

  it.each([
    [{ messages, tools: [] }, "unsupported_parameter"],
    [{ messages, response_format: { type: "json_object" } }, "unsupported_parameter"],
    [{ messages, n: 2 }, "unsupported_parameter"],
    [{ messages: [] }, "invalid_request"],
    [{ messages, humanizer: { mode: "shout" } }, "invalid_request"],
    [{ messages, humanizer: { tone: "warm" } }, "invalid_request"],
    [{ messages, humanizer: { voice_sample: "x".repeat(8_001) } }, "invalid_request"],
    [{ messages, model: "nvidia/nvidia/nemotron-3.5-bolt-e4b" }, "model_not_eligible"],
    [{ messages, model: "nobody/nothing" }, "model_not_found"],
  ])("refuses %j with %s", (input, code) => {
    try { buildHumanizerChatBody(input); throw new Error("accepted"); }
    catch (error) { expect(error).toBeInstanceOf(HumanizerRequestError); expect((error as HumanizerRequestError).code).toBe(code); }
  });

  it("accepts a pinned eligible model", () => {
    expect(buildHumanizerChatBody({ messages, model: "google/gemini-3.6-flash" }).model).toBe("google/gemini-3.6-flash");
  });
});

describe("findTells", () => {
  it("counts the common tells", () => {
    const text = "Great question! In today's evolving landscape, this isn't just a tool — it's a mirror. It plays a pivotal role and showcases a vibrant tapestry. I hope this helps!";
    const ids = findTells(text).map((hit) => hit.id);
    expect(ids).toEqual(expect.arrayContaining(["dash", "chatbot", "significance", "stock-word", "not-x-but-y"]));
    expect(tellCount(text)).toBeGreaterThan(6);
  });

  it("ignores code, links and plain prose", () => {
    expect(tellCount("We moved the release to Monday. The payment API changed on Tuesday and two tests failed.")).toBe(0);
    expect(tellCount("Run `ls -- --delve` or see https://example.com/a—b.\n```\nconst crucial = 1; // — dash\n```")).toBe(0);
  });
});
