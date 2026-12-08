import { describe, expect, it } from "vitest";
import { buildDecisionPlaygroundBody, buildEmbeddingPlaygroundBody, buildEmbeddingPlaygroundInput, extractPlaygroundModels } from "@/lib/playground";

describe("playground request builders", () => {
  it("creates OpenAI Decisions and native System One request bodies", () => {
    expect(buildDecisionPlaygroundBody("decisions", "jev/jev-latest", "Evidence", "Decide?")).toEqual({
      model: "jev/jev-latest",
      input: "Evidence",
      questions: [{ type: "predicate", instructions: "Decide?" }],
    });
    expect(buildDecisionPlaygroundBody("systemone", "jev/jev-preview", "Evidence", "Decide?")).toEqual({
      model: "jev-preview",
      state: "Evidence",
      questions: { prioritize_hotfix: { type: "noul", instructions: "Decide?" } },
    });
    expect(buildDecisionPlaygroundBody("decisions", "jev/jev-latest", "Evidence", "Pick one", "choice", ["defer", "ship"])).toEqual({
      model: "jev/jev-latest", input: "Evidence", questions: [{ type: "choice", instructions: "Pick one", choices: [{ value: "defer", description: "defer" }, { value: "ship", description: "ship" }] }],
    });
    expect(buildDecisionPlaygroundBody("systemone", "jev-latest", "Evidence", "Rate this", "score", ["low", "medium", "high"])).toEqual({
      model: "jev-latest", state: "Evidence", questions: { prioritize_hotfix: { type: "score", instructions: "Rate this", criteria: ["low", "medium", "high"] } },
    });
  });

  it("preserves one embedding text and turns non-empty lines into independent inputs", () => {
    expect(buildEmbeddingPlaygroundInput(" one \n two ", "single")).toBe(" one \n two ");
    expect(buildEmbeddingPlaygroundInput(" one \r\n\r\n two \n", "lines")).toEqual(["one", "two"]);
  });

  it("requires an explicit embedding model and validates optional dimensions", () => {
    expect(buildEmbeddingPlaygroundBody("google/text-embedding", ["a", "b"], "float", "256")).toEqual({
      model: "google/text-embedding", input: ["a", "b"], encoding_format: "float", dimensions: 256,
    });
    expect(() => buildEmbeddingPlaygroundBody("fr-auto", "text", "float", "")).toThrow(/concrete embedding model/);
    expect(() => buildEmbeddingPlaygroundBody("nim/embed", "text", "base64", "1.5")).toThrow(/positive whole number/);
    expect(() => buildEmbeddingPlaygroundBody("nim/embed", [], "float", "")).toThrow(/at least one input/);
  });

  it("accepts model arrays and OpenAI-style discovery envelopes while ignoring malformed rows", () => {
    expect(extractPlaygroundModels({ data: [{ id: "nvidia/embed" }, { name: "missing id" }, null] })).toEqual([{ id: "nvidia/embed" }]);
    expect(extractPlaygroundModels([{ id: "google/embed" }])).toEqual([{ id: "google/embed" }]);
    expect(extractPlaygroundModels({ data: "not-an-array" })).toEqual([]);
  });
});

import { buildSpeechPlaygroundBody, buildTranscriptionPlaygroundForm } from "@/lib/playground";

describe("audio playground request builders", () => {
  it("builds a speech body with only the fields the user set", () => {
    expect(buildSpeechPlaygroundBody("fish/s3-pro-free", "Hello.", "mp3", "", "")).toEqual({ model: "fish/s3-pro-free", input: "Hello.", response_format: "mp3" });
    expect(buildSpeechPlaygroundBody("fish/s3-pro", "Hi", "opus", " abc123 ", "1.25")).toEqual({ model: "fish/s3-pro", input: "Hi", response_format: "opus", voice: "abc123", speed: 1.25 });
  });

  it("rejects aliases, empty text and out-of-range speed before any request", () => {
    expect(() => buildSpeechPlaygroundBody("fr-auto", "Hi", "mp3", "", "")).toThrow(/concrete speech model/);
    expect(() => buildSpeechPlaygroundBody("fish/s3-pro", "   ", "mp3", "", "")).toThrow(/Enter the text/);
    expect(() => buildSpeechPlaygroundBody("fish/s3-pro", "Hi", "mp3", "", "3")).toThrow(/between 0.5 and 2/);
  });

  it("builds a multipart transcription form with the file, model and optional language", () => {
    const file = new File([new Uint8Array([1, 2])], "clip.mp3", { type: "audio/mpeg" });
    const form = buildTranscriptionPlaygroundForm(file, "fish/transcribe-2-pro", " en ");
    expect(form.get("model")).toBe("fish/transcribe-2-pro");
    expect(form.get("language")).toBe("en");
    expect(form.get("file")).toBeInstanceOf(File);
    expect(buildTranscriptionPlaygroundForm(file, "fish/transcribe-2-pro", "").has("language")).toBe(false);
    expect(() => buildTranscriptionPlaygroundForm(file, "fr-auto", "")).toThrow(/concrete transcription model/);
  });
});
