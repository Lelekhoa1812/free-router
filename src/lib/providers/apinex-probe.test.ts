import { afterEach, describe, expect, it, vi } from "vitest";
import { probeProviderCredential } from "./credentials";

afterEach(() => vi.restoreAllMocks());

describe("APInex credential probe", () => {
  it("validates a key against the OpenAI-compatible model list with Bearer authentication", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    expect(await probeProviderCredential("apinex", "sk-apx-test")).toEqual({ status: 200, ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.apinex.bond/v1/models");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-apx-test");
  });
});
