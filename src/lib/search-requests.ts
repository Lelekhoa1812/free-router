export const SEARCH_MODEL_ID = "exa/search";
export const SEARCH_MAX_QUERY_CHARS = 2_000;
export const SEARCH_MAX_RESULTS = 10;
export const SEARCH_DEFAULT_RESULTS = 5;
export const SEARCH_MAX_DOMAINS = 20;
export const SEARCH_CONTENTS = ["none", "highlights", "text"] as const;
export type SearchContents = (typeof SEARCH_CONTENTS)[number];
/** Most results whose pages the gateway reads in full through the keyless Reader after the search. */
export const SEARCH_MAX_READ_RESULTS = 5;
export const SEARCH_READ_DEFAULT_CHARS = 12_000;
export const SEARCH_READ_MIN_CHARS = 1_000;
export const SEARCH_READ_MAX_CHARS = 50_000;

export interface SearchRequest {
  model: string;
  query: string;
  numResults: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  contents: SearchContents;
  /** How many of the top results to read in full after the search; 0 reads none. */
  readResults?: number;
  /** Characters of page Markdown kept per read result. */
  readMaxChars?: number;
}

export type SearchInvalid = { status: number; message: string; code: string; param: string | null };

const SEARCH_FIELDS = new Set(["model", "query", "num_results", "include_domains", "exclude_domains", "start_published_date", "end_published_date", "contents", "read_results", "read_max_chars"]);
const DOMAIN = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+(\/[^\s]*)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

function domains(value: unknown, param: string): { list?: string[]; error?: SearchInvalid } {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length < 1 || value.length > SEARCH_MAX_DOMAINS) return { error: { status: 400, message: `${param} must be an array of 1 to ${SEARCH_MAX_DOMAINS} domains.`, code: "invalid_request", param } };
  const list = value.map((item) => typeof item === "string" ? item.trim().toLowerCase().replace(/^https?:\/\//, "") : "");
  if (list.some((item) => !DOMAIN.test(item))) return { error: { status: 400, message: `${param} must hold bare domains such as example.com.`, code: "invalid_request", param } };
  return { list: [...new Set(list)] };
}

function date(value: unknown, param: string): { value?: string; error?: SearchInvalid } {
  if (value === undefined) return {};
  if (typeof value !== "string" || !DATE.test(value) || Number.isNaN(Date.parse(value))) return { error: { status: 400, message: `${param} must be an ISO 8601 date such as 2026-01-31.`, code: "invalid_request", param } };
  return { value: new Date(value).toISOString() };
}

export function validateSearchBody(value: unknown): { request?: SearchRequest; error?: SearchInvalid } {
  const invalid = (message: string, code: string, param: string | null): { error: SearchInvalid } => ({ error: { status: 400, message, code, param } });
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Request body must be a JSON object.", "invalid_request", "body");
  const body = value as Record<string, unknown>;
  for (const key of Object.keys(body)) if (!SEARCH_FIELDS.has(key)) return invalid(`Unsupported field: ${key}.`, "unsupported_parameter", key);
  if (body.model !== undefined && typeof body.model !== "string") return invalid("model must be a string.", "invalid_request", "model");
  if (typeof body.query !== "string" || !body.query.trim()) return invalid("query must be a non-empty string.", "invalid_query", "query");
  const query = body.query.trim();
  if (query.length > SEARCH_MAX_QUERY_CHARS) return invalid(`query must be at most ${SEARCH_MAX_QUERY_CHARS} characters.`, "invalid_query", "query");

  let numResults = SEARCH_DEFAULT_RESULTS;
  if (body.num_results !== undefined) {
    if (typeof body.num_results !== "number" || !Number.isInteger(body.num_results) || body.num_results < 1 || body.num_results > SEARCH_MAX_RESULTS) {
      return invalid(`num_results must be an integer from 1 to ${SEARCH_MAX_RESULTS}.`, "invalid_request", "num_results");
    }
    numResults = body.num_results;
  }

  const include = domains(body.include_domains, "include_domains");
  if (include.error) return { error: include.error };
  const exclude = domains(body.exclude_domains, "exclude_domains");
  if (exclude.error) return { error: exclude.error };
  if (include.list && exclude.list) return invalid("Send include_domains or exclude_domains, not both.", "invalid_request", "exclude_domains");

  const start = date(body.start_published_date, "start_published_date");
  if (start.error) return { error: start.error };
  const end = date(body.end_published_date, "end_published_date");
  if (end.error) return { error: end.error };
  if (start.value && end.value && start.value > end.value) return invalid("start_published_date must not be after end_published_date.", "invalid_request", "start_published_date");

  let contents: SearchContents = "highlights";
  if (body.contents !== undefined) {
    if (typeof body.contents !== "string" || !(SEARCH_CONTENTS as readonly string[]).includes(body.contents)) return invalid(`contents must be one of ${SEARCH_CONTENTS.join(", ")}.`, "invalid_request", "contents");
    contents = body.contents as SearchContents;
  }

  let readResults = 0;
  if (body.read_results !== undefined) {
    if (typeof body.read_results !== "number" || !Number.isInteger(body.read_results) || body.read_results < 0 || body.read_results > SEARCH_MAX_READ_RESULTS) {
      return invalid(`read_results must be an integer from 0 to ${SEARCH_MAX_READ_RESULTS}.`, "invalid_request", "read_results");
    }
    readResults = Math.min(body.read_results, numResults);
  }
  let readMaxChars = SEARCH_READ_DEFAULT_CHARS;
  if (body.read_max_chars !== undefined) {
    if (typeof body.read_max_chars !== "number" || !Number.isInteger(body.read_max_chars) || body.read_max_chars < SEARCH_READ_MIN_CHARS || body.read_max_chars > SEARCH_READ_MAX_CHARS) {
      return invalid(`read_max_chars must be an integer from ${SEARCH_READ_MIN_CHARS} to ${SEARCH_READ_MAX_CHARS}.`, "invalid_request", "read_max_chars");
    }
    readMaxChars = body.read_max_chars;
  }

  return {
    request: {
      model: typeof body.model === "string" ? body.model : SEARCH_MODEL_ID,
      query,
      numResults,
      ...(include.list ? { includeDomains: include.list } : {}),
      ...(exclude.list ? { excludeDomains: exclude.list } : {}),
      ...(start.value ? { startPublishedDate: start.value } : {}),
      ...(end.value ? { endPublishedDate: end.value } : {}),
      contents,
      ...(readResults > 0 ? { readResults, readMaxChars } : {}),
    },
  };
}
