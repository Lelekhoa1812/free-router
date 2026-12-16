import { loadEnvConfig } from "@next/env";
import { describe, expect, it } from "vitest";
import type { SufficiencyInput } from "@/lib/research/orchestrator";

// Load the local environment before the flag below and before any dynamic import of the env module.
loadEnvConfig(process.cwd());

/**
 * Opt-in live check of the Jev stop gate. Runs only with FREEROUTER_LIVE_JEV=1 and the Jev key in the local
 * environment. It calls TypeSafe directly (no client key, no database), at most six calls per run, each with a
 * 30 s timeout. The key is never printed.
 */
const live = process.env.FREEROUTER_LIVE_JEV === "1" && Boolean(process.env.JEV_TYPESAFE_API_KEY);
const MAX_CALLS = 6;

const sufficient: SufficiencyInput = {
  question: "What is the boiling point of water at sea level in Celsius?",
  round: 1,
  coverage: [{ id: "Q1", status: "answered", note: "" }],
  noteCount: 2,
  sourceCount: 2,
  notesBlock: "[1] (Q1) Water boils at 100 degrees Celsius at standard atmospheric pressure. [2] (Q1) At sea level, water boils at 100 °C.",
};
const insufficient: SufficiencyInput = {
  question: "What are the long-term health effects of a specific new drug trial published in 2026?",
  round: 1,
  coverage: [{ id: "Q1", status: "missing", note: "" }],
  noteCount: 0,
  sourceCount: 3,
  notesBlock: "(no notes yet)",
};

describe.skipIf(!live)("Jev stop gate, live (opt-in)", () => {
  it(`rates sufficiency with at most ${MAX_CALLS} bounded Jev calls`, async () => {
    const { callSystemOne, decisionToSystemOne, systemOneToDecision } = await import("@/lib/jev");
    const { jevOrchestrator, readPredicateProbability } = await import("@/lib/research/orchestrator");
    let calls = 0;
    const outcomes: { case: string; ok: boolean; probability: number | null; status: string }[] = [];
    const jev = jevOrchestrator(async (body) => {
      if (calls >= MAX_CALLS) throw new Error("live call cap reached");
      calls += 1;
      const { wire, maps, model } = decisionToSystemOne(body);
      const upstream = await callSystemOne(wire, undefined, 30_000);
      if (!upstream.ok) return { ok: false, body: null };
      const native = await upstream.json().catch(() => null);
      if (!native) return { ok: false, body: null };
      return { ok: true, body: systemOneToDecision(native, maps, model) };
    });
    for (const [label, input] of [["sufficient", sufficient], ["insufficient", insufficient]] as const) {
      const decision = await jev.decideSufficiency(input);
      outcomes.push({ case: label, ok: decision !== null, probability: decision?.probability ?? null, status: decision ? decision.source : "null" });
    }
    console.log(JSON.stringify({ jevLiveCalls: calls, outcomes }));
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(MAX_CALLS);
    const answered = outcomes.filter((item) => item.ok);
    expect(answered.length).toBeGreaterThan(0);
    for (const item of answered) expect(item.probability).toBeGreaterThanOrEqual(0);
    expect(readPredicateProbability({ answers: [{ type: "predicate", probability: 0.5 }] })).toBe(0.5);
  }, 120_000);
});
