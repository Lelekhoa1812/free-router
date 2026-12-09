import { describe, expect, it } from "vitest";
import { TRANSLATION_MAX_CHARS, TRANSLATION_MAX_INPUTS, normalizeLanguage, validateTranslationBody } from "@/lib/translation-requests";

describe("translation request validation", () => {
  it("accepts one text or a batch, canonicalises language codes and defaults the model", () => {
    expect(validateTranslationBody({ input: "Hello world", source: "EN", target: "fr" })).toEqual({ inputs: ["Hello world"], model: "mymemory/translate", source: "en", target: "fr" });
    expect(validateTranslationBody({ input: ["a", "b"], source: "en-gb", target: "pt-br", model: "mymemory/translate" })).toMatchObject({ inputs: ["a", "b"], source: "en-GB", target: "pt-BR" });
  });

  it("refuses missing, malformed or identical languages", () => {
    expect(validateTranslationBody({ input: "hi", target: "fr" })).toMatchObject({ error: { code: "invalid_language", param: "source" } });
    expect(validateTranslationBody({ input: "hi", source: "english", target: "fr" })).toMatchObject({ error: { param: "source" } });
    expect(validateTranslationBody({ input: "hi", source: "en", target: "en" })).toMatchObject({ error: { param: "target" } });
    expect(validateTranslationBody({ input: "hi", source: "en-GB-oxendict", target: "fr" })).toMatchObject({ error: { code: "invalid_language", param: "source" } });
  });

  it("measures the 500-character limit in code points, as MyMemory does", () => {
    expect(validateTranslationBody({ input: "a".repeat(TRANSLATION_MAX_CHARS), source: "en", target: "fr" }).inputs).toHaveLength(1);
    expect(validateTranslationBody({ input: "😀".repeat(TRANSLATION_MAX_CHARS), source: "en", target: "fr" }).inputs).toHaveLength(1);
    expect(validateTranslationBody({ input: "é".repeat(TRANSLATION_MAX_CHARS + 1), source: "fr", target: "en" })).toMatchObject({ error: { code: "input_too_large" } });
  });

  it("refuses empty, oversized and non-string batches and unknown fields", () => {
    expect(validateTranslationBody({ input: [], source: "en", target: "fr" })).toMatchObject({ error: { code: "invalid_input" } });
    expect(validateTranslationBody({ input: Array(TRANSLATION_MAX_INPUTS + 1).fill("x"), source: "en", target: "fr" })).toMatchObject({ error: { code: "batch_too_large" } });
    expect(validateTranslationBody({ input: ["ok", " "], source: "en", target: "fr" })).toMatchObject({ error: { code: "invalid_input" } });
    expect(validateTranslationBody({ input: "x", source: "en", target: "fr", format: "html" })).toMatchObject({ error: { code: "unsupported_parameter", param: "format" } });
  });

  it("normalises language codes", () => {
    expect(normalizeLanguage("ZH-cn")).toBe("zh-CN");
    expect(normalizeLanguage("e")).toBeNull();
    expect(normalizeLanguage(3)).toBeNull();
  });
});
