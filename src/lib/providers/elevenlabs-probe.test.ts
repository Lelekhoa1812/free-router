import { afterEach, describe, expect, it, vi } from "vitest";
import { probeProviderCredential } from "./credentials";

afterEach(() => vi.restoreAllMocks());

describe("ElevenLabs credential probe", () => {
  it("checks the subscription endpoint with the xi-api-key header", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const result = await probeProviderCredential("elevenlabs", "xi-test-secret");
    expect(result).toEqual({ status: 200, ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.elevenlabs.io/v1/user/subscription");
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("xi-test-secret");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });
});
