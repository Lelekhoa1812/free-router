import { AudioProviderError } from "@/lib/providers/errors";

export const CHANDRA_BASE_URL = "https://www.datalab.to/api/v1";

const TERMINAL_STATUSES = new Set(["completed", "completed_with_errors", "failed"]);
const QUOTA_RE = /credit|quota|insufficient|balance|billing|payment|out of funds|exceeded your|usage limit|plan limit|upgrade/i;
const DOCUMENT_RE = /invalid|corrupt|unsupported|password|cannot/i;

export interface ChandraCredential {
  secret: string;
  fields: Record<string, string>;
}

export interface ChandraDocument {
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
  fileName: string;
  pageCount: number;
}

export interface ChandraRead {
  /** Zero-based page index to Markdown. */
  pages: Map<number, string>;
  /** Zero-based page index to the reason that page was not read. */
  failed: Map<number, string>;
}

/**
 * Splits a paginated Chandra result into {zero-based page: Markdown}. Markers must only move
 * forward and stay inside the document, so a line such as "{0}-----" inside a page's own text
 * cannot overwrite a real page. A skipped number means that page's marker was lost: the page is
 * left out instead of letting the page before it absorb the text that follows.
 */
export function parsePageMarkers(markdown: string, pageCount: number): Map<number, string> {
  const marks: Array<{ index: number; start: number; end: number }> = [];
  const pattern = /^\{(\d{1,4})\}-{10,}[ \t]*$/gm;
  let next = 0;
  for (const match of markdown.matchAll(pattern)) {
    const index = Number(match[1]);
    if (next <= index && index < Math.max(1, pageCount)) {
      marks.push({ index, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
      next = index + 1;
    }
  }
  const pages = new Map<number, string>();
  if (!marks.length) {
    if (pageCount === 1 && markdown.trim()) pages.set(0, markdown.trim());
    return pages;
  }
  marks.forEach((mark, position) => {
    const end = position + 1 < marks.length ? marks[position + 1].start : markdown.length;
    pages.set(mark.index, markdown.slice(mark.end, end).trim());
  });
  return pages;
}

/** Maps a Datalab HTTP failure to the gateway's classification. Quota wording wins over the status code. */
export function chandraHttpError(status: number, body: string, retryAfter?: string): AudioProviderError {
  let detail = body.slice(0, 400);
  try {
    const parsed = JSON.parse(body) as { detail?: unknown; message?: unknown };
    const text = parsed.detail ?? parsed.message;
    if (typeof text === "string") detail = text.slice(0, 400);
    else if (text !== undefined) detail = JSON.stringify(text).slice(0, 400);
  } catch { /* plain-text bodies are used as they are */ }
  if (status === 402 || ((status === 403 || status === 429) && QUOTA_RE.test(detail))) return new AudioProviderError(`Datalab HTTP ${status}`, 402, "quota", detail);
  if (status === 401 || status === 403) return new AudioProviderError(`Datalab HTTP ${status}`, 401, "auth", detail);
  if (status === 429) return new AudioProviderError("Datalab rate limited the request", 429, "rate_limited", detail, retryAfter);
  if (status === 413) return new AudioProviderError("Datalab rejected the document as too large", 413, "document_too_large", detail);
  if ([400, 415, 422].includes(status)) return new AudioProviderError(`Datalab rejected the document (HTTP ${status})`, 422, "invalid_document", detail);
  return new AudioProviderError(`Datalab HTTP ${status}`, status >= 500 ? 503 : 502, "upstream_unavailable", detail, retryAfter);
}

/** Classifies a failed execution or unsuccessful result from its message. */
function executionError(message: string): AudioProviderError {
  const text = message.slice(0, 300);
  if (QUOTA_RE.test(text)) return new AudioProviderError("Datalab reports the account is out of credit", 402, "quota", text);
  if (DOCUMENT_RE.test(text)) return new AudioProviderError("Datalab could not process the document", 422, "invalid_document", text);
  return new AudioProviderError("The Datalab run failed", 503, "upstream_failed", text);
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function datalab(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  return fetch(url, { ...init, signal });
}

function integers(value: unknown): Set<number> {
  return new Set(Array.isArray(value) ? value.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : []);
}

/**
 * Runs one document through the slot's saved Datalab pipeline: submit, poll until the run
 * finishes, then read the convert step's Markdown. A run is billed per page, so this never retries
 * a completed run; failover to another slot is the dispatcher's decision.
 */
export async function runChandraOcr(credential: ChandraCredential, document: ChandraDocument, signal: AbortSignal): Promise<ChandraRead> {
  const pipeline = credential.fields.pipeline;
  const version = credential.fields.version;
  if (!pipeline || !version) throw new AudioProviderError("This Chandra slot has no pipeline or version", 422, "invalid_credential");
  const headers = { "X-API-Key": credential.secret };

  const form = new FormData();
  form.append("file", new Blob([document.bytes], { type: document.mime }), document.fileName);
  form.append("version", version);
  const submitted = await datalab(`${CHANDRA_BASE_URL}/pipelines/${encodeURIComponent(pipeline)}/run`, { method: "POST", headers, body: form }, signal);
  if (!submitted.ok) throw chandraHttpError(submitted.status, await submitted.text(), submitted.headers.get("retry-after") ?? undefined);
  const started = await submitted.json().catch(() => ({})) as { execution_id?: unknown };
  if (typeof started.execution_id !== "string" || !started.execution_id) throw new AudioProviderError("Datalab did not return an execution id", 503, "upstream_invalid_response");
  const executionId = started.execution_id;

  let delay = 1000;
  let execution: { status?: unknown; steps?: unknown; error?: unknown } = {};
  while (true) {
    await sleep(delay, signal);
    delay = Math.min(4000, delay * 1.3);
    const poll = await datalab(`${CHANDRA_BASE_URL}/pipelines/executions/${encodeURIComponent(executionId)}`, { headers }, signal);
    if (!poll.ok) throw chandraHttpError(poll.status, await poll.text(), poll.headers.get("retry-after") ?? undefined);
    execution = await poll.json().catch(() => ({})) as typeof execution;
    if (TERMINAL_STATUSES.has(String(execution.status))) break;
  }
  const step = Array.isArray(execution.steps) ? (execution.steps[0] as { status?: unknown; error_message?: unknown } | undefined) : undefined;
  if (execution.status === "failed" || step?.status === "failed") throw executionError(String(step?.error_message || execution.error || "The OCR run failed."));

  const resultResponse = await datalab(`${CHANDRA_BASE_URL}/pipelines/executions/${encodeURIComponent(executionId)}/steps/0/result`, { headers }, signal);
  if (!resultResponse.ok) throw chandraHttpError(resultResponse.status, await resultResponse.text(), resultResponse.headers.get("retry-after") ?? undefined);
  const result = await resultResponse.json().catch(() => ({})) as { success?: unknown; error?: unknown; markdown?: unknown; metadata?: { failed_pages?: unknown }; dropped_pages?: unknown };
  if (result.success === false || result.error) throw executionError(String(result.error || "The OCR result was not successful."));

  const pages = parsePageMarkers(typeof result.markdown === "string" ? result.markdown : "", document.pageCount);
  if (pages.size === 0 && document.pageCount > 1) throw new AudioProviderError("The OCR result had no page markers", 503, "upstream_invalid_response");
  const metaFailed = integers(result.metadata?.failed_pages);
  const dropped = integers(result.dropped_pages);
  const failed = new Map<number, string>();
  for (let page = 0; page < document.pageCount; page += 1) {
    if (metaFailed.has(page) || dropped.has(page)) {
      pages.delete(page);
      failed.set(page, "Chandra could not read this page.");
    } else if (!pages.has(page)) {
      failed.set(page, "Chandra returned nothing for this page.");
    }
  }
  return { pages, failed };
}
