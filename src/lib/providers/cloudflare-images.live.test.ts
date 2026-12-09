import { describe, expect, it } from "vitest";
import { IMAGE_MODEL_BY_ID } from "@/lib/models/image-catalog";
import { cloudflareImage } from "@/lib/providers/cloudflare-images";

/**
 * Runs against the real Workers AI API. Set FREEROUTER_LIVE_CLOUDFLARE_TOKEN and
 * FREEROUTER_LIVE_CLOUDFLARE_ACCOUNT_ID to run it; without them the suite is skipped.
 * Every call spends a little of the account's daily Workers AI allowance.
 */
const TOKEN = process.env.FREEROUTER_LIVE_CLOUDFLARE_TOKEN;
const ACCOUNT = process.env.FREEROUTER_LIVE_CLOUDFLARE_ACCOUNT_ID;
const credential = { secret: TOKEN ?? "", fields: { accountId: ACCOUNT ?? "" } };
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

function bytesOf(base64: string) {
  return Buffer.from(base64, "base64");
}

describe.skipIf(!TOKEN || !ACCOUNT)("Cloudflare Workers AI live image generation", () => {
  it("renders a FLUX.1 Schnell JPEG from a JSON run", async () => {
    const model = IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")!;
    const image = await cloudflareImage(credential, model, { model: model.id, prompt: "a red bicycle on a white background", steps: 4 }, AbortSignal.timeout(120_000));
    const bytes = bytesOf(image);
    expect([...bytes.subarray(0, 3)]).toEqual(JPEG_MAGIC);
    expect(bytes.length).toBeGreaterThan(10_000);
  }, 150_000);

  it("renders a FLUX.2 Klein 9B JPEG at a requested size from a multipart run", async () => {
    const model = IMAGE_MODEL_BY_ID.get("cloudflare/flux-2-klein-9b")!;
    const image = await cloudflareImage(credential, model, { model: model.id, prompt: "a red bicycle on a white background", size: { width: 512, height: 512 } }, AbortSignal.timeout(120_000));
    expect([...bytesOf(image).subarray(0, 3)]).toEqual(JPEG_MAGIC);
  }, 150_000);

  it("maps a rejected prompt to a non-retryable invalid_request", async () => {
    const model = IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")!;
    await expect(cloudflareImage(credential, model, { model: model.id, prompt: "" }, AbortSignal.timeout(60_000))).rejects.toMatchObject({ status: 400, code: "invalid_request" });
  }, 90_000);

  it("maps an unknown model path to not_found", async () => {
    const fake = { ...IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")!, upstream: "@cf/black-forest-labs/flux-does-not-exist" };
    await expect(cloudflareImage(credential, fake, { model: fake.id, prompt: "a cat" }, AbortSignal.timeout(60_000))).rejects.toMatchObject({ status: 400, code: "not_found" });
  }, 90_000);
});
