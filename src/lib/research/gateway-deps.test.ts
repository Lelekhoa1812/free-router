import { ObjectId } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vitest";

/** MOCK decisions route that never answers, to prove the research run stops waiting on a stalled Jev call. */
const mocks = vi.hoisted(() => ({ decisionsPost: vi.fn(() => new Promise<Response>(() => undefined)) }));
vi.mock("@/app/v1/decisions/route", () => ({ POST: mocks.decisionsPost }));
vi.mock("@/app/v1/chat/completions/route", () => ({ POST: vi.fn() }));

import { DECISION_TIMEOUT_MS, decisionDep } from "@/lib/research/gateway-deps";

const key = { _id: new ObjectId("000000000000000000000001"), name: "t", scopes: ["decisions"], status: "active" as const };

describe("decisionDep", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("returns a failed decision once the bounded wait elapses, instead of waiting for Jev's own 90 s", async () => {
    vi.useFakeTimers();
    const call = decisionDep("https://freerouter.test", key);
    const pending = call({ model: "jev/jev-latest", input: "x", questions: [] });
    await vi.advanceTimersByTimeAsync(DECISION_TIMEOUT_MS + 1);
    await expect(pending).resolves.toEqual({ ok: false, body: null });
    expect(mocks.decisionsPost).toHaveBeenCalledTimes(1);
  });
});
