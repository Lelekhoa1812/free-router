import { describe, expect, it } from "vitest";
import { MAX_SPEECH_INPUT_CHARS, parseTranscriptionForm, validateSpeechBody } from "./audio-requests";

describe("validateSpeechBody", () => {
  it("defaults to mp3 and keeps supported optional fields", () => {
    expect(validateSpeechBody({ model: "fish/s3-pro", input: "Hi" })).toEqual({ body: { model: "fish/s3-pro", input: "Hi", voice: undefined, response_format: "mp3", speed: undefined } });
  });

  it("rejects overlong text, unknown fields, bad voices and out-of-range speed", () => {
    expect(validateSpeechBody({ model: "fish/s3-pro", input: "x".repeat(MAX_SPEECH_INPUT_CHARS + 1) }).error?.code).toBe("input_too_large");
    expect(validateSpeechBody({ model: "fish/s3-pro", input: "Hi", instructions: "whisper" }).error?.code).toBe("unsupported_parameter");
    expect(validateSpeechBody({ model: "fish/s3-pro", input: "Hi", voice: "../x" }).error?.code).toBe("invalid_voice");
    expect(validateSpeechBody({ model: "fish/s3-pro", input: "Hi", speed: 0.1 }).error?.code).toBe("invalid_speed");
  });
});

describe("parseTranscriptionForm", () => {
  it("accepts one file, a model and an optional ISO language", () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "a.mp3", { type: "audio/mpeg" }));
    form.append("model", "fish/transcribe-2-pro");
    form.append("language", "zh-CN");
    expect(parseTranscriptionForm(form).body).toMatchObject({ model: "fish/transcribe-2-pro", language: "zh-CN", responseFormat: "json" });
  });

  it("rejects missing files, two files, prompts and malformed language codes", () => {
    const file = () => new File([new Uint8Array([1])], "a.mp3", { type: "audio/mpeg" });
    const none = new FormData();
    none.append("model", "fish/transcribe-2-pro");
    expect(parseTranscriptionForm(none).error?.param).toBe("file");
    const two = new FormData();
    two.append("file", file());
    two.append("file", file());
    two.append("model", "fish/transcribe-2-pro");
    expect(parseTranscriptionForm(two).error?.param).toBe("file");
    const prompt = new FormData();
    prompt.append("file", file());
    prompt.append("model", "fish/transcribe-2-pro");
    prompt.append("prompt", "names");
    expect(parseTranscriptionForm(prompt).error?.code).toBe("unsupported_parameter");
    const language = new FormData();
    language.append("file", file());
    language.append("model", "fish/transcribe-2-pro");
    language.append("language", "english please");
    expect(parseTranscriptionForm(language).error?.code).toBe("invalid_language");
  });
});
