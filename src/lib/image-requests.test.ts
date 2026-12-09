import { describe, expect, it } from "vitest";
import { checkImageForModel, validateImageBody } from "@/lib/image-requests";
import { IMAGE_MODEL_BY_ID } from "@/lib/models/image-catalog";

const flux1 = IMAGE_MODEL_BY_ID.get("cloudflare/flux-1-schnell")!;
const flux2 = IMAGE_MODEL_BY_ID.get("cloudflare/flux-2-dev")!;

describe("validateImageBody", () => {
  it("accepts a minimal request and keeps only the fields it understands", () => {
    const result = validateImageBody({ model: "cloudflare/flux-1-schnell", prompt: "a red bicycle", n: 1, response_format: "b64_json" });
    expect(result.error).toBeUndefined();
    expect(result.body).toEqual({ model: "cloudflare/flux-1-schnell", prompt: "a red bicycle", size: undefined, steps: undefined });
  });

  it("parses a size and steps when they are valid", () => {
    expect(validateImageBody({ model: "m", prompt: "p", size: "1024x576" }).body?.size).toEqual({ width: 1024, height: 576 });
    expect(validateImageBody({ model: "m", prompt: "p", steps: 8 }).body?.steps).toBe(8);
  });

  it.each([
    [{ model: "m", prompt: "p", quality: "hd" }, "unsupported_parameter", "quality"],
    [{ prompt: "p" }, "missing_required_parameter", "model"],
    [{ model: "m", prompt: "   " }, "invalid_prompt", "prompt"],
    [{ model: "m", prompt: "x".repeat(2049) }, "invalid_prompt", "prompt"],
    [{ model: "m", prompt: "p", n: 2 }, "unsupported_parameter", "n"],
    [{ model: "m", prompt: "p", response_format: "url" }, "unsupported_parameter", "response_format"],
    [{ model: "m", prompt: "p", size: "1024" }, "invalid_size", "size"],
    [{ model: "m", prompt: "p", size: "1000x1000" }, "invalid_size", "size"],
    [{ model: "m", prompt: "p", size: "128x128" }, "invalid_size", "size"],
    [{ model: "m", prompt: "p", size: "2048x2048" }, "invalid_size", "size"],
    [{ model: "m", prompt: "p", steps: 9 }, "invalid_steps", "steps"],
    [{ model: "m", prompt: "p", steps: 2.5 }, "invalid_steps", "steps"],
  ])("rejects %j with %s on %s", (input, code, param) => {
    const result = validateImageBody(input);
    expect(result.body).toBeUndefined();
    expect(result.error).toMatchObject({ code, param });
  });

  it("rejects a non-object body", () => {
    expect(validateImageBody([]).error?.code).toBe("invalid_request");
  });
});

describe("checkImageForModel", () => {
  it("rejects a size on the JSON-input FLUX.1 model, which renders at 1024x1024", () => {
    expect(checkImageForModel(flux1, { model: flux1.id, prompt: "p", size: { width: 512, height: 512 } })).toMatchObject({ code: "unsupported_parameter", param: "size" });
  });

  it("rejects steps on the multipart FLUX.2 model", () => {
    expect(checkImageForModel(flux2, { model: flux2.id, prompt: "p", steps: 4 })).toMatchObject({ code: "unsupported_parameter", param: "steps" });
  });

  it("accepts each parameter on the model that takes it", () => {
    expect(checkImageForModel(flux1, { model: flux1.id, prompt: "p", steps: 4 })).toBeNull();
    expect(checkImageForModel(flux2, { model: flux2.id, prompt: "p", size: { width: 512, height: 512 } })).toBeNull();
  });
});
