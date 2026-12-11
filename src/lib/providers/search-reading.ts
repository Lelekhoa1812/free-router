import { validateExtractUrl } from "@/lib/extract-requests";
import { dispatchJinaExtract } from "@/lib/providers/extract-routing";
import type { SearchResultItem } from "@/lib/providers/search-shared";

/**
 * Reads the pages behind search results through the keyless Jina Reader route, so every search provider
 * can return full page Markdown without spending its own credit. Reader's keyless limit is 20 calls a
 * minute per gateway IP with up to four in flight, so reads run three at a time and each one is an
 * ordinary extract request with its own admission lease, quota reservation and request record.
 */
/** A read with less text than this is treated as near-empty. */
export const THIN_PAGE_CHARS = 200;
/** Titles of bot-check and access-denied pages (Cloudflare, Akamai, PerimeterX and similar), which Reader returns as if they were the page. */
const CHALLENGE_TITLE = /^\s*(just a moment|attention required|access denied|access to this page has been denied|are you a (robot|human)|verify you are (a )?human|security check|checking your browser|pardon our interruption|request blocked|captcha)\b/i;
/** Different pages that read as the same text shorter than this are one block or sign-in page, not content. */
const DUPLICATE_PAGE_CHARS = 2_000;

export const SEARCH_READ_CONCURRENCY = 3;
/** Time kept back after the reads so the route can still answer inside its maxDuration. */
const READ_SETTLE_MS = 3_000;

export interface ReadPage {
  final_url: string;
  title: string;
  content: string;
  /** The page was longer than the characters kept. */
  truncated: boolean;
  published_time?: string;
  warning?: string;
  /** reader: the full page through Reader; provider: Reader failed, so this is the search provider's own page text. */
  source: "reader" | "provider";
}

export interface ReadFailure {
  code: string;
  message: string;
}

export type ReadOutcome = { index: number; page: ReadPage } | { index: number; error: ReadFailure };

/** Cuts Markdown at the last paragraph or line break before the limit, so a page does not end mid-sentence when it can be avoided. */
export function clipMarkdown(content: string, maxChars: number): { content: string; truncated: boolean } {
  if (content.length <= maxChars) return { content, truncated: false };
  const head = content.slice(0, maxChars);
  const breakAt = Math.max(head.lastIndexOf("\n\n"), head.lastIndexOf("\n"));
  return { content: (breakAt > maxChars * 0.8 ? head.slice(0, breakAt) : head).trimEnd(), truncated: true };
}

async function failureOf(response: Response): Promise<ReadFailure> {
  const body = await response.json().catch(() => null) as { error?: { code?: unknown; message?: unknown } } | null;
  return {
    code: typeof body?.error?.code === "string" ? body.error.code : `http_${response.status}`,
    message: typeof body?.error?.message === "string" ? body.error.message : `The page could not be read (HTTP ${response.status}).`,
  };
}

type ReadTarget = { index: number; url: string; title?: string | null; text?: string };

/** The provider's page text in place of a poor read, or undefined when the provider has no longer text. */
function providerFallback(target: ReadTarget, finalUrl: string, title: string, readChars: number, maxChars: number, warning: string): ReadPage | undefined {
  const providerText = target.text?.trim() ?? "";
  if (providerText.length <= readChars) return undefined;
  const clipped = clipMarkdown(providerText, maxChars);
  return { final_url: finalUrl, title: target.title || title || "", content: clipped.content, truncated: clipped.truncated, warning, source: "provider" };
}

/**
 * Different pages that Reader returns as the same short text were all served one block, sign-in or consent page.
 * Each such read is swapped for the provider's text when that is longer, and otherwise carries a warning.
 */
function replaceDuplicateReads(outcomes: ReadOutcome[], targets: ReadTarget[], maxChars: number) {
  const groups = new Map<string, number[]>();
  outcomes.forEach((outcome, position) => {
    if (!("page" in outcome) || outcome.page.source !== "reader") return;
    const text = outcome.page.content.trim();
    if (text.length >= DUPLICATE_PAGE_CHARS) return;
    groups.set(text, [...(groups.get(text) ?? []), position]);
  });
  for (const positions of groups.values()) {
    const urls = new Set(positions.map((position) => (outcomes[position] as { page: ReadPage }).page.final_url));
    if (urls.size < 2) continue;
    const note = `Reader returned the same ${positions.length > 2 ? `text for ${positions.length} different pages` : "text for two different pages"}, which is usually a block or sign-in page`;
    for (const position of positions) {
      const outcome = outcomes[position] as { index: number; page: ReadPage };
      const target = targets.find((candidate) => candidate.index === outcome.index)!;
      const swapped = providerFallback(target, outcome.page.final_url, outcome.page.title, outcome.page.content.trim().length, maxChars, `${note}; the search provider's page text is used instead.`);
      outcomes[position] = swapped ? { index: outcome.index, page: swapped } : { index: outcome.index, page: { ...outcome.page, warning: [outcome.page.warning, `${note}.`].filter(Boolean).join(" ") } };
    }
  }
}

function isRateLimit(status: number, code: string): boolean {
  return status === 429 || code === "rate_limit_exceeded" || code === "upstream_rate_limited";
}

/**
 * Reads the first `count` results in rank order. One page failing never fails the search: it gets an
 * error entry instead. Reads that cannot start before the deadline are reported as skipped.
 */
export async function readSearchResults(input: {
  requestId: string;
  clientId: string;
  results: SearchResultItem[];
  count: number;
  maxChars: number;
  deadlineAt: number;
  signal?: AbortSignal;
  concurrency?: number;
  read?: typeof dispatchJinaExtract;
}): Promise<ReadOutcome[]> {
  const read = input.read ?? dispatchJinaExtract;
  const targets = input.results.slice(0, Math.max(0, input.count)).map((result, index) => ({ index, url: result.url, title: result.title, text: result.text }));
  const outcomes: ReadOutcome[] = [];
  let next = 0;
  // Once Reader refuses a read for rate limiting, the rest of this request would be refused too: each further
  // attempt only spends coordination-store commands, so the remaining pages go straight to the fallback.
  let rateLimited: ReadFailure | undefined;
  const worker = async () => {
    while (next < targets.length) {
      const target = targets[next++];
      if (input.signal?.aborted) {
        outcomes.push({ index: target.index, error: { code: "client_closed_request", message: "The client closed the request." } });
        continue;
      }
      // The same URL checks as /v1/extract: a result pointing at a private or local address is not read.
      const checked = validateExtractUrl(target.url);
      if (checked.error) {
        outcomes.push({ index: target.index, error: { code: checked.error.code, message: checked.error.message } });
        continue;
      }
      const deadlineAt = input.deadlineAt - READ_SETTLE_MS;
      if (deadlineAt - Date.now() < 2_000) {
        outcomes.push({ index: target.index, error: { code: "read_skipped", message: "There was no time left to read this page." } });
        continue;
      }
      const result = rateLimited ? undefined : await read({ requestId: `${input.requestId}_read${target.index}`, clientId: input.clientId, url: checked.url!, signal: input.signal, deadlineAt });
      if (!result || !result.ok) {
        const failure = result ? await failureOf(result.response) : rateLimited!;
        if (result && isRateLimit(result.response.status, failure.code)) rateLimited = failure;
        // The search provider's own page text (contents: "text") is the next-best copy when Reader cannot read the page.
        if (target.text && target.text.trim().length > 0) {
          const clipped = clipMarkdown(target.text, input.maxChars);
          outcomes.push({ index: target.index, page: { final_url: target.url, title: target.title ?? "", content: clipped.content, truncated: clipped.truncated, warning: `Reader could not read this page (${failure.code}); this is the search provider's page text.`, source: "provider" } });
        } else {
          outcomes.push({ index: target.index, error: failure });
        }
        continue;
      }
      // A near-empty read is usually a cookie wall, a sign-in page or a JavaScript shell, and a bot-check page has a
      // telltale title: prefer the provider's own page text when it is longer, and otherwise say plainly what came back.
      const readChars = result.page.content.trim().length;
      const challenge = CHALLENGE_TITLE.test(result.page.title ?? "");
      if (readChars < THIN_PAGE_CHARS || challenge) {
        const why = challenge ? `Reader got a bot-check page ("${result.page.title.trim().slice(0, 60)}")` : `Reader returned only ${readChars} characters`;
        const swapped = providerFallback(target, result.page.finalUrl, result.page.title, readChars, input.maxChars, `${why}; the search provider's page text is used instead.`);
        if (swapped) { outcomes.push({ index: target.index, page: swapped }); continue; }
      }
      const thinWarning = challenge ? `Reader got a bot-check page ("${result.page.title.trim().slice(0, 60)}"), not the page itself.`
        : readChars < THIN_PAGE_CHARS ? `Reader returned only ${readChars} characters; the page may need JavaScript or block automated readers.` : undefined;
      const clipped = clipMarkdown(result.page.content, input.maxChars);
      outcomes.push({
        index: target.index,
        page: {
          final_url: result.page.finalUrl,
          title: result.page.title,
          content: clipped.content,
          truncated: clipped.truncated || result.page.truncated,
          ...(result.page.publishedTime ? { published_time: result.page.publishedTime } : {}),
          ...(result.page.warning || thinWarning ? { warning: [result.page.warning, thinWarning].filter(Boolean).join(" ") } : {}),
          source: "reader",
        },
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(input.concurrency ?? SEARCH_READ_CONCURRENCY, targets.length) }, worker));
  replaceDuplicateReads(outcomes, targets, input.maxChars);
  return outcomes.sort((a, b) => a.index - b.index);
}
