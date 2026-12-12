import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createAdminSession: vi.fn(), adminCookieName: "fr_admin", adminCookieOptions: vi.fn(() => ({ httpOnly: true, secure: false, sameSite: "strict", path: "/", maxAge: 43200 })),
  adminLoginRequiresEmail: vi.fn(), validAdminPassword: vi.fn(), normalizeAdminEmail: vi.fn((email: string) => email.trim().toLowerCase()), validAdminEmail: vi.fn(() => true),
  loginEmailAllowed: vi.fn(), failedEmailLogin: vi.fn(), clearEmailLoginFailures: vi.fn(),
  beginLoginAttempt: vi.fn(), clearLoginFailures: vi.fn(),
}));
vi.mock("@/lib/auth/admin", () => ({ createAdminSession: mocks.createAdminSession, adminCookieName: mocks.adminCookieName, adminCookieOptions: mocks.adminCookieOptions }));
vi.mock("@/lib/auth/access", () => ({ adminLoginRequiresEmail: mocks.adminLoginRequiresEmail, validAdminPassword: mocks.validAdminPassword, normalizeAdminEmail: mocks.normalizeAdminEmail, validAdminEmail: mocks.validAdminEmail, loginEmailAllowed: mocks.loginEmailAllowed, failedEmailLogin: mocks.failedEmailLogin, clearEmailLoginFailures: mocks.clearEmailLoginFailures }));
vi.mock("@/lib/coordination", () => ({ beginLoginAttempt: mocks.beginLoginAttempt, clearLoginFailures: mocks.clearLoginFailures }));

import { POST } from "./route";
function request(email: string | undefined, password: string) { return new NextRequest("https://freerouter.test/api/auth/login", { method: "POST", headers: { origin: "https://freerouter.test", "content-type": "application/json", "x-real-ip": "192.0.2.9" }, body: JSON.stringify({ ...(email === undefined ? {} : { email }), password }) }); }

describe("POST /api/auth/login", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminSession.mockResolvedValue("signed-session");
    mocks.adminLoginRequiresEmail.mockResolvedValue(true);
    mocks.beginLoginAttempt.mockResolvedValue(true);
    mocks.loginEmailAllowed.mockResolvedValue(true);
    mocks.validAdminPassword.mockResolvedValue(true);

    mocks.failedEmailLogin.mockResolvedValue(1);
    mocks.clearLoginFailures.mockResolvedValue(undefined);
    mocks.clearEmailLoginFailures.mockResolvedValue(undefined);
  });

  it("establishes a session using an allowlisted email and six-digit password", async () => {
    const response = await POST(request(" Admin@Example.com ", "012345"));
    expect(response.status).toBe(200);
    expect(mocks.validAdminPassword).toHaveBeenCalledWith("admin@example.com", "012345");
    expect(mocks.createAdminSession).toHaveBeenCalledWith("admin@example.com");
    expect(response.headers.get("set-cookie")).toContain("fr_admin=signed-session");
    expect(mocks.clearLoginFailures).toHaveBeenCalledWith("192.0.2.9");
    expect(mocks.clearEmailLoginFailures).toHaveBeenCalledWith("admin@example.com");
  });

  it("denies a wrong code and an unknown email without distinguishing them", async () => {
    mocks.validAdminPassword.mockResolvedValue(false);
    const wrong = await POST(request("known@example.com", "999999"));
    const unknown = await POST(request("unknown@example.com", "999999"));
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(mocks.failedEmailLogin).toHaveBeenCalledTimes(2);
    expect(mocks.createAdminSession).not.toHaveBeenCalled();
  });

  it("enforces the combined IP/email throttles before checking the code", async () => {
    mocks.loginEmailAllowed.mockResolvedValue(false);
    const response = await POST(request("admin@example.com", "012345"));
    expect(response.status).toBe(429);
    expect(mocks.validAdminPassword).not.toHaveBeenCalled();
  });

  it("claims the attempt atomically before validating malformed six-digit codes", async () => {
    const response = await POST(request("admin@example.com", "12345"));
    expect(response.status).toBe(401);
    expect(mocks.beginLoginAttempt).toHaveBeenCalledWith("192.0.2.9");
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(mocks.validAdminPassword).not.toHaveBeenCalled();
  });

  it("applies the shared ceiling and advertises the full window when it is exhausted", async () => {
    mocks.beginLoginAttempt.mockResolvedValue(false);
    const response = await POST(request("admin@example.com", "012345"));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("900");
    expect(mocks.validAdminPassword).not.toHaveBeenCalled();
  });

  it("switches to a shared-password-only login when two recipients are registered", async () => {
    mocks.adminLoginRequiresEmail.mockResolvedValue(false);
    const response = await POST(request(undefined, "012345"));
    expect(response.status).toBe(200);
    expect(mocks.validAdminPassword).toHaveBeenCalledWith(null, "012345");
    expect(mocks.createAdminSession).toHaveBeenCalledWith(null);
    expect(mocks.loginEmailAllowed).not.toHaveBeenCalled();
    expect(mocks.clearEmailLoginFailures).not.toHaveBeenCalled();
  });

  it("ignores supplied email when shared-password-only mode is active", async () => {
    mocks.adminLoginRequiresEmail.mockResolvedValue(false);
    const response = await POST(request("not-an-email", "012345"));
    expect(response.status).toBe(200);
    expect(mocks.validAdminPassword).toHaveBeenCalledWith(null, "012345");
  });
});

describe("GET /api/auth/login", () => {
  it("returns only whether the password form needs an email field", async () => {
    mocks.adminLoginRequiresEmail.mockResolvedValue(false);
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ emailRequired: false });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
