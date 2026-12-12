import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAdminSession: vi.fn(),
  getProviderCredentials: vi.fn(),
  getDb: vi.fn(),
  checkAdmission: vi.fn(),
  releaseAdmission: vi.fn(),
  cursor: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ getAdminSession: mocks.getAdminSession }));
vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: mocks.getProviderCredentials }));
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/lib/coordination", () => ({ checkAdmission: mocks.checkAdmission, releaseAdmission: mocks.releaseAdmission, getKv: () => ({ incr: mocks.cursor }) }));

import { POST } from "./route";
import { GET as listModels } from "../models/route";

const originalFetch = globalThis.fetch;

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://freerouter.test/api/admin/playground/audio/speech", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

function collection() {
  return { find: vi.fn(() => ({ toArray: vi.fn().mockResolvedValue([]) })), updateOne: vi.fn().mockResolvedValue({}), insertOne: vi.fn().mockResolvedValue({}) };
}

describe("admin audio playground", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAdminSession.mockResolvedValue({ email: "owner@example.test" });
    mocks.getProviderCredentials.mockResolvedValue([{ provider: "fish", label: "Fish 1", slot: 1, secret: "fish-secret", fingerprint: "fp1" }]);
    mocks.getDb.mockResolvedValue({ collection: vi.fn(() => collection()) });
    mocks.checkAdmission.mockResolvedValue({ allowed: true });
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.cursor.mockResolvedValue(0);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("requires an admin session and a same-origin request before calling Fish", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    mocks.getAdminSession.mockResolvedValueOnce(null);
    expect((await POST(request({ model: "fish/s3-pro-free", input: "Hi" }))).status).toBe(401);
    expect((await POST(request({ model: "fish/s3-pro-free", input: "Hi" }, { origin: "https://evil.example" }))).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams speech through the admission-controlled dispatcher under the playground identity", async () => {
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([9, 9]), { status: 200, headers: { "content-type": "audio/mpeg" } })) as unknown as typeof fetch;
    const response = await POST(request({ model: "fish/s3-pro-free", input: "Playground check.", response_format: "mp3" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("x-freerouter-account-slot")).toBe("1");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([9, 9]));
    expect(mocks.checkAdmission.mock.calls[0][0]).toContain("client:admin-playground");
  });

  it("rejects aliases and invalid bodies with the same rules as the public route", async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    expect((await POST(request({ model: "fr-auto", input: "Hi" }))).status).toBe(404);
    expect((await POST(request({ model: "fish/s3-pro", input: "Hi", response_format: "aac" }))).status).toBe(400);
  });

  it("lists enabled speech and transcription models with their kind", async () => {
    const response = await listModels();
    const body = await response.json();
    expect(body.data.map((item: { id: string; kind: string }) => `${item.kind}:${item.id}`)).toEqual([
      "speech:fish/s3-pro-free",
      "speech:fish/s3-pro",
      "speech:elevenlabs/eleven_v3",
      "speech:elevenlabs/eleven_flash_v2_5",
      "transcription:fish/transcribe-2-pro",
      "transcription:elevenlabs/scribe_v2",
    ]);
  });
});
