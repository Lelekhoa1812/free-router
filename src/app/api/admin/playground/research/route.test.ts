import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn(), runResearch: vi.fn(), gatewayResearchDeps: vi.fn(() => ({ marker: "deps" })), acquireLock: vi.fn(), releaseLock: vi.fn(), flagLockHolderToStop: vi.fn(), stopRequested: vi.fn(async () => false) }));
vi.mock("@/lib/coordination", () => ({ acquireLock: mocks.acquireLock, releaseLock: mocks.releaseLock, flagLockHolderToStop: mocks.flagLockHolderToStop, stopRequested: mocks.stopRequested }));
vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/research/agent", async () => ({ ...await vi.importActual<any>("@/lib/research/agent"), runResearch: mocks.runResearch }));
vi.mock("@/lib/research/gateway-deps", () => ({ gatewayResearchDeps: mocks.gatewayResearchDeps }));

import { DELETE, POST } from "./route";

const body = { question: "Which runtime?", search_models: ["exa/search"], models: { writer: "fr-quality" } };
function request(payload: unknown = body, headers: Record<string, string> = {}) {
  return new Request("https://freerouter.test/api/admin/playground/research", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
}

describe("POST /api/admin/playground/research", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ email: "owner@example.test" });
    mocks.acquireLock.mockResolvedValue(true);
    mocks.releaseLock.mockResolvedValue(undefined);
    mocks.runResearch.mockImplementation(async (_settings: unknown, _deps: unknown, emit: (event: any) => void) => {
      emit({ type: "phase", phase: "plan", message: "Planning" });
      const final = { type: "final", report: "Answer [1].", sources: [], notes: [], coverage: [], review: null, metrics: {}, stopReason: "Rounds used up" };
      emit(final);
      return final;
    });
  });

  it("requires an admin session and a same-origin request", async () => {
    mocks.getAdminSession.mockResolvedValueOnce(null);
    expect((await POST(request())).status).toBe(401);
    expect((await POST(request(body, { origin: "https://evil.example" }))).status).toBe(403);
    expect(mocks.runResearch).not.toHaveBeenCalled();
  });

  it("refuses an invalid body before starting a run", async () => {
    const response = await POST(request({ question: "", search_models: ["exa/search"] }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { param: "question" } });
    expect(mocks.runResearch).not.toHaveBeenCalled();
  });

  it("streams the agent's events, resolving auto roles into model chains", async () => {
    const response = await POST(request());
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain("event: status");
    expect(text).toContain("event: phase");
    expect(text).toContain("event: final");
    const settings = mocks.runResearch.mock.calls[0][0];
    expect(settings.models.writer).toBe("fr-quality");
    expect(Array.isArray(settings.models.planner)).toBe(true);
    expect(settings.deadlineAt - Date.now()).toBeLessThanOrEqual(285_000);
    expect(mocks.gatewayResearchDeps).toHaveBeenCalledWith(expect.objectContaining({ origin: "https://freerouter.test" }));
  });

  it("allows one run at a time and releases the lock when the run ends", async () => {
    mocks.acquireLock.mockResolvedValueOnce(false);
    const busy = await POST(request());
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ error: { code: "research_in_progress" } });
    expect(mocks.runResearch).not.toHaveBeenCalled();
    await (await POST(request())).text();
    const [, owner] = mocks.acquireLock.mock.calls[1];
    expect(mocks.releaseLock).toHaveBeenCalledWith("fr:v1:research:lock", owner);
  });

  it("stops a run whose stop flag is set, checked on the heartbeat, and releases the lock", async () => {
    vi.useFakeTimers();
    try {
      let sawAbort = false;
      mocks.runResearch.mockImplementation(async (_s: unknown, _d: unknown, _emit: unknown, signal: AbortSignal) => {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => { sawAbort = true; resolve(); }, { once: true }));
      });
      mocks.stopRequested.mockResolvedValue(true);
      const response = await POST(request());
      const text = response.text();
      await vi.advanceTimersByTimeAsync(10_000);
      await text;
      expect(sawAbort).toBe(true);
      expect(mocks.stopRequested).toHaveBeenCalledWith("fr:v1:research:lock", expect.stringMatching(/^fr_/));
      expect(mocks.releaseLock).toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("DELETE flags the run in progress to stop, for admins on the same origin only", async () => {
    const del = (headers: Record<string, string> = {}) => new Request("https://freerouter.test/api/admin/playground/research", { method: "DELETE", headers });
    mocks.flagLockHolderToStop.mockResolvedValue("fr_running");
    expect(await (await DELETE(del())).json()).toEqual({ stopped: "fr_running" });
    expect((await DELETE(del({ origin: "https://evil.example" }))).status).toBe(403);
    mocks.getAdminSession.mockResolvedValueOnce(null);
    expect((await DELETE(del())).status).toBe(401);
    mocks.flagLockHolderToStop.mockRejectedValueOnce(new Error("down"));
    expect((await DELETE(del())).status).toBe(503);
  });

  it("refuses to start when the lock store is unreachable", async () => {
    mocks.acquireLock.mockRejectedValueOnce(new Error("redis down"));
    expect((await POST(request())).status).toBe(503);
  });

  it("reports a run that throws as a failure event", async () => {
    mocks.runResearch.mockRejectedValueOnce(new Error("boom"));
    const text = await (await POST(request())).text();
    expect(text).toContain("event: failure");
    expect(text).toContain("boom");
  });
});
