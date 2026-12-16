import { describe, expect, it } from "vitest";
import type { Coverage } from "@/lib/research/agent";
import { deterministicOrchestrator, jevOrchestrator, readPredicateProbability, type SufficiencyInput } from "@/lib/research/orchestrator";

const input = (coverage: Coverage[]): SufficiencyInput => ({ question: "q", round: 1, coverage, noteCount: 3, sourceCount: 4, notesBlock: "[1] (Q1) fact" });

describe("readPredicateProbability", () => {
  it("accepts exactly one predicate probability in [0, 1]", () => {
    expect(readPredicateProbability({ answers: [{ type: "predicate", name: "sufficient", probability: 0.85 }] })).toBe(0.85);
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: 0 }] })).toBe(0);
  });

  it("rejects anything that would drive a decision from a malformed answer", () => {
    expect(readPredicateProbability(null)).toBeNull();
    expect(readPredicateProbability({ answers: [] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: 1.4 }] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: "0.9" }] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: NaN }] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "choice", probability: 0.9 }] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "predicate", name: "other", probability: 0.9 }] })).toBeNull();
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: 0.9 }, { type: "predicate", probability: 0.1 }] })).toBeNull();
  });
});

describe("deterministicOrchestrator", () => {
  it("is sufficient only when every sub-question is answered, and says why", async () => {
    expect(await deterministicOrchestrator.decideSufficiency(input([{ id: "Q1", status: "answered", note: "" }]))).toEqual({ source: "deterministic", sufficient: true, probability: null, reason: "Every sub-question is answered" });
    const partial = await deterministicOrchestrator.decideSufficiency(input([{ id: "Q1", status: "answered", note: "" }, { id: "Q2", status: "partial", note: "" }]));
    expect(partial).toMatchObject({ sufficient: false, reason: "1 sub-question not fully answered" });
  });
});

describe("jevOrchestrator", () => {
  it("sends one predicate question with the notes as input, and treats the probability threshold as the stop rule", async () => {
    const seen: unknown[] = [];
    const jev = jevOrchestrator(async (body) => { seen.push(body); return { ok: true, body: { answers: [{ type: "predicate", name: "sufficient", probability: 0.9 }] } }; });
    const decision = await jev.decideSufficiency(input([{ id: "Q1", status: "answered", note: "" }]));
    expect(decision).toMatchObject({ source: "jev", sufficient: true, probability: 0.9 });
    expect(seen[0]).toMatchObject({ model: "jev/jev-latest", questions: [{ type: "predicate", name: "sufficient" }] });
    expect(String((seen[0] as { input: string }).input)).toContain("[1] (Q1) fact");
  });

  it("returns a veto when the probability is below the threshold", async () => {
    const jev = jevOrchestrator(async () => ({ ok: true, body: { answers: [{ type: "predicate", probability: 0.5 }] } }));
    expect(await jev.decideSufficiency(input([]))).toMatchObject({ sufficient: false, probability: 0.5 });
  });

  it("returns null, so the caller keeps the verifier's verdict, when the call fails or the answer is malformed", async () => {
    expect(await jevOrchestrator(async () => ({ ok: false, body: null })).decideSufficiency(input([]))).toBeNull();
    expect(await jevOrchestrator(async () => ({ ok: true, body: { answers: [{ type: "predicate", probability: 7 }] } })).decideSufficiency(input([]))).toBeNull();
  });
});
