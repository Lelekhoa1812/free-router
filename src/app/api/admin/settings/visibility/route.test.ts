import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAdminSession: vi.fn() }));
vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));

import { GET } from "./route";
import { DEFAULT_DASHBOARD_VISIBILITY } from "@/lib/dashboard-visibility";

describe("admin dashboard visibility", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.getAdminSession.mockResolvedValue({ actor: "admin" }); });
  afterEach(() => vi.unstubAllEnvs());

  it("requires an admin session", async () => {
    mocks.getAdminSession.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });

  it("returns the defaults when the variables are unset", async () => {
    vi.stubEnv("DASHBOARD_HIDDEN_PROVIDERS", undefined as unknown as string);
    vi.stubEnv("DASHBOARD_HIDDEN_MODELS", undefined as unknown as string);
    expect(await (await GET()).json()).toMatchObject({ ...DEFAULT_DASHBOARD_VISIBILITY, source: { providers: "default", models: "default" }, variables: { providers: "DASHBOARD_HIDDEN_PROVIDERS", models: "DASHBOARD_HIDDEN_MODELS" } });
  });

  it("returns the lists from the variables", async () => {
    vi.stubEnv("DASHBOARD_HIDDEN_PROVIDERS", "azure");
    vi.stubEnv("DASHBOARD_HIDDEN_MODELS", "none");
    expect(await (await GET()).json()).toMatchObject({ providers: ["azure"], models: [], source: { providers: "env", models: "env" } });
  });
});
