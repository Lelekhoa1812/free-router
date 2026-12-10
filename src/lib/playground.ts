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

export function buildSearchPlaygroundBody(model: string, query: string, numResults: number, contents: "none" | "highlights" | "text", includeDomains: string, readResults = 0, readMaxChars = 12_000) {
  if (!model || model.startsWith("fr-")) throw new Error("Choose a concrete search model; aliases are not supported.");
  if (!query.trim()) throw new Error("Enter a search query.");
  if (!Number.isInteger(numResults) || numResults < 1 || numResults > 10) throw new Error("Results must be a whole number from 1 to 10.");
  if (!Number.isInteger(readResults) || readResults < 0 || readResults > 5) throw new Error("Pages to read must be a whole number from 0 to 5.");
  const domains = includeDomains.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  return { model, query: query.trim(), num_results: numResults, contents, ...(domains.length ? { include_domains: domains } : {}), ...(readResults > 0 ? { read_results: Math.min(readResults, numResults), read_max_chars: readMaxChars } : {}) };
}

export type ResearchDepth = "quick" | "standard" | "deep";
/** Depth presets sized so a run finishes inside the research route's 285 s budget on free models. */
export const RESEARCH_DEPTHS: Record<ResearchDepth, { label: string; detail: string; max_rounds: number; queries_per_round: number; results_per_query: number; pages_per_round: number; page_chars: number }> = {
  quick: { label: "Quick", detail: "1 round · 2 queries · 3 pages", max_rounds: 1, queries_per_round: 2, results_per_query: 5, pages_per_round: 3, page_chars: 6_000 },
  standard: { label: "Standard", detail: "2 rounds · 3 queries · 4 pages", max_rounds: 2, queries_per_round: 3, results_per_query: 5, pages_per_round: 4, page_chars: 8_000 },
  deep: { label: "Deep", detail: "3 rounds · 3 queries · 5 pages", max_rounds: 3, queries_per_round: 3, results_per_query: 6, pages_per_round: 5, page_chars: 8_000 },
};

export function buildResearchPlaygroundBody(question: string, searchModels: string[], depth: ResearchDepth, models: Record<string, string>) {
  if (!question.trim()) throw new Error("Enter a research question.");
  if (question.trim().length > 2_000) throw new Error("The question must be at most 2,000 characters.");
  if (!searchModels.length) throw new Error("Choose at least one search model.");
  const { label: _label, detail: _detail, ...preset } = RESEARCH_DEPTHS[depth];
  return { question: question.trim(), search_models: searchModels.slice(0, 3), models, ...preset };
}

/** Splits a buffered server-sent event stream into complete events, returning the unfinished tail. */
export function parseSseFrames(buffer: string): { events: { event: string; data: any }[]; rest: string } {
  const frames = buffer.split(/\r?\n\r?\n/);
  const rest = frames.pop() ?? "";
  const events: { event: string; data: any }[] = [];
  for (const frame of frames) {
    const lines = frame.split(/\r?\n/);
    const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() || "message";
    const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
    if (!data) continue;
    try { events.push({ event, data: JSON.parse(data) }); } catch { /* Skip a malformed frame. */ }
  }
  return { events, rest };
}

export interface CompareRun { model: string; urls: string[]; durationMs: number | null; error?: string }

/** For each provider in a comparison: how many of its results no other provider found, and the URLs every provider found. */
export function compareSearchRuns(runs: CompareRun[]) {
  const key = (url: string) => { try { const parsed = new URL(url); return `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/+$/, "")}`; } catch { return url; } };
  const sets = runs.map((run) => new Set(run.urls.map(key)));
  const ok = runs.map((run, index) => ({ run, set: sets[index] })).filter((entry) => !entry.run.error);
  const shared = ok.length > 1 ? [...ok[0].set].filter((url) => ok.every((entry) => entry.set.has(url))) : [];
  return {
    shared,
    perModel: runs.map((run, index) => ({
      model: run.model,
      results: sets[index].size,
      unique: [...sets[index]].filter((url) => sets.every((other, otherIndex) => otherIndex === index || !other.has(url))).length,
    })),
  };
}

/** Turns [n] citations into links to their sources; a number with no source is left as plain text. */
/**
 * Turns [n] markers into links to the source. When a verified quote from that source is given, it becomes the
 * link's title, so hovering a citation shows the words on the page that back it.
 */
export function linkCitations(report: string, sources: { id: number; url: string }[], quotes?: Map<number, string>): string {
  const byId = new Map(sources.map((source) => [source.id, source.url]));
  return report.replace(/\[(\d{1,3})\](?!\()/g, (match, id) => {
    const url = byId.get(Number(id));
    if (!url || !/^https?:\/\//.test(url)) return match;
    const quote = quotes?.get(Number(id))?.replace(/["\\\r\n]+/g, " ").replace(/[()]/g, "").replace(/\s+/g, " ").trim();
    return quote ? `[[${id}]](${url} "“${quote}”")` : `[[${id}]](${url})`;
  });
}
