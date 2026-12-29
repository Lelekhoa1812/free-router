"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpenCheck, Bot, Check, CircleAlert, Copy, FileSearch, GitCompareArrows, ListChecks, Search, Square } from "lucide-react";
import { IconButton } from "@/components/ui";
import { MarkdownPreview } from "@/components/markdown-preview";
import { PlaygroundHeader, ServiceInspector, formatDuration, useRunClock, useServiceModels } from "@/components/playground-kit";
import { RESEARCH_DEPTHS, buildResearchPlaygroundBody, buildSearchPlaygroundBody, compareSearchRuns, linkCitations, parseSseFrames, type CompareRun, type ResearchDepth } from "@/lib/playground";

type Experiment = "search" | "compare" | "agent";
type SearchRow = { index: number; title: string | null; url: string; published_date: string | null; author: string | null; text?: string; highlights?: string[]; page?: { final_url: string; title: string; content: string; truncated: boolean; source: "reader" | "provider"; warning?: string }; page_error?: { code: string; message: string } };
type SearchModel = { id: string; name?: string };

const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
const usageLabel = (usage: any) => typeof usage?.cost_usd === "number" ? `$${usage.cost_usd.toFixed(4)}` : typeof usage?.credits === "number" ? `${usage.credits} credit${usage.credits === 1 ? "" : "s"}` : "—";

/** The Search tab: one search, a side-by-side provider comparison, or a multi-round research agent. */
export function SearchLab({ models, onDone }: { models: any[]; onDone: (id: string) => void }) {
  const [experiment, setExperiment] = useState<Experiment>("search");
  const search = useServiceModels("/api/admin/playground/search/models");
  return <div className="search-lab">
    <div className="lab-modes" role="tablist" aria-label="Search experiment">
      <button type="button" role="tab" aria-selected={experiment === "search"} className={experiment === "search" ? "active" : ""} onClick={() => setExperiment("search")}><Search size={14} /> Search &amp; read<small>One provider, optional page reading</small></button>
      <button type="button" role="tab" aria-selected={experiment === "compare"} className={experiment === "compare" ? "active" : ""} onClick={() => setExperiment("compare")}><GitCompareArrows size={14} /> Compare providers<small>Same query on each search model</small></button>
      <button type="button" role="tab" aria-selected={experiment === "agent"} className={experiment === "agent" ? "active" : ""} onClick={() => setExperiment("agent")}><Bot size={14} /> Agent research<small>Plan, search, read, verify, review</small></button>
    </div>
    {experiment === "search" ? <SingleSearch searchModels={search.models} loading={search.loading} modelsError={search.error} onDone={onDone} />
      : experiment === "compare" ? <CompareProviders searchModels={search.models} loading={search.loading} onDone={onDone} />
        : <AgentResearch chatModels={models} searchModels={search.models} loading={search.loading} onDone={onDone} />}
  </div>;
}

function NoSearchModels() {
  return <div className="playground-empty-models"><Search size={18} /><b>No search models are enabled</b><span>Add an Exa, Tavily or Firecrawl API key on the Providers page. A model is enabled once a live search with that provider has passed.</span></div>;
}

function ResultList({ rows }: { rows: SearchRow[] }) {
  return <ol className="rerank-results search-results" aria-label="Search results">{rows.map((row) => <li key={`${row.index}-${row.url}`}>
    <span className="rerank-rank">#{row.index + 1}</span>
    <span className="search-result-body">
      <a href={row.url} target="_blank" rel="noopener noreferrer nofollow">{row.title || row.url}</a>
      <small>{hostOf(row.url)}{row.published_date ? ` · ${row.published_date.slice(0, 10)}` : ""}{row.author ? ` · ${row.author}` : ""}</small>
      {row.highlights?.map((highlight, index) => <span key={index} className="search-highlight">{highlight}</span>)}
      {row.text && !row.page ? <span className="search-highlight">{row.text.length > 600 ? `${row.text.slice(0, 600)}…` : row.text}</span> : null}
      {row.page && <details className="lab-page"><summary><BookOpenCheck size={12} /> Page read · {row.page.content.length.toLocaleString()} characters{row.page.truncated ? " (clipped)" : ""} · {row.page.source === "reader" ? "Reader" : "provider text"}</summary>{row.page.warning && <p className="lab-page-warning">{row.page.warning}</p>}<pre>{row.page.content.length > 6_000 ? `${row.page.content.slice(0, 6_000)}\n…` : row.page.content}</pre></details>}
      {row.page_error && <span className="lab-page-error"><CircleAlert size={12} /> Page not read: {row.page_error.message}</span>}
    </span>
  </li>)}</ol>;
}

function SingleSearch({ searchModels, loading, modelsError, onDone }: { searchModels: SearchModel[]; loading: boolean; modelsError: string; onDone: (id: string) => void }) {
  const [model, setModel] = useState("");
  const [query, setQuery] = useState("Recent research on retrieval-augmented generation evaluation");
  const [numResults, setNumResults] = useState(5);
  const [contents, setContents] = useState<"none" | "highlights" | "text">("highlights");
  const [readResults, setReadResults] = useState(0);
  const [readChars, setReadChars] = useState(12_000);
  const [domains, setDomains] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to search");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  useEffect(() => { if (!model && searchModels.length) setModel(searchModels[0].id); }, [searchModels, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setError(""); setResult(null);
    setPhase(readResults ? `Searching, then reading the top ${Math.min(readResults, numResults)} page${readResults === 1 ? "" : "s"}…` : "Searching the web with the selected model…");
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildSearchPlaygroundBody(model, query, numResults, contents, domains, readResults, readChars);
      const response = await fetch("/api/admin/playground/search", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Search request failed (${response.status})`);
      setResult({ ...data, durationMs: Date.now() - started, provider: model.split("/")[0] });
      setPhase("Search completed"); onDone(data?.request_id || "search-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Search request failed."); setPhase("Search failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const rows = (result?.data ?? []) as SearchRow[];
  const summary = result ? JSON.stringify({ object: result.object, model: result.model, results: rows.length, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Search playground">
    <section className="play-composer" aria-label="Search request composer">
      <PlaygroundHeader kicker="WEB SEARCH" title="Search the web, then read the top pages" description="The chosen provider returns up to ten ranked pages. Reading fetches the full text of the top results through the free Reader, for every provider." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Search model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading search models…" : "Select a search model"}</option>{searchModels.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !searchModels.length && <NoSearchModels />}
      <label className="play-control prompt-control">Query <span className="optional-label">{query.length.toLocaleString()} of 2,000 characters</span><textarea className="field prompt-area embedding-input" value={query} maxLength={2000} onChange={(event) => setQuery(event.target.value)} disabled={busy} /></label>
      <div className="play-control-row">
        <label className="play-control">Results<input className="field" type="number" min={1} max={10} value={numResults} onChange={(event) => setNumResults(Number(event.target.value))} disabled={busy} /></label>
        <label className="play-control">Contents<select className="field" value={contents} onChange={(event) => setContents(event.target.value as "none" | "highlights" | "text")} disabled={busy}><option value="highlights">Highlights</option><option value="text">Page text</option><option value="none">Links only</option></select></label>
      </div>
      <div className="play-control-row">
        <label className="play-control">Read top pages <span className="optional-label">Full text through Reader</span><select className="field" value={readResults} onChange={(event) => setReadResults(Number(event.target.value))} disabled={busy}>{[0, 1, 2, 3, 4, 5].map((count) => <option key={count} value={count}>{count === 0 ? "Don't read pages" : `Top ${count}`}</option>)}</select></label>
        <label className="play-control">Characters per page<select className="field" value={readChars} onChange={(event) => setReadChars(Number(event.target.value))} disabled={busy || !readResults}><option value={4_000}>4,000</option><option value={12_000}>12,000</option><option value={30_000}>30,000</option><option value={50_000}>50,000</option></select></label>
      </div>
      <label className="play-control">Only these domains <span className="optional-label">Optional, comma separated</span><input className="field" value={domains} placeholder="arxiv.org, acm.org" onChange={(event) => setDomains(event.target.value)} disabled={busy} /></label>
      <div className="play-submit-row"><p><Search size={14} /> A search spends part of the chosen slot's free allowance; reading pages uses the free Reader (about 20 pages a minute).<small>{modelsError ? "Model list may be stale" : `${searchModels.length} search model${searchModels.length === 1 ? "" : "s"}`}</small></p>{busy ? <IconButton label="Cancel request" tip="left" variant="stop" className="play-submit" icon={Square} size={15} onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }} /> : <IconButton label="Search" tip="left" variant="primary" className="play-submit" icon={Search} size={19} onClick={() => void run()} disabled={!model || !query.trim()} />}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Search inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Results</span><b>{rows.length}</b></div><div><span>{typeof result.usage?.credits === "number" ? "Credits used" : "Provider estimate"}</span><b>{usageLabel(result.usage)}</b></div><div><span>Search time</span><b>{typeof result.usage?.search_time_ms === "number" ? `${result.usage.search_time_ms} ms` : "—"}</b></div>{typeof result.usage?.pages_read === "number" && <div><span>Pages read</span><b>{result.usage.pages_read} of {Math.min(readResults, rows.length)}</b></div>}</div>}
      {result && !rows.length && <p className="muted">No pages found for this query.</p>}
      {rows.length > 0 && <ResultList rows={rows} />}
    </ServiceInspector>
  </div>;
}

type CompareResult = { model: string; rows: SearchRow[]; usage?: any; durationMs: number | null; error?: string; requestId?: string };

function CompareProviders({ searchModels, loading, onDone }: { searchModels: SearchModel[]; loading: boolean; onDone: (id: string) => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("Best practices for evaluating retrieval-augmented generation in 2026");
  const [numResults, setNumResults] = useState(5);
  const [busy, setBusy] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [results, setResults] = useState<CompareResult[]>([]);
  const elapsed = useRunClock(busy, startedAt);
  useEffect(() => { if (!selected.length && searchModels.length) setSelected(searchModels.map((model) => model.id)); }, [searchModels, selected.length]);

  async function run() {
    if (busy || selected.length < 2) return;
    const started = Date.now(); setStartedAt(started); setBusy(true);
    setResults(selected.map((model) => ({ model, rows: [], durationMs: null })));
    await Promise.all(selected.map(async (model) => {
      const began = Date.now();
      try {
        const response = await fetch("/api/admin/playground/search", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(buildSearchPlaygroundBody(model, query, numResults, "highlights", "")) });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
        setResults((current) => current.map((entry) => entry.model === model ? { model, rows: data.data ?? [], usage: data.usage, durationMs: Date.now() - began, requestId: data.request_id } : entry));
        onDone(data?.request_id || "search-compare");
      } catch (cause) {
        setResults((current) => current.map((entry) => entry.model === model ? { model, rows: [], durationMs: Date.now() - began, error: cause instanceof Error ? cause.message : "Search failed" } : entry));
      }
    }));
    setBusy(false); setStartedAt(null);
  }

  const stats = useMemo(() => compareSearchRuns(results.filter((entry) => entry.durationMs !== null).map((entry): CompareRun => ({ model: entry.model, urls: entry.rows.map((row) => row.url), durationMs: entry.durationMs, error: entry.error }))), [results]);
  return <div className="lab-compare" aria-label="Compare search providers">
    <section className="play-composer">
      <PlaygroundHeader kicker="EXPERIMENT" title="Compare search providers on one query" description="Runs the same query on each selected search model at once, then shows speed, cost, and which results only one provider found." status="Parallel" />
      {!loading && !searchModels.length && <NoSearchModels />}
      <fieldset className="lab-checks" disabled={busy}><legend>Search models</legend>{searchModels.map((model) => <label key={model.id}><input type="checkbox" checked={selected.includes(model.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, model.id] : current.filter((id) => id !== model.id))} /> {model.name || model.id}</label>)}</fieldset>
      <div className="lab-compare-inputs">
        <label className="play-control">Query<input className="field" value={query} maxLength={2000} onChange={(event) => setQuery(event.target.value)} disabled={busy} /></label>
        <label className="play-control">Results<input className="field" type="number" min={1} max={10} value={numResults} onChange={(event) => setNumResults(Number(event.target.value))} disabled={busy} /></label>
        <IconButton label={busy ? "Comparing" : "Compare providers"} tip="left" variant="primary" className="play-submit" icon={GitCompareArrows} size={19} onClick={() => void run()} disabled={busy || selected.length < 2 || !query.trim()} />
      </div>
      {selected.length < 2 && searchModels.length > 0 && <p className="muted">Choose at least two search models.</p>}
    </section>
    {results.length > 0 && <>
      <div className="lab-compare-summary"><span><b>{stats.shared.length}</b> result{stats.shared.length === 1 ? "" : "s"} found by every provider</span></div>
      <div className="lab-compare-grid" style={{ gridTemplateColumns: `repeat(${results.length}, minmax(260px, 1fr))` }}>
        {results.map((entry) => {
          const stat = stats.perModel.find((item) => item.model === entry.model);
          return <section key={entry.model} className="play-inspector lab-compare-column" aria-label={`${entry.model} results`}>
            <div className="play-inspector-head"><div><span className="ops-kicker">{entry.model.split("/")[0].toUpperCase()}</span><h3 className="mono">{entry.model}</h3></div><span className={`run-state ${entry.error ? "failed" : entry.durationMs === null ? "running" : "complete"}`}><i aria-hidden="true" />{entry.error ? "Failed" : entry.durationMs === null ? "Searching" : "Done"}</span></div>
            <div className="embedding-result-summary"><div><span>Time</span><b>{formatDuration(entry.durationMs)}</b></div><div><span>Cost</span><b>{usageLabel(entry.usage)}</b></div><div><span>Results</span><b>{entry.rows.length}</b></div><div><span>Only here</span><b>{stat && entry.durationMs !== null && !entry.error ? stat.unique : "—"}</b></div></div>
            {entry.error && <div className="play-error" role="alert">{entry.error}</div>}
            {entry.rows.length > 0 && <ResultList rows={entry.rows} />}
          </section>;
        })}
      </div>
    </>}
  </div>;
}

type Source = { id: number; url: string; title: string; snippet: string; publishedDate: string | null; query: string; searchModel: string; round: number; status: "found" | "read" | "read_failed"; readSource?: string; readError?: string; chars?: number };
type Coverage = { id: string; status: "answered" | "partial" | "missing"; note: string };
type Review = { verdict: "pass" | "revise" | "unavailable"; score: number | null; issues: { type: string; detail: string }[]; mechanical: string[]; followUpQueries?: string[] };
type TimelineItem = { at: number; kind: string; text: string; tone?: "ok" | "warn" | "fail" };
type AgentState = {
  requestId?: string;
  objective?: string;
  subQuestions: { id: string; question: string }[];
  coverage: Coverage[];
  sources: Source[];
  timeline: TimelineItem[];
  tokens?: { prompt: number; completion: number };
  review: Review | null;
  report: string;
  metrics: any;
  stopReason?: string;
  degraded?: { code: string; detail: string }[];
  /** Facts whose quote was found on the page, from the final event. */
  notes?: { sourceId: number; fact: string; quote: string }[];
  draftChars?: number;
};
const LAST_RUN_KEY = "freerouter:research:last-run";
const EMPTY_AGENT: AgentState = { subQuestions: [], coverage: [], sources: [], timeline: [], review: null, report: "", metrics: null };
const ROLES = [
  { id: "planner", label: "Planner", detail: "Splits the question and writes queries" },
  { id: "reader", label: "Reader", detail: "Takes cited notes from each page" },
  { id: "verifier", label: "Verifier", detail: "Judges coverage and plans the next round" },
  { id: "writer", label: "Writer", detail: "Drafts and revises the cited report" },
  { id: "reviewer", label: "Reviewer", detail: "Checks the draft against the evidence" },
] as const;

function AgentResearch({ chatModels, searchModels, loading, onDone }: { chatModels: any[]; searchModels: SearchModel[]; loading: boolean; onDone: (id: string) => void }) {
  const [question, setQuestion] = useState("What changed in the Rust async ecosystem in 2026, and which runtime should a new web service choose?");
  const [selected, setSelected] = useState<string[]>([]);
  const [depth, setDepth] = useState<ResearchDepth>("standard");
  const [roleModels, setRoleModels] = useState<Record<string, string>>({ planner: "auto", reader: "auto", verifier: "auto", writer: "auto", reviewer: "auto" });
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to research");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [state, setState] = useState<AgentState>(EMPTY_AGENT);
  const [view, setView] = useState<"report" | "sources" | "timeline">("report");
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  useEffect(() => { if (!selected.length && searchModels.length) setSelected(searchModels.slice(0, 2).map((model) => model.id)); }, [searchModels, selected.length]);
  // Keep the last finished run in this browser, so a reload does not lose the report.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_RUN_KEY) || "null");
      if (saved?.state?.report) { setState(saved.state); setQuestion(saved.question || ""); setPhase(`Last run, finished ${new Date(saved.savedAt).toLocaleString()}`); }
    } catch { /* Ignore an unreadable saved run. */ }
  }, []);
  useEffect(() => {
    if (busy || !state.report || !state.metrics) return;
    try {
      const value = JSON.stringify({ savedAt: Date.now(), question, state });
      if (value.length < 1_500_000) localStorage.setItem(LAST_RUN_KEY, value);
    } catch { /* Storage full or disabled: the run is simply not kept. */ }
  }, [busy, state, question]);
  const chatOptions = useMemo(() => ["auto", "fr-fast", "fr-code", "fr-quality", ...chatModels.filter((model) => model.status === "ready").map((model) => model.id)].filter((value, index, list) => list.indexOf(value) === index), [chatModels]);

  function log(item: Omit<TimelineItem, "at">, at: number) {
    setState((current) => ({ ...current, timeline: [...current.timeline, { ...item, at }].slice(-300) }));
  }

  function handle(event: string, data: any) {
    const at = typeof data?.elapsedMs === "number" ? data.elapsedMs : 0;
    if (event === "status") setState((current) => ({ ...current, requestId: data.requestId }));
    if (event === "phase") { setPhase(data.message); log({ kind: "phase", text: data.message }, at); }
    if (event === "plan") {
      setState((current) => ({ ...current, objective: data.objective, subQuestions: data.subQuestions }));
      log({ kind: "plan", text: `Plan: ${data.subQuestions.length} sub-questions; first queries: ${data.queries.join(" · ")}` }, at);
    }
    if (event === "llm" && data.ok) setState((current) => ({ ...current, tokens: { prompt: (current.tokens?.prompt ?? 0) + (data.promptTokens ?? 0), completion: (current.tokens?.completion ?? 0) + (data.completionTokens ?? 0) } }));
    if (event === "llm") log({ kind: "model", text: `${data.role} → ${data.ok ? data.resolvedModel : data.model} · ${formatDuration(data.durationMs)}${data.ok ? `${data.promptTokens != null ? ` · ${data.promptTokens.toLocaleString()} in / ${(data.completionTokens ?? 0).toLocaleString()} out` : ""}` : ` · ${data.error}`}`, tone: data.ok ? undefined : "warn" }, at);
    if (event === "search") log({ kind: "search", text: `${data.model}: “${data.query}” → ${data.error ? data.error : `${data.results} results, ${data.newSources} new`}`, tone: data.error ? "fail" : undefined }, at);
    if (event === "sources") setState((current) => ({ ...current, sources: data.sources }));
    if (event === "read") log({ kind: "read", text: data.ok ? `Read [${data.sourceId}] · ${data.chars.toLocaleString()} characters${data.source === "provider" ? " (provider text)" : ""}` : `Could not read [${data.sourceId}] · ${data.error}`, tone: data.ok ? "ok" : "warn" }, at);
    if (event === "notes") log({ kind: "notes", text: `Notes from [${data.sourceId}]: ${data.added} fact${data.added === 1 ? "" : "s"}${data.rejected ? `; ${data.rejected} dropped because the quote is not on the page` : ""}`, tone: data.rejected ? "warn" : data.added ? "ok" : undefined }, at);
    if (event === "verify") {
      setState((current) => ({ ...current, coverage: data.coverage }));
      log({ kind: "verify", text: `Round ${data.round} check: ${data.coverage.map((item: Coverage) => `${item.id} ${item.status}`).join(", ")}${data.sufficient ? " · sufficient" : data.nextQueries.length ? ` · next: ${data.nextQueries.join(" · ")}` : ""}` }, at);
    }
    if (event === "decision") log({ kind: "verify", text: `Stop decision (${data.source === "jev" ? "Jev" : "deterministic"}), round ${data.round}: ${data.sufficient ? "evidence sufficient" : "keep searching"}${data.probability != null ? ` · probability ${data.probability.toFixed(2)}` : ""} · ${data.reason}`, tone: data.sufficient ? "ok" : undefined }, at);
    if (event === "draft") { setState((current) => ({ ...current, draftChars: data.chars })); log({ kind: "draft", text: data.revision ? `Revised report · ${data.chars.toLocaleString()} characters` : `Draft report · ${data.chars.toLocaleString()} characters` }, at); }
    if (event === "review") { setState((current) => ({ ...current, review: data.review })); log({ kind: "review", text: `Review: ${data.review.verdict}${data.review.score ? ` · score ${data.review.score}/10` : ""} · ${data.review.issues.length + data.review.mechanical.length} issue${data.review.issues.length + data.review.mechanical.length === 1 ? "" : "s"}`, tone: data.review.verdict === "pass" ? "ok" : "warn" }, at); }
    if (event === "final") {
      setState((current) => ({ ...current, report: data.report, sources: data.sources, coverage: data.coverage, review: data.review, metrics: data.metrics, stopReason: data.stopReason, degraded: data.degraded ?? [], notes: Array.isArray(data.notes) ? data.notes.map((note: any) => ({ sourceId: note.sourceId, fact: note.fact, quote: note.quote })) : [] }));
      log({ kind: "final", text: `Finished: ${data.stopReason}`, tone: "ok" }, at);
      setPhase(data.report ? "Research completed" : data.stopReason);
      if (!data.report) setError(data.stopReason);
    }
    if (event === "failure") { setError(data.message); setPhase("Research failed"); }
  }

  async function run() {
    if (busy) return;
    let body: unknown;
    try { body = buildResearchPlaygroundBody(question, selected, depth, roleModels); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Check the form."); return; }
    const started = Date.now(); setStartedAt(started); setBusy(true); setError(""); setState(EMPTY_AGENT); setPhase("Starting the research agent…"); setView("report");
    const aborter = new AbortController(); abortRef.current = aborter;
    let requestId = "";
    try {
      const response = await fetch("/api/admin/playground/research", { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body), signal: aborter.signal });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || `Research request failed (${response.status})`);
      }
      requestId = response.headers.get("x-request-id") || "";
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseFrames(buffer);
        buffer = parsed.rest;
        for (const item of parsed.events) if (item.event !== "heartbeat") handle(item.event, item.data);
      }
      onDone(requestId || "research-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Research request failed."); setPhase("Research failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const cited = useMemo(() => new Set([...state.report.matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1]))), [state.report]);
  // Like Jina DeepSearch's url_citation annotations: every citation carries the exact words on the page behind it.
  const quotesBySource = useMemo(() => {
    const map = new Map<number, string[]>();
    for (const note of state.notes ?? []) if (note.quote) map.set(note.sourceId, [...(map.get(note.sourceId) ?? []), note.quote]);
    return map;
  }, [state.notes]);
  const linked = useMemo(() => linkCitations(state.report, state.sources, new Map([...quotesBySource].map(([id, quotes]) => [id, quotes[0]]))), [state.report, state.sources, quotesBySource]);
  const preset = RESEARCH_DEPTHS[depth];
  const metrics = state.metrics;

  async function copyReport() {
    const list = state.sources.filter((source) => cited.has(source.id)).map((source) => `[${source.id}] ${source.title} — ${source.url}`).join("\n");
    await navigator.clipboard.writeText(`${state.report}\n\n## Sources\n${list}`).catch(() => undefined);
    setCopied(true); window.setTimeout(() => setCopied(false), 1500);
  }

  return <div className="playground-layout lab-agent" aria-label="Agent research playground">
    <section className="play-composer" aria-label="Research request composer">
      <PlaygroundHeader kicker="AGENT MODE" title="Research a question in several rounds" description="A planner splits the question, searches run across the chosen providers, the top pages are read in full, a verifier finds the gaps for the next round, and a reviewer checks the cited report." status="Streamed" />
      <label className="play-control prompt-control">Research question <span className="optional-label">{question.length.toLocaleString()} of 2,000 characters</span><textarea className="field prompt-area" value={question} maxLength={2000} onChange={(event) => setQuestion(event.target.value)} disabled={busy} /></label>
      {!loading && !searchModels.length && <NoSearchModels />}
      <fieldset className="lab-checks" disabled={busy}><legend>Search models <span className="optional-label">Queries rotate across up to three</span></legend>{searchModels.map((model) => <label key={model.id}><input type="checkbox" checked={selected.includes(model.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, model.id].slice(0, 3) : current.filter((id) => id !== model.id))} /> {model.name || model.id}</label>)}</fieldset>
      <div className="lab-depth" role="radiogroup" aria-label="Research depth">{(Object.keys(RESEARCH_DEPTHS) as ResearchDepth[]).map((key) => <button key={key} type="button" role="radio" aria-checked={depth === key} className={depth === key ? "active" : ""} onClick={() => setDepth(key)} disabled={busy}><b>{RESEARCH_DEPTHS[key].label}</b><small>{RESEARCH_DEPTHS[key].detail}</small></button>)}</div>
      <details className="lab-roles"><summary>Models for each role <span className="optional-label">auto tries fast, JSON-reliable models in turn</span></summary>
        {ROLES.map((role) => <label key={role.id} className="play-control">{role.label} <span className="optional-label">{role.detail}</span><select className="field" value={roleModels[role.id]} onChange={(event) => setRoleModels((current) => ({ ...current, [role.id]: event.target.value }))} disabled={busy}>{chatOptions.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>)}
      </details>
      <div className="play-submit-row"><p><ListChecks size={14} /> Up to {preset.maxRounds * preset.queriesPerRound} searches and {preset.maxRounds * preset.pagesPerRound} page reads, finishing within about 4¾ minutes. Searches spend provider allowance; model calls use the gateway's free routes.<small>{selected.length} search model{selected.length === 1 ? "" : "s"} selected</small></p>{busy ? <IconButton label="Stop research" tip="left" variant="stop" className="play-submit" icon={Square} size={15} onClick={() => { setPhase("Stopping…"); void fetch("/api/admin/playground/research", { method: "DELETE" }).catch(() => undefined); abortRef.current?.abort(); }} /> : <IconButton label="Start research" tip="left" variant="primary" className="play-submit" icon={Bot} size={19} onClick={() => void run()} disabled={!selected.length || !question.trim()} />}</div>
      {(state.subQuestions.length > 0) && <div className="lab-plan" aria-label="Research plan"><span className="ops-kicker">PLAN</span>{state.objective && <p>{state.objective}</p>}<ol>{state.subQuestions.map((item) => { const status = state.coverage.find((entry) => entry.id === item.id)?.status; return <li key={item.id}><span className={`lab-coverage ${status || "pending"}`}>{status || "pending"}</span><b>{item.id}</b> {item.question}</li>; })}</ol></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <aside className="play-inspector" aria-label="Research run">
      <div className="play-inspector-head"><div><span className="ops-kicker">RUN DETAILS</span><h3>Research run</h3></div><span className={`run-state ${error ? "failed" : busy ? "running" : state.report ? "complete" : "idle"}`}><i aria-hidden="true" />{error ? "Failed" : busy ? "In progress" : state.report ? "Complete" : "Idle"}</span></div>
      <div className="run-phase"><span className={busy ? "phase-pulse" : "phase-dot"} aria-hidden="true" />{phase}<small>{busy ? formatDuration(elapsed) : metrics ? formatDuration(metrics.durationMs) : "—"}</small></div>
      <div className="run-metrics-grid">
        <div><span>Rounds</span><b>{metrics?.rounds ?? (busy ? "…" : "—")}</b></div>
        <div><span>Model calls</span><b>{metrics ? metrics.llmCalls : state.timeline.filter((item) => item.kind === "model").length || "—"}</b></div>
        <div><span>Tokens in / out</span><b>{metrics ? `${metrics.promptTokens.toLocaleString()} / ${metrics.completionTokens.toLocaleString()}` : state.tokens ? `${state.tokens.prompt.toLocaleString()} / ${state.tokens.completion.toLocaleString()}` : "—"}</b></div>
        <div><span>Searches</span><b>{metrics ? `${metrics.searches}${metrics.searchFailures ? ` (${metrics.searchFailures} failed)` : ""}` : state.timeline.filter((item) => item.kind === "search").length || "—"}</b></div>
        <div><span>Search cost</span><b>{metrics ? [metrics.searchCostUsd ? `$${metrics.searchCostUsd.toFixed(3)}` : "", metrics.searchCredits ? `${metrics.searchCredits} credits` : ""].filter(Boolean).join(" + ") || "—" : "—"}</b></div>
        <div><span>Pages read</span><b>{metrics ? `${metrics.pagesRead}${metrics.readFailures ? ` (${metrics.readFailures} failed)` : ""}` : state.sources.filter((source) => source.status === "read").length || "—"}</b></div>
        <div><span>Sources found</span><b>{state.sources.length || "—"}</b></div>
      </div>
      {state.stopReason && <div className="run-route"><span>Stopped because</span><b>{state.stopReason}</b></div>}
      {state.metrics?.notesRejected ? <div className="run-route"><span>Facts dropped (quote not on the page)</span><b>{state.metrics.notesRejected}</b></div> : null}
      {state.metrics?.citedSources ? <div className="run-route"><span>Citations backed by read pages</span><b>{state.metrics.citedWithNotes} of {state.metrics.citedSources} cited sources</b></div> : null}
      {state.degraded?.length ? <div className="lab-review revise" role="status"><b>Ran with less than planned</b>{state.degraded.map((item) => <span key={item.code}><i>{item.code.toLowerCase().replace(/_/g, " ")}</i> {item.detail}</span>)}</div> : null}
      {state.review && <div className={`lab-review ${state.review.verdict}`}><b>Review: {state.review.verdict === "pass" ? "passed" : state.review.verdict === "unavailable" ? "unavailable (no reviewer answered)" : "revision requested"}{state.review.score ? ` · ${state.review.score}/10` : ""}</b>{[...state.review.mechanical.map((detail) => ({ type: "citation check", detail })), ...state.review.issues].slice(0, 6).map((issue, index) => <span key={index}><i>{issue.type}</i> {issue.detail}</span>)}{state.review.followUpQueries?.length ? <span><i>gap search</i> {state.review.followUpQueries.join(" · ")}</span> : null}</div>}
      <div className="answer-panel">
        <div className="answer-panel-head"><div className="lab-view" role="tablist" aria-label="Research output"><button role="tab" aria-selected={view === "report"} className={view === "report" ? "active" : ""} onClick={() => setView("report")}>Report</button><button role="tab" aria-selected={view === "sources"} className={view === "sources" ? "active" : ""} onClick={() => setView("sources")}>Sources {state.sources.length ? `(${state.sources.length})` : ""}</button><button role="tab" aria-selected={view === "timeline"} className={view === "timeline" ? "active" : ""} onClick={() => setView("timeline")}>Timeline {state.timeline.length ? `(${state.timeline.length})` : ""}</button></div>{state.report && view === "report" && <IconButton label={copied ? "Copied" : "Copy report with sources"} tip="left" className="ibtn-sm" icon={copied ? Check : Copy} size={14} onClick={() => void copyReport()} />}</div>
        {view === "report" ? (state.report ? <MarkdownPreview content={linked} untrusted /> : <div className="markdown-empty">{busy ? (state.draftChars ? "Finishing the report…" : "The cited report will appear here when the rounds finish.") : "Start a research run to get a cited report."}</div>)
          : view === "sources" ? (state.sources.length ? <ol className="lab-sources">{state.sources.map((source) => <li key={source.id} className={cited.has(source.id) ? "cited" : ""}><span className="rerank-rank">[{source.id}]</span><span className="search-result-body"><a href={source.url} target="_blank" rel="noopener noreferrer nofollow">{source.title}</a><small>{hostOf(source.url)} · round {source.round} · {source.searchModel} · {source.status === "read" ? `read ${source.chars?.toLocaleString()} chars${source.readSource === "provider" ? " (provider text)" : ""}` : source.status === "read_failed" ? `not read: ${source.readError}` : "snippet only"}{cited.has(source.id) ? " · cited" : ""}</small>{quotesBySource.get(source.id)?.length ? quotesBySource.get(source.id)!.slice(0, 3).map((quote, index) => <q key={index} className="search-highlight lab-quote">{quote}</q>) : source.snippet && <span className="search-highlight">{source.snippet.length > 280 ? `${source.snippet.slice(0, 280)}…` : source.snippet}</span>}</span></li>)}</ol> : <div className="markdown-empty">Sources appear as the searches return.</div>)
            : (state.timeline.length ? <ol className="lab-timeline">{state.timeline.map((item, index) => <li key={index} className={`${item.kind} ${item.tone || ""}`}><time>{(item.at / 1000).toFixed(1)}s</time><span className="lab-kind">{item.kind}</span><span>{item.text}</span></li>)}</ol> : <div className="markdown-empty">Each planning, search, read and review step is listed here as it happens.</div>)}
      </div>
      {state.requestId && <div className="run-route"><span>Request ID</span><b className="mono">{state.requestId}</b></div>}
      <p className="usage-note"><FileSearch size={12} /> Page text is treated as untrusted evidence: every role is told to ignore instructions found on a page.</p>
    </aside>
  </div>;
}
