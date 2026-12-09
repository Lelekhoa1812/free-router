export type PlaygroundProtocol = "decisions" | "systemone";
export type PlaygroundQuestionType = "predicate" | "choice" | "score";
export type EmbeddingEncoding = "float" | "base64";
export type PlaygroundServiceModel = { id: string; name?: string; provider?: string; dimensions?: number; status?: string; [key: string]: unknown };

export function extractPlaygroundModels(value: unknown): PlaygroundServiceModel[] {
  const rows = Array.isArray(value) ? value : typeof value === "object" && value !== null
    ? ((value as any).data || (value as any).models || (value as any).items || []) : [];
  return Array.isArray(rows) ? rows.filter((item): item is PlaygroundServiceModel => Boolean(item && typeof item.id === "string")) : [];
}

export function buildDecisionPlaygroundBody(protocol: PlaygroundProtocol, model: string, evidence: string, question: string, type: PlaygroundQuestionType = "predicate", options: string[] = ["No", "Yes"]) {
  if (protocol === "decisions") {
    const decisionQuestion = type === "choice"
      ? { type, instructions: question, choices: options.map((value) => ({ value, description: value })) }
      : type === "score"
        ? { type, instructions: question, levels: options.map((label) => ({ label })) }
        : { type, instructions: question };
    return { model, input: evidence, questions: [decisionQuestion] };
  }
  const nativeQuestion = type === "choice"
    ? { type, instructions: question, criteria: Object.fromEntries(options.map((value, index) => [`option_${index + 1}`, value])) }
    : type === "score"
      ? { type, instructions: question, criteria: options }
      : { type: "noul", instructions: question };
  return {
    model: model.replace(/^jev\//, ""),
    state: evidence,
    questions: { prioritize_hotfix: nativeQuestion },
  };
}

export function buildEmbeddingPlaygroundInput(value: string, mode: "single" | "lines"): string | string[] {
  return mode === "single" ? value : value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function buildEmbeddingPlaygroundBody(model: string, input: string | string[], encoding: EmbeddingEncoding, dimensions: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete embedding model; aliases are not supported.");
  if (!input || (Array.isArray(input) && input.length === 0)) throw new Error("Enter at least one input text.");
  const body: { model: string; input: string | string[]; encoding_format: EmbeddingEncoding; dimensions?: number } = { model, input, encoding_format: encoding };
  if (dimensions.trim()) {
    const parsedDimensions = Number(dimensions);
    if (!Number.isInteger(parsedDimensions) || parsedDimensions < 1) throw new Error("Dimensions must be a positive whole number.");
    body.dimensions = parsedDimensions;
  }
  return body;
}

export type SpeechPlaygroundFormat = "mp3" | "wav" | "opus" | "pcm";

export function buildSpeechPlaygroundBody(model: string, input: string, format: SpeechPlaygroundFormat, voice: string, speed: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete speech model; aliases are not supported.");
  if (!input.trim()) throw new Error("Enter the text to speak.");
  const body: { model: string; input: string; response_format: SpeechPlaygroundFormat; voice?: string; speed?: number } = { model, input, response_format: format };
  if (voice.trim()) body.voice = voice.trim();
  if (speed.trim()) {
    const parsedSpeed = Number(speed);
    if (!Number.isFinite(parsedSpeed) || parsedSpeed < 0.5 || parsedSpeed > 2) throw new Error("Speed must be between 0.5 and 2.");
    body.speed = parsedSpeed;
  }
  return body;
}

export function buildTranscriptionPlaygroundForm(file: File, model: string, language: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete transcription model; aliases are not supported.");
  const form = new FormData();
  form.append("file", file, file.name || "audio");
  form.append("model", model);
  if (language.trim()) form.append("language", language.trim());
  return form;
}

export function splitPlaygroundDocuments(value: string): string[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function buildRerankPlaygroundBody(model: string, query: string, documents: string[], topN: string, truncate: "NONE" | "END") {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete rerank model; aliases are not supported.");
  if (!query.trim()) throw new Error("Enter the query to rank against.");
  if (documents.length === 0) throw new Error("Enter at least one passage, one per line.");
  const body: { model: string; query: string; documents: string[]; top_n?: number; truncate: "NONE" | "END"; return_documents: boolean } = { model, query: query.trim(), documents, truncate, return_documents: true };
  if (topN.trim()) {
    const parsed = Number(topN);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > documents.length) throw new Error(`Top results must be a whole number from 1 to ${documents.length}.`);
    body.top_n = parsed;
  }
  return body;
}

export function buildDocumentPlaygroundForm(file: File, model: string, maxOutputTokens: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete document model; aliases are not supported.");
  const form = new FormData();
  form.append("model", model);
  form.append("file", file, file.name || "page");
  if (maxOutputTokens.trim()) {
    const parsed = Number(maxOutputTokens);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 9000) throw new Error("Output tokens must be a whole number from 1 to 9000.");
    form.append("max_output_tokens", String(parsed));
  }
  return form;
}

export function buildOcrPlaygroundForm(file: File, model: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete OCR model; aliases are not supported.");
  const form = new FormData();
  form.append("file", file, file.name || "document");
  form.append("model", model);
  return form;
}

export function buildModerationPlaygroundBody(model: string, text: string, lang: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete moderation model; aliases are not supported.");
  if (!text.trim()) throw new Error("Enter the text to moderate.");
  if (text.length > 10_000) throw new Error("Text must be at most 10,000 characters.");
  const body: { model: string; input: string; lang?: string } = { model, input: text };
  if (lang.trim()) body.lang = lang.trim().toLowerCase();
  return body;
}

export function buildExtractPlaygroundBody(model: string, url: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete extract model; aliases are not supported.");
  if (!url.trim()) throw new Error("Enter the public page URL to read.");
  return { model, url: url.trim() };
}

export function buildTranslationPlaygroundBody(model: string, text: string, source: string, target: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete translation model; aliases are not supported.");
  if (!text.trim()) throw new Error("Enter the text to translate.");
  if ([...text].length > 500) throw new Error("Text must be at most 500 characters.");
  if (!source.trim() || !target.trim()) throw new Error("Choose a source and a target language.");
  return { model, input: text, source: source.trim(), target: target.trim() };
}

export function buildSearchPlaygroundBody(model: string, query: string, numResults: number, contents: "none" | "highlights" | "text", includeDomains: string) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete search model; aliases are not supported.");
  if (!query.trim()) throw new Error("Enter a search query.");
  if (!Number.isInteger(numResults) || numResults < 1 || numResults > 10) throw new Error("Results must be a whole number from 1 to 10.");
  const domains = includeDomains.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  return { model, query: query.trim(), num_results: numResults, contents, ...(domains.length ? { include_domains: domains } : {}) };
}
