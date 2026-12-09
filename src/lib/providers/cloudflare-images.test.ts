import { afterEach, describe, expect, it, vi } from "vitest";
import { cloudflareErrorDetail, cloudflareHttpError, cloudflareImage } from "@/lib/providers/cloudflare-images";
import { IMAGE_MODEL_BY_ID } from "@/lib/models/image-catalog";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const credential = { secret: "cf-token-test", fields: { accountId: ACCOUNT } };
const flux1 = IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")!;
const flux2 = IMAGE_MODEL_BY_ID.get("cloudflare/flux-2-klein-9b")!;
const signal = () => new AbortController().signal;

function envelope(code: number, message: string) {
  return JSON.stringify({ success: false, errors: [{ code, message }], result: null });
}

describe("cloudflareHttpError", () => {
  it.each([
    ["token refused by IP filter", 403, envelope(9109, "Cannot use the access token from location: 1.2.3.4"), 401, "auth"],
    ["bad token", 401, envelope(10000, "Authentication error"), 401, "auth"],
    ["neuron allowance spent", 429, envelope(4006, "You have exceeded your daily neuron allocation"), 402, "quota"],
    ["plain rate limit", 429, envelope(7002, "Too many requests"), 429, "rate_limited"],
    ["unknown model", 404, envelope(7000, "No route for that URI"), 400, "not_found"],
    ["bad input", 400, envelope(5006, "AiError: Bad input: prompt too short"), 400, "invalid_request"],
    ["upstream down", 503, "", 503, "upstream_unavailable"],
    ["timeout", 408, "", 408, "timeout"],
  ])("maps %s to %i %s", (_label, status, body, mapped, code) => {
    const error = cloudflareHttpError(status, body, "5");
    expect(error.status).toBe(mapped);
    expect(error.code).toBe(code);
  });

  it("reads the first envelope error and tolerates a non-JSON body", () => {
    expect(cloudflareErrorDetail(envelope(5006, "bad"))).toEqual({ code: 5006, message: "bad" });
    expect(cloudflareErrorDetail("<html>")).toEqual({ code: null, message: null });
  });
});

describe("cloudflareImage", () => {
  it("posts a JSON body to the FLUX.1 run path with the account and token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, result: { image: "aGVsbG8=" } }), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const image = await cloudflareImage(credential, flux1, { model: flux1.id, prompt: "a bicycle", steps: 4 }, signal());
    expect(image).toBe("aGVsbG8=");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/black-forest-labs/flux-1-schnell`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer cf-token-test");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ prompt: "a bicycle", steps: 4 });
  });

  it("sends a multipart form with width and height to a FLUX.2 model", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, result: { image: "eHl6" } }), { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await cloudflareImage(credential, flux2, { model: flux2.id, prompt: "a bicycle", size: { width: 768, height: 512 } }, signal());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("prompt")).toBe("a bicycle");
    expect(form.get("width")).toBe("768");
    expect(form.get("height")).toBe("512");
    expect((init.headers as Record<string, string>)["content-type"]).toBeUndefined();
  });

  it("classifies a failed run instead of returning a partial image", async () => {
    globalThis.fetch = vi.fn(async () => new Response(envelope(4006, "exceeded your daily neuron allocation"), { status: 429 })) as unknown as typeof fetch;
    await expect(cloudflareImage(credential, flux1, { model: flux1.id, prompt: "x" }, signal())).rejects.toMatchObject({ status: 402, code: "quota" });
  });

  it("rejects a 200 response without an image", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, result: {} }), { status: 200 })) as unknown as typeof fetch;
    await expect(cloudflareImage(credential, flux1, { model: flux1.id, prompt: "x" }, signal())).rejects.toMatchObject({ code: "upstream_invalid_response" });
  });

  it("refuses a slot with no account ID before calling Cloudflare", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(cloudflareImage({ secret: "t", fields: {} }, flux1, { model: flux1.id, prompt: "x" }, signal())).rejects.toMatchObject({ status: 422, code: "invalid_credential" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
