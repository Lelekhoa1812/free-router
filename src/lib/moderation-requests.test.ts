import { describe, expect, it } from "vitest";
import { MODERATION_MAX_CHARS, MODERATION_MAX_INPUTS, validateModerationBody } from "@/lib/moderation-requests";

describe("moderation request validation", () => {
  it("accepts one text or a batch and fills the documented defaults", () => {
    expect(validateModerationBody({ input: "hello" })).toEqual({ inputs: ["hello"], model: "sightengine/text-rules", lang: "en" });
    expect(validateModerationBody({ input: ["a", "b"], lang: "en,fr" })).toEqual({ inputs: ["a", "b"], model: "sightengine/text-rules", lang: "en,fr" });
  });

  it("rejects empty, whitespace-only and over-long input", () => {
    expect(validateModerationBody({ input: [] })).toMatchObject({ error: { code: "invalid_input", param: "input" } });
    expect(validateModerationBody({ input: " " })).toMatchObject({ error: { code: "invalid_input" } });
    expect(validateModerationBody({ input: ["ok", "  "] })).toMatchObject({ error: { code: "invalid_input" } });
    expect(validateModerationBody({ input: Array.from({ length: MODERATION_MAX_INPUTS + 1 }, () => "x") })).toMatchObject({ error: { code: "batch_too_large" } });
    expect(validateModerationBody({ input: "x".repeat(MODERATION_MAX_CHARS + 1) })).toMatchObject({ error: { code: "input_too_large" } });
  });

  it("rejects language codes that are not ISO 639-1 lists and unknown fields", () => {
    expect(validateModerationBody({ input: "x", lang: "english" })).toMatchObject({ error: { code: "invalid_language", param: "lang" } });
    expect(validateModerationBody({ input: "x", lang: "en,fr,de,it,es,pt" })).toMatchObject({ error: { code: "invalid_language" } });
    expect(validateModerationBody({ input: "x", threshold: 0.5 })).toMatchObject({ error: { code: "unsupported_parameter", param: "threshold" } });
    expect(validateModerationBody(["x"])).toMatchObject({ error: { code: "invalid_request" } });
  });

  it("refuses a well-formed language code Sightengine does not support", () => {
    expect(validateModerationBody({ input: "hi", lang: "xx" })).toMatchObject({ error: { code: "invalid_language", param: "lang" } });
    expect(validateModerationBody({ input: "hi", lang: "en,ja" })).toMatchObject({ error: { code: "invalid_language", message: expect.stringContaining("ja") } });
    expect(validateModerationBody({ input: "hi", lang: "en,fr,de" })).toMatchObject({ lang: "en,fr,de" });
  });
});
