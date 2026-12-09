import { describe, expect, it } from "vitest";
import { IMAGE_MODELS, IMAGE_MODEL_BY_ID } from "@/lib/models/image-catalog";

describe("image model catalog", () => {
  it("lists only the three FLUX models the user chose", () => {
    expect(IMAGE_MODELS.map((model) => model.id).sort()).toEqual([
      "cloudflare/flux-1-schnell",
      "cloudflare/flux-2-dev",
      "cloudflare/flux-2-klein-9b",
    ]);
  });

  it("binds every ready row to a Workers AI model path and keeps live evidence", () => {
    for (const model of IMAGE_MODELS) {
      expect(model.provider).toBe("cloudflare");
      expect(model.upstream).toMatch(/^@cf\/black-forest-labs\/flux-/);
      expect(model.evidence.length).toBeGreaterThan(20);
    }
    expect(IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")?.input).toBe("json");
    expect(IMAGE_MODEL_BY_ID.get("cloudflare/flux-2-dev")?.input).toBe("multipart");
  });
});
