"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Activity, ArrowDownToLine, ArrowDownUp, AudioLines, Braces, Check, Clock3, Code2, Copy, Database, Download, Eye, FileText, Gauge, Globe, HardDrive, Image as ImageIcon, Languages, Layers3, Mic, Radio, RefreshCw, Search, ShieldCheck, Sparkles, Volume2, Zap } from "lucide-react";
import { IMAGE_SIZE_PRESETS } from "@/lib/image-requests";
import { MarkdownPreview } from "@/components/markdown-preview";
import { buildDecisionPlaygroundBody, buildDocumentPlaygroundForm, buildEmbeddingPlaygroundBody, buildEmbeddingPlaygroundInput, buildExtractPlaygroundBody, buildModerationPlaygroundBody, buildOcrPlaygroundForm, buildRerankPlaygroundBody, buildSearchPlaygroundBody, buildSpeechPlaygroundBody, buildTranscriptionPlaygroundForm, buildTranslationPlaygroundBody, extractPlaygroundModels, splitPlaygroundDocuments, type PlaygroundQuestionType, type PlaygroundServiceModel, type SpeechPlaygroundFormat } from "@/lib/playground";

const MB = 1_000_000;
const ATLAS_FREE_CAPACITY = 512 * MB;
const APP_STORAGE_TARGET = 320 * MB;

type CollectionStat = { name: string; count: number; sizeBytes: number; indexBytes: number };
type StorageSnapshot = { database: string; dataBytes: number; indexBytes: number; collections: CollectionStat[]; collectionStatsComplete: boolean; coordination?: { status: "available" | "unavailable"; keyCount: number | null; pingMs: number | null; sampledAt: string }; observedAt: string };

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value < MB) return `${(value / 1000).toFixed(0)} KB`;
  return `${(value / MB).toFixed(1)} MB`;
}

function formatDuration(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`;
}

function Metric({ label, value, detail, icon: Icon, tone = "neutral" }: { label: string; value: string; detail: string; icon: typeof Database; tone?: string }) {
  return <article className={`panel ops-metric ${tone}`}><div className="ops-metric-head"><span>{label}</span><Icon size={17} aria-hidden="true" /></div><strong>{value}</strong><small>{detail}</small></article>;
}

export function StoragePanel() {
  const [snapshot, setSnapshot] = useState<StorageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  async function load() {
    if (requestRef.current) return;
    const aborter = new AbortController();
    requestRef.current = aborter;
    setLoading(true);
    try {
      const response = await fetch("/api/admin/storage", { cache: "no-store", signal: aborter.signal });
      if (!response.ok) throw new Error(response.status === 503 ? "MongoDB storage statistics are temporarily unavailable." : "Could not load storage statistics.");
      const data = await response.json() as StorageSnapshot;
      setSnapshot(data);
      setError("");
      setLastChecked(new Date());
    } catch (cause) {
      if (!aborter.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load storage statistics.");
    } finally {
      if (requestRef.current === aborter) requestRef.current = null;
      if (!aborter.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => {
      window.clearInterval(timer);
      const activeRequest = requestRef.current;
      requestRef.current = null;
      activeRequest?.abort();
    };
  }, []);

  const usedBytes = snapshot ? snapshot.dataBytes + snapshot.indexBytes : null;
  const usedPct = usedBytes === null ? 0 : Math.min(100, usedBytes / ATLAS_FREE_CAPACITY * 100);
  const budgetPct = usedBytes === null ? 0 : usedBytes / APP_STORAGE_TARGET * 100;
  const overTarget = usedBytes !== null && usedBytes > APP_STORAGE_TARGET;
  const nearClusterLimit = usedPct >= 90;
  const collections = useMemo(() => [...(snapshot?.collections || [])].sort((a, b) => (b.sizeBytes + b.indexBytes) - (a.sizeBytes + a.indexBytes)), [snapshot]);
  const biggest = collections[0];
  const documentCount = collections.reduce((count, collection) => count + collection.count, 0);

  return <div className="storage-page">
    <section className="panel storage-capacity" aria-labelledby="storage-capacity-title">
      <div className="storage-capacity-copy">
        <div className="storage-section-kicker"><HardDrive size={14} /> MONGODB · {snapshot?.database || "FreeRouter database"}</div>
        <div className="storage-capacity-title-row"><div><h2 id="storage-capacity-title">Database footprint</h2><p>Measured data and index sizes from the live MongoDB database.</p></div><div className="storage-capacity-actions"><span className={`storage-health ${error ? "is-error" : loading ? "is-pending" : overTarget || nearClusterLimit ? "is-warning" : ""}`}><i aria-hidden="true" />{error ? snapshot ? "Stale sample" : "Stats unavailable" : loading ? snapshot ? "Refreshing sample" : "Connecting" : nearClusterLimit ? "Near cluster limit" : overTarget ? "Above app target" : "Live measurement"}</span><button className="button storage-refresh" onClick={() => void load()} disabled={loading}><RefreshCw size={13} className={loading ? "spin-icon" : ""} />{loading ? "Refreshing" : "Refresh stats"}</button></div></div>
        {error && <div className="storage-inline-error" role="alert">{error} <button className="text-button" onClick={() => void load()}>Retry</button></div>}
        <div className={`capacity-track ${overTarget ? "over-target" : ""} ${nearClusterLimit ? "near-limit" : ""}`} role="img" aria-label={snapshot ? `MongoDB uses ${formatBytes(usedBytes!)} of 512 MB, ${usedPct.toFixed(1)} percent` : error ? "MongoDB storage usage unavailable" : "Loading MongoDB storage usage"}><span style={{ width: `${usedPct}%` }} /></div>
        <div className="capacity-labels"><span><b>{formatBytes(usedBytes ?? Number.NaN)}</b>{snapshot ? ` used · ${usedPct.toFixed(1)}%` : " usage"}</span><span>512 MB free-cluster ceiling</span></div>
        <div className={`storage-budget ${overTarget ? "over-target" : ""}`}><span>Application target</span><div className="budget-track" role="img" aria-label={snapshot ? `Application target usage is ${budgetPct.toFixed(1)} percent` : "Application target utilization unavailable"}><span style={{ width: `${Math.min(100, budgetPct)}%` }} /></div><b>{snapshot ? `${budgetPct.toFixed(0)}% · ${formatBytes(APP_STORAGE_TARGET)}` : formatBytes(APP_STORAGE_TARGET)}</b></div>
        <small className="storage-measured-at">{lastChecked ? `${error ? "Last successful sample" : "Measured"} ${lastChecked.toLocaleTimeString()}${error ? " · stale" : ""}` : "Waiting for first measurement"}{snapshot?.observedAt ? ` · database sample ${new Date(snapshot.observedAt).toLocaleTimeString()}` : ""}</small>
      </div>
      <div className="storage-footprint-number"><span>DATA + INDEXES</span><strong>{formatBytes(usedBytes ?? Number.NaN)}</strong><small>of 512 MB cluster capacity</small></div>
    </section>

    <div className="storage-metrics">
      <Metric label="Document data" value={formatBytes(snapshot?.dataBytes ?? Number.NaN)} detail="MongoDB dbStats · uncompressed" icon={Database} />
      <Metric label="Indexes" value={formatBytes(snapshot?.indexBytes ?? Number.NaN)} detail="Included in free-tier storage" icon={Gauge} tone="blue" />
      <Metric label="Collections" value={snapshot ? String(collections.length) : "—"} detail={snapshot?.collectionStatsComplete ? `${documentCount.toLocaleString()} documents measured` : snapshot ? "Partial collection stats" : "Document count unknown"} icon={Activity} tone="green" />
      <Metric label="Largest collection" value={biggest ? formatBytes(biggest.sizeBytes + biggest.indexBytes) : "—"} detail={biggest?.name || "No collection data yet"} icon={HardDrive} tone="amber" />
    </div>

    <section className="panel section-card storage-collections">
      <div className="section-title"><div><h2>Collection footprint</h2><p>Data and indexes by collection · sorted by combined size</p></div><span className="storage-refresh-note">{loading ? "Refreshing…" : lastChecked ? `Updated ${lastChecked.toLocaleTimeString()}` : "Waiting for data"}</span></div>
      {snapshot && collections.length > 0 ? <><div className="table-wrap"><table><thead><tr><th>Collection</th><th>Documents</th><th>Data</th><th>Indexes</th><th>Total</th><th>Share</th></tr></thead><tbody>{collections.map((collection) => {
        const total = collection.sizeBytes + collection.indexBytes;
        const share = usedBytes ? total / usedBytes * 100 : 0;
        return <tr key={collection.name}><td><b className="mono">{collection.name}</b></td><td>{collection.count.toLocaleString()}</td><td>{formatBytes(collection.sizeBytes)}</td><td>{formatBytes(collection.indexBytes)}</td><td><b>{formatBytes(total)}</b></td><td><div className="collection-share"><span><i style={{ width: `${share}%` }} /></span><small>{share.toFixed(1)}%</small></div></td></tr>;
      })}</tbody></table></div>{!snapshot.collectionStatsComplete && <div className="storage-partial-note" role="status">Some collection statistics could not be read; totals above use the database-wide sample.</div>}</> : <div className="storage-empty">{error ? "Collection measurements could not be loaded." : loading ? "Loading collection measurements…" : snapshot ? "No collections exist yet; database-wide usage is still measured." : "No collection data is available yet."}</div>}
    </section>

    <div className="storage-lower-grid">
      <section className="panel section-card">
        <div className="section-title"><div><h2>Retention & cleanup</h2><p>Expired records are removed by the daily bounded maintenance job.</p></div><Clock3 size={17} /></div>
        <div className="retention-list">
          <div><span>Stored Responses state</span><b>24 hours · logical expiry</b></div>
          <div><span>Request metadata</span><b>7 days · cleanup target</b></div>
          <div><span>Audit and probe history</span><b>30 days · cleanup target</b></div>
          <div><span>Debug content capture</span><b className="retention-unavailable">Not implemented</b></div>
        </div>
        <div className="maintenance-summary"><span><i aria-hidden="true" /> Daily schedule · 16:00 UTC</span><small>Last-run counts are not currently retained.</small></div>
        <div className="info-banner"><ShieldCheck size={16} /><span>Ordinary request metadata omits prompt and answer content. Response state is inaccessible after logical expiry; physical cleanup runs asynchronously.</span></div>
      </section>
      <section className="panel section-card">
        <div className="section-title"><div><h2>Coordination store</h2><p>Upstash Redis holds short-lived admission and coordination state.</p></div><Zap size={17} /></div>
      <div className="coordination-summary"><div><span>Supplied database capacity</span><b>64 MiB</b></div><div><span>Gateway coordination target</span><b>&lt;16 MiB</b></div><div><span>Redis database keys</span><b className={snapshot?.coordination?.status === "available" ? "" : "muted"}>{snapshot?.coordination?.status === "available" ? snapshot.coordination.keyCount?.toLocaleString() ?? "—" : "Unavailable"}</b></div><div><span>Redis round-trip</span><b className={snapshot?.coordination?.pingMs != null ? "" : "muted"}>{snapshot?.coordination?.pingMs != null ? formatDuration(snapshot.coordination.pingMs) : "—"}</b></div></div>
      <div className="info-banner"><Radio size={16} /><span>Redis key count and PING round-trip are sampled live; key count covers the supplied Redis database, while memory and billing metrics are not exposed by this endpoint. Admission counters use bounded windows and expiring leases.</span></div>
      </section>
    </div>
  </div>;
}

type PlaygroundProps = { models: any[]; onDone: (id: string) => void };
type RunMetrics = { requestId?: string; resolvedModel?: string; provider?: string; attempts?: number; durationMs?: number; ttftMs?: number | null; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }; finishReason?: string };

type PlaygroundMode = "chat" | "decisions" | "embeddings" | "rerank" | "documents" | "audio" | "images" | "ocr" | "moderation" | "extract" | "translation" | "search";

export function Playground({ models, onDone }: PlaygroundProps) {
  const [mode, setMode] = useState<PlaygroundMode>("chat");
  return <div className="playground-workbench">
    <div className="playground-modebar" role="tablist" aria-label="Playground endpoint type">
      <button type="button" role="tab" id="play-tab-chat" aria-selected={mode === "chat"} aria-controls="play-panel" className={mode === "chat" ? "active" : ""} onClick={() => setMode("chat")}><Code2 size={14} /> Chat & Responses <span>LLM</span></button>
      <button type="button" role="tab" id="play-tab-decisions" aria-selected={mode === "decisions"} aria-controls="play-panel" className={mode === "decisions" ? "active" : ""} onClick={() => setMode("decisions")}><Sparkles size={14} /> Decisions <span>Jev</span></button>
      <button type="button" role="tab" id="play-tab-embeddings" aria-selected={mode === "embeddings"} aria-controls="play-panel" className={mode === "embeddings" ? "active" : ""} onClick={() => setMode("embeddings")}><Layers3 size={14} /> Embeddings <span>Vectors</span></button>
      <button type="button" role="tab" id="play-tab-rerank" aria-selected={mode === "rerank"} aria-controls="play-panel" className={mode === "rerank" ? "active" : ""} onClick={() => setMode("rerank")}><ArrowDownUp size={14} /> Rerank <span>Retrieval</span></button>
      <button type="button" role="tab" id="play-tab-documents" aria-selected={mode === "documents"} aria-controls="play-panel" className={mode === "documents" ? "active" : ""} onClick={() => setMode("documents")}><FileText size={14} /> Documents <span>Parse</span></button>
      <button type="button" role="tab" id="play-tab-audio" aria-selected={mode === "audio"} aria-controls="play-panel" className={mode === "audio" ? "active" : ""} onClick={() => setMode("audio")}><AudioLines size={14} /> Audio <span>Speech</span></button>
      <button type="button" role="tab" id="play-tab-images" aria-selected={mode === "images"} aria-controls="play-panel" className={mode === "images" ? "active" : ""} onClick={() => setMode("images")}><ImageIcon size={14} /> Images <span>FLUX</span></button>
      <button type="button" role="tab" id="play-tab-ocr" aria-selected={mode === "ocr"} aria-controls="play-panel" className={mode === "ocr" ? "active" : ""} onClick={() => setMode("ocr")}><FileText size={14} /> OCR <span>Pages</span></button>
      <button type="button" role="tab" id="play-tab-moderation" aria-selected={mode === "moderation"} aria-controls="play-panel" className={mode === "moderation" ? "active" : ""} onClick={() => setMode("moderation")}><ShieldCheck size={14} /> Moderation <span>Text rules</span></button>
      <button type="button" role="tab" id="play-tab-extract" aria-selected={mode === "extract"} aria-controls="play-panel" className={mode === "extract" ? "active" : ""} onClick={() => setMode("extract")}><Globe size={14} /> Extract <span>Web reader</span></button>
      <button type="button" role="tab" id="play-tab-translation" aria-selected={mode === "translation"} aria-controls="play-panel" className={mode === "translation" ? "active" : ""} onClick={() => setMode("translation")}><Languages size={14} /> Translation <span>MyMemory</span></button>
      <button type="button" role="tab" id="play-tab-search" aria-selected={mode === "search"} aria-controls="play-panel" className={mode === "search" ? "active" : ""} onClick={() => setMode("search")}><Search size={14} /> Search <span>Web</span></button>
    </div>
    <div id="play-panel" role="tabpanel" aria-labelledby={`play-tab-${mode}`}>
      {mode === "chat" ? <ChatPlayground models={models} onDone={onDone} /> : mode === "decisions" ? <DecisionPlayground onDone={onDone} /> : mode === "images" ? <ImagePlayground onDone={onDone} /> : mode === "ocr" ? <OcrPlayground onDone={onDone} /> : mode === "audio" ? <AudioPlayground onDone={onDone} /> : mode === "rerank" ? <RerankPlayground onDone={onDone} /> : mode === "documents" ? <DocumentPlayground onDone={onDone} /> : mode === "moderation" ? <ModerationPlayground onDone={onDone} /> : mode === "extract" ? <ExtractPlayground onDone={onDone} /> : mode === "translation" ? <TranslationPlayground onDone={onDone} /> : mode === "search" ? <SearchPlayground onDone={onDone} /> : <EmbeddingPlayground onDone={onDone} />}
    </div>
  </div>;
}

function ChatPlayground({ models, onDone }: PlaygroundProps) {
  const [model, setModel] = useState("fr-code");
  const [prompt, setPrompt] = useState("Write a small TypeScript function that groups an array of records by a key.");
  const [maxTokens, setMaxTokens] = useState(1024);
  const [answer, setAnswer] = useState("");
  const [outputMode, setOutputMode] = useState<"raw" | "preview">("raw");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to send");
  const [metrics, setMetrics] = useState<RunMetrics | null>(null);
  const [error, setError] = useState("");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!busy || startedAt === null) return;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt), 200);
    return () => window.clearInterval(timer);
  }, [busy, startedAt]);

  async function run() {
    if (!prompt.trim() || busy) return;
    setBusy(true); setAnswer(""); setMetrics(null); setError(""); setPhase("Connecting to an eligible provider…");
    const started = Date.now(); setStartedAt(started); setElapsed(0);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const response = await fetch("/api/admin/playground", { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], max_completion_tokens: maxTokens, stream: true }), signal: aborter.signal });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || `Request failed (${response.status})`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || "";
        for (const frame of frames) {
          const eventName = frame.split(/\r?\n/).find((line) => line.startsWith("event:"))?.slice(6).trim() || "message";
          const dataLine = frame.split(/\r?\n/).find((line) => line.startsWith("data:"))?.slice(5).trim();
          if (!dataLine) continue;
          if (eventName === "heartbeat") continue;
          const data = JSON.parse(dataLine);
          if (eventName === "status") { setPhase(data.message || "Running"); setMetrics((current) => ({ ...current, requestId: data.requestId || current?.requestId, resolvedModel: data.resolvedModel || current?.resolvedModel, provider: data.provider || current?.provider, attempts: data.attempt ?? current?.attempts })); }
          if (eventName === "delta") { setPhase("Generating response"); setAnswer((current) => current + (data.content || "")); }
          if (eventName === "complete") { setMetrics(data); setPhase("Completed"); onDone(data.requestId || "playground"); }
          if (eventName === "failure") { setMetrics((current) => ({ ...current, requestId: data.requestId || current?.requestId, resolvedModel: data.resolvedModel || current?.resolvedModel, provider: data.provider || current?.provider, attempts: data.attempts ?? current?.attempts, durationMs: data.durationMs ?? current?.durationMs })); throw new Error(data.message || "The upstream request failed."); }
        }
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Request failed."); setPhase("Failed"); }
    } finally { abortRef.current = null; setElapsed(Date.now() - started); setStartedAt(null); setBusy(false); }
  }

  const generationWindowMs = metrics?.durationMs !== undefined && metrics?.ttftMs != null ? metrics.durationMs - metrics.ttftMs : null;
  const throughput = metrics?.usage?.completion_tokens != null && generationWindowMs !== null && generationWindowMs > 0 ? metrics.usage.completion_tokens / (generationWindowMs / 1000) : null;
  const readyModels = useMemo(() => models.filter((entry) => entry.status === "ready"), [models]);
  const cancelled = !busy && phase === "Cancelled";

  return <div className="playground-layout">
    <section className="play-composer" aria-labelledby="play-composer-title">
      <div className="play-section-title"><div><span className="ops-kicker">LIVE INFERENCE</span><h3 id="play-composer-title">Compose a request</h3><p>Run a real streamed Chat Completions request through FreeRouter.</p></div><span className="stream-enabled"><i aria-hidden="true" /> Upstream streaming on</span></div>
      <div className="play-controls">
        <label className="play-control">Model or alias<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy}>{["fr-auto", "fr-fast", "fr-code", "fr-quality", "fr-vision", ...readyModels.map((entry) => entry.id)].filter((value, index, array) => array.indexOf(value) === index).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="play-control token-control">Output budget <span className="token-field"><input className="field" type="number" min={16} max={8192} step={128} value={maxTokens} onChange={(event) => setMaxTokens(Math.min(8192, Math.max(16, Number(event.target.value) || 16)))} disabled={busy} /><small>tokens max</small></span></label>
      </div>
      <label className="play-control prompt-control">Prompt <textarea className="field prompt-area" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Ask a question or describe a coding task…" disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Real provider quota is used. Prompt content is not added to ordinary request logs.<small>{prompt.length.toLocaleString()} characters · {readyModels.length} text models enabled</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Stop request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!prompt.trim()}><Radio size={15} /> Send streamed request</button>}</div>
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <aside className="play-inspector" aria-labelledby="play-inspector-title">
      <div className="play-inspector-head"><div><span className="ops-kicker">OBSERVABILITY</span><h3 id="play-inspector-title">Run inspector</h3></div><span className={`run-state ${error ? "failed" : busy ? "running" : cancelled ? "idle" : metrics ? "complete" : "idle"}`}><i aria-hidden="true" />{error ? "Failed" : busy ? "In progress" : cancelled ? "Cancelled" : metrics ? "Complete" : "Idle"}</span></div>
      <div className="run-phase"><span className={busy ? "phase-pulse" : "phase-dot"} aria-hidden="true" />{phase}<small>{busy ? formatDuration(elapsed) : metrics ? formatDuration(metrics.durationMs || 0) : "—"}</small></div>
      <div className="run-metrics-grid"><div><span>Time to first token</span><b>{formatDuration(metrics?.ttftMs ?? null)}</b></div><div><span>Total duration</span><b>{metrics?.durationMs != null ? formatDuration(metrics.durationMs) : busy ? formatDuration(elapsed) : "—"}</b></div><div><span>Approx. output rate</span><b>{throughput != null ? `${throughput.toFixed(1)} tok/s` : "—"}</b></div><div><span>Input tokens</span><b>{metrics?.usage?.prompt_tokens != null ? metrics.usage.prompt_tokens.toLocaleString() : "—"}</b></div><div><span>Output tokens</span><b>{metrics?.usage?.completion_tokens != null ? metrics.usage.completion_tokens.toLocaleString() : "—"}</b></div><div><span>Total tokens</span><b>{metrics?.usage?.total_tokens != null ? metrics.usage.total_tokens.toLocaleString() : "—"}</b></div><div><span>Output characters</span><b>{answer ? Array.from(answer).length.toLocaleString() : busy ? "Streaming…" : "—"}</b></div></div>
      <p className="usage-note">Token counts are provider-reported; unavailable usage and rates are shown as —.</p>
      <div className="run-route"><span>Resolved model</span><b className="mono">{metrics?.resolvedModel || (busy ? model : "Awaiting request")}</b></div>
      <div className="run-route"><span>Provider / attempts</span><b>{metrics?.provider || "—"}{metrics?.attempts != null ? ` · ${metrics.attempts} upstream ${metrics.attempts === 1 ? "attempt" : "attempts"}` : ""}</b></div>
      <div className="run-route"><span>Finish reason</span><b>{metrics?.finishReason || "Not available"}</b></div>
      <div className="run-route"><span>Request ID</span><b className="mono">{metrics?.requestId || "Assigned at admission"}</b></div>
      <div className="answer-panel"><div className="answer-panel-head"><span>STREAMED OUTPUT</span><div className="answer-panel-actions">{busy && <span className="answer-live"><i aria-hidden="true" /> Receiving tokens</span>}<div className="output-mode-switch" role="group" aria-label="Output display mode"><button type="button" aria-label="Raw output" title="Raw output" aria-pressed={outputMode === "raw"} onClick={() => setOutputMode("raw")}><Code2 size={13} aria-hidden="true" /></button><button type="button" aria-label="Preview output" title="Preview output" aria-pressed={outputMode === "preview"} onClick={() => setOutputMode("preview")}><Eye size={13} aria-hidden="true" /></button></div></div></div>{outputMode === "raw" ? <pre aria-live="polite" aria-label="Raw model response">{answer || (busy ? "Waiting for the first model token…" : "The model response will appear here as it streams.")}</pre> : answer ? <MarkdownPreview content={answer} /> : <div className="markdown-empty">{busy ? "Waiting for the first model token…" : "The formatted model response will appear here as it streams."}</div>}</div>
    </aside>
  </div>;
}

type ServiceRun = { requestId?: string; model?: string; provider?: string; durationMs?: number; usage?: Record<string, unknown>; [key: string]: unknown };

function useServiceModels(path: string, fallback: PlaygroundServiceModel[] = []) {
  const [models, setModels] = useState<PlaygroundServiceModel[]>(fallback);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Model discovery failed (${response.status})`);
      const rows = extractPlaygroundModels(data);
      if (rows.length) setModels(rows);
      setError("");
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Model discovery is unavailable.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path]);
  return { models, loading, error };
}

function useRunClock(busy: boolean, startedAt: number | null) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy || startedAt === null) return;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt), 200);
    return () => window.clearInterval(timer);
  }, [busy, startedAt]);
  return elapsed;
}

function PlaygroundHeader({ kicker, title, description, status }: { kicker: string; title: string; description: string; status?: string }) {
  return <div className="play-section-title"><div><span className="ops-kicker">{kicker}</span><h3>{title}</h3><p>{description}</p></div>{status && <span className="endpoint-protocol"><i aria-hidden="true" />{status}</span>}</div>;
}

function ServiceInspector({ title, busy, error, phase, startedAt, metrics, requestId, output, children }: { title: string; busy: boolean; error: string; phase: string; startedAt: number | null; metrics: ServiceRun | null; requestId?: string; output?: string; children?: ReactNode }) {
  const elapsed = useRunClock(busy, startedAt);
  const duration = metrics?.durationMs ?? (busy && startedAt ? elapsed : null);
  const status = error ? "failed" : busy ? "running" : metrics ? "complete" : "idle";
  return <aside className="play-inspector" aria-label={`${title} run inspector`}>
    <div className="play-inspector-head"><div><span className="ops-kicker">RUN DETAILS</span><h3>{title}</h3></div><span className={`run-state ${status}`}><i aria-hidden="true" />{error ? "Failed" : busy ? "In progress" : metrics ? "Complete" : "Idle"}</span></div>
    <div className="run-phase"><span className={busy ? "phase-pulse" : "phase-dot"} aria-hidden="true" />{phase}<small>{formatDuration(duration ?? null)}</small></div>
    <div className="run-metrics-grid"><div><span>Duration</span><b>{formatDuration(duration ?? null)}</b></div><div><span>Provider</span><b>{metrics?.provider || "—"}</b></div><div><span>Model</span><b className="mono">{metrics?.model || "—"}</b></div><div><span>Request ID</span><b className="mono">{requestId || metrics?.requestId || "—"}</b></div></div>
    {children}
    {error && <div className="play-error" role="alert">{error}</div>}
    <div className="answer-panel"><div className="answer-panel-head"><span>{output ? "RESPONSE" : "RESPONSE PREVIEW"}</span></div><pre aria-live="polite">{output || (busy ? "Waiting for response…" : "Your result will appear here after a request.")}</pre></div>
  </aside>;
}

function DecisionPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/decision/models", [{ id: "jev/jev-latest", name: "Jev Latest" }, { id: "jev/jev-preview", name: "Jev Preview" }]);
  const [protocol, setProtocol] = useState<"decisions" | "systemone">("decisions");
  const [model, setModel] = useState("jev/jev-latest");
  const openRouterSelected = models.find((item) => item.id === model)?.provider === "openrouter";
  const [evidence, setEvidence] = useState("A user reports that the production checkout flow returns a 500 error after payment. They need an urgent fix before today's release.");
  const [question, setQuestion] = useState("Should this be prioritized for an immediate hotfix?");
  const [questionType, setQuestionType] = useState<PlaygroundQuestionType>("predicate");
  const [optionsText, setOptionsText] = useState("Defer\nPrioritize");
  const [rawOutput, setRawOutput] = useState("");
  const [metrics, setMetrics] = useState<ServiceRun | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to evaluate");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [jsonBody, setJsonBody] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!models.some((item) => item.id === model)) setModel(models[0]?.id || "jev/jev-latest");
  }, [models, model]);

  const currentModel = model.replace(/^jev\//, "");
  const options = useMemo(() => optionsText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean), [optionsText]);
  const decisionBody = useMemo(() => buildDecisionPlaygroundBody(protocol, model, evidence, question, questionType, options), [protocol, model, evidence, question, questionType, options]);

  async function run() {
    if (busy || !evidence.trim() || !question.trim()) return;
    let body: Record<string, unknown>;
    try { body = advanced ? JSON.parse(jsonBody) : decisionBody; }
    catch { setError("Request JSON is invalid. Fix it or switch back to the guided form."); return; }
    if (!advanced && questionType === "choice" && (options.length < 2 || options.length > 255)) { setError("Choice questions need between 2 and 255 options."); return; }
    if (!advanced && questionType === "score" && (options.length < 2 || options.length > 10)) { setError("Score questions need between 2 and 10 ordered levels."); return; }
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Sending decision request…"); setError(""); setMetrics(null); setRawOutput("");
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const response = await fetch("/api/admin/playground/decision", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ protocol, model: currentModel, body }), signal: aborter.signal });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error?.message || `Decision request failed (${response.status})`);
      const durationMs = Date.now() - started;
      const runData: ServiceRun = { ...result, durationMs, model: result?.model || model, provider: "Jev" };
      setMetrics(runData); setRawOutput(JSON.stringify(result, null, 2)); setPhase("Decision completed");
      onDone(result?.request_id || result?.requestId || "decision-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Decision request failed."); setPhase("Decision failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const endpointPath = protocol === "decisions" ? "/v1/decisions" : "/v1/systemone";
  const jsonValue = JSON.stringify(decisionBody, null, 2);
  return <div className="playground-layout" aria-label="Jev Decisions playground">
    <section className="play-composer" aria-label="Jev decision request composer">
      <PlaygroundHeader kicker="DECISIONS" title="Evaluate structured questions" description="Send real evidence to a decision model (Jev or OpenRouter) and inspect the typed response." status="Non-streaming API" />
      <div className="play-controls">
        <label className="play-control">Decision protocol<select className="field" value={openRouterSelected ? "decisions" : protocol} onChange={(event) => { const next = event.target.value as typeof protocol; setProtocol(next); setAdvanced(false); }} disabled={busy}><option value="decisions">OpenAI Decisions · /v1/decisions</option><option value="systemone" disabled={openRouterSelected}>Native TypeSafe · /v1/systemone{openRouterSelected ? " · Jev only" : ""}</option></select></label>
        <label className="play-control">Decision model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      </div>
      {!advanced && <div className="play-controls decision-question-controls"><label className="play-control">Question type<select className="field" value={questionType} onChange={(event) => setQuestionType(event.target.value as PlaygroundQuestionType)} disabled={busy}><option value="predicate">Predicate · yes or no</option><option value="choice">Choice · select an option</option><option value="score">Score · ordered levels</option></select></label><div className="decision-type-hint">{questionType === "predicate" ? "Returns a probability for a yes/no answer." : questionType === "choice" ? "Returns a typed option and its probability distribution." : "Returns an expected score; fractional values are preserved."}</div></div>}
      <label className="play-control prompt-control">Evidence<textarea className="field prompt-area decision-evidence" value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="Add the context Jev should evaluate…" disabled={busy || advanced} /></label>
      <label className="play-control prompt-control">Question instructions<textarea className="field decision-question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Write a decision question…" disabled={busy || advanced} /></label>
      {!advanced && questionType !== "predicate" && <label className="play-control prompt-control">{questionType === "choice" ? "Options" : "Ordered score levels"}<textarea className="field decision-options" value={optionsText} onChange={(event) => setOptionsText(event.target.value)} placeholder={questionType === "choice" ? "Defer\nPrioritize" : "Low\nMedium\nHigh"} disabled={busy} /><span className="embedding-input-hint">Enter one {questionType === "choice" ? "option" : "level"} per line · {options.length} currently configured</span></label>}
      {advanced && <label className="play-control prompt-control">Raw request body<textarea className="field playground-json-editor" value={jsonBody} onChange={(event) => setJsonBody(event.target.value)} spellCheck={false} disabled={busy} /></label>}
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Uses the existing Jev account credits. No streaming is available on these decision contracts.<small>{modelsError ? `Model discovery unavailable · ${modelsError}` : `${models.length} decision model${models.length === 1 ? "" : "s"} discovered`} · {endpointPath}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel decision</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!evidence.trim() || !question.trim()}><Sparkles size={15} /> Run decision</button>}</div>
      <div className="playground-advanced-row"><button type="button" className="text-button" aria-expanded={advanced} onClick={() => { if (!advanced) setJsonBody(jsonValue); setAdvanced(!advanced); }}>{advanced ? "Use guided fields" : "Edit raw JSON"}</button><span>{busy ? `Running · ${formatDuration(elapsed)}` : "Evidence is sent only when you run this test."}</span></div>
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Decision inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={metrics} requestId={metrics?.requestId} output={rawOutput}>
      <div className="decision-inspector-note"><Braces size={13} /><span>Answers and confidence are shown exactly as returned. Scores may be fractional.</span></div>
    </ServiceInspector>
  </div>;
}

function EmbeddingPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/embedding/models");
  const [model, setModel] = useState("");
  const [inputMode, setInputMode] = useState<"single" | "lines">("single");
  const [input, setInput] = useState("FreeRouter converts provider APIs into a consistent interface.");
  const [dimensions, setDimensions] = useState("");
  const [inputType, setInputType] = useState("");
  const [encoding, setEncoding] = useState<"float" | "base64">("float");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to embed");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && models.length) { setModel(models[0].id); setInputType(models[0].input_type_required ? "query" : ""); }
  }, [models, model]);

  const inputValue = useMemo(() => buildEmbeddingPlaygroundInput(input, inputMode), [input, inputMode]);
  const vector = result?.data?.[0]?.embedding;
  const dimensionCount = Array.isArray(vector) ? vector.length : typeof vector === "string" ? vector.length : null;

  async function run() {
    if (busy || !model || (Array.isArray(inputValue) ? inputValue.length === 0 : !inputValue.trim())) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Sending text to the selected embedding model…"); setError(""); setResult(null); setCopied(false);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = { ...buildEmbeddingPlaygroundBody(model, inputValue, encoding, dimensions), ...(inputType ? { input_type: inputType } : {}) };
      const response = await fetch("/api/admin/playground/embedding", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Embedding request failed (${response.status})`);
      const durationMs = Date.now() - started;
      const runData = { ...data, durationMs, model: data?.model || model, provider: models.find((item) => item.id === model)?.provider || data?.provider || "—" };
      setResult(runData); setPhase("Embedding completed"); onDone(data?.request_id || data?.requestId || "embedding-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Embedding request failed."); setPhase("Embedding failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  async function copyVector() {
    if (!vector) return;
    await navigator.clipboard.writeText(JSON.stringify(vector)); setCopied(true); window.setTimeout(() => setCopied(false), 1800);
  }

  const summary = result ? JSON.stringify({ object: result.object, model: result.model, count: result.data?.length, dimensions: dimensionCount, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Embedding playground">
    <section className="play-composer" aria-label="Embedding request composer">
      <PlaygroundHeader kicker="VECTOR EMBEDDINGS" title="Test an explicit embedding model" description="Embedding requests are model-specific. Choose a concrete model; aliases and automatic routing are not used." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Embedding model<select className="field" value={model} onChange={(event) => { const next = event.target.value; setModel(next); setInputType(models.find((item) => item.id === next)?.input_type_required ? "query" : ""); }} disabled={busy || loading}><option value="" disabled>{loading ? "Loading embedding models…" : "Select an embedding model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><Layers3 size={18}/><b>No embedding models are enabled</b><span>Only models with verified embedding support appear here. Check the Endpoints page for model status.</span></div>}
      <div className="play-controls embedding-options">
        <label className="play-control">Input shape<select className="field" value={inputMode} onChange={(event) => setInputMode(event.target.value as typeof inputMode)} disabled={busy}><option value="single">Single text</option><option value="lines">One text per line</option></select></label>
        <label className="play-control">Vector encoding<select className="field" value={encoding} onChange={(event) => setEncoding(event.target.value as typeof encoding)} disabled={busy}><option value="float">Float array</option><option value="base64">Base64</option></select></label>
      </div>
      {models.find((item) => item.id === model)?.input_type_supported === true && <label className="play-control">Retrieval mode{models.find((item) => item.id === model)?.input_type_required === true && <span className="optional-label">Required for this NVIDIA model</span>}<select className="field" value={inputType} onChange={(event) => setInputType(event.target.value)} disabled={busy}><option value="">{models.find((item) => item.id === model)?.input_type_required === true ? "Choose a mode" : "Provider default"}</option><option value="query">query · text to search with</option><option value="passage">passage · text to index</option></select></label>}
      <label className="play-control prompt-control">Input text{inputMode === "lines" && <span className="embedding-input-hint">Each non-empty line is sent as one input item.</span>}<textarea className="field prompt-area embedding-input" value={input} onChange={(event) => setInput(event.target.value)} placeholder={inputMode === "lines" ? "First sentence\nSecond sentence" : "Enter the text you want to embed…"} disabled={busy} /></label>
      <div className="play-controls embedding-options">
        <label className="play-control">Dimensions <span className="optional-label">Optional · model-dependent</span><input className="field" type="number" min={1} max={65536} step={1} value={dimensions} onChange={(event) => setDimensions(event.target.value)} placeholder="Use model default" disabled={busy} /></label>
        <div className="play-control embedding-fixed"><span>Endpoint</span><code>POST /v1/embeddings</code><small>Explicit model only · no auto-route</small></div>
      </div>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Sends {Array.isArray(inputValue) ? inputValue.length : input.trim() ? 1 : 0} input item{Array.isArray(inputValue) && inputValue.length !== 1 || !Array.isArray(inputValue) && input.trim() ? "s" : ""}. The full vector is returned as JSON.<small>{modelsError ? "Model list may be stale" : `${models.length} verified embedding model${models.length === 1 ? "" : "s"}`} · provider quota is used</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || (Array.isArray(inputValue) ? inputValue.length === 0 : !inputValue.trim())}><ArrowDownToLine size={15} /> Create embeddings</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Embedding inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id || result?.requestId} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Vectors</span><b>{result.data?.length ?? "—"}</b></div><div><span>Dimensions</span><b>{dimensionCount ?? (encoding === "base64" ? "base64" : "—")}</b></div><div><span>Input tokens</span><b>{result.usage?.prompt_tokens ?? result.usage?.total_tokens ?? "—"}</b></div><button type="button" className="text-button" onClick={() => void copyVector()} disabled={!vector}>{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? "Copied vector" : "Copy first vector"}</button></div>}
      {result && <details className="embedding-raw"><summary>Inspect raw OpenAI response</summary><pre>{JSON.stringify(result, null, 2)}</pre></details>}
    </ServiceInspector>
  </div>;
}

function RerankPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/rerank/models");
  const [model, setModel] = useState("");
  const [query, setQuery] = useState("Which city is the capital of France?");
  const [passages, setPassages] = useState("Lyon is known for its cuisine and Roman-era history.\nParis is the capital and largest city of France.\nBananas are a good source of potassium.");
  const [topN, setTopN] = useState("");
  const [truncate, setTruncate] = useState<"NONE" | "END">("NONE");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to rank");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  const documents = useMemo(() => splitPlaygroundDocuments(passages), [passages]);

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Scoring passages with the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildRerankPlaygroundBody(model, query, documents, topN, truncate);
      const response = await fetch("/api/admin/playground/rerank", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Rerank request failed (${response.status})`);
      const durationMs = Date.now() - started;
      setResult({ ...data, durationMs, model: data?.model || model, provider: models.find((item) => item.id === model)?.provider || "nvidia" });
      setPhase("Ranking completed"); onDone(data?.request_id || "rerank-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Rerank request failed."); setPhase("Ranking failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const ranked: Array<{ index: number; relevance_score: number; document?: { text: string } }> = result?.results ?? [];
  const summary = result ? JSON.stringify({ object: result.object, model: result.model, results: ranked.map((row) => ({ index: row.index, relevance_score: row.relevance_score })), usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Rerank playground">
    <section className="play-composer" aria-label="Rerank request composer">
      <PlaygroundHeader kicker="RERANKING" title="Order passages for a query" description="Each passage is scored against the query by one explicit model. Passages are entered one per line and keep their input order in the results." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Rerank model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading rerank models…" : "Select a rerank model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><ArrowDownUp size={18}/><b>No rerank models are enabled</b><span>Rerank models appear once a healthy NVIDIA credential is configured on the Providers page.</span></div>}
      <label className="play-control prompt-control">Query<input className="field" value={query} onChange={(event) => setQuery(event.target.value)} disabled={busy} /></label>
      <label className="play-control prompt-control">Passages <span className="optional-label">One per line · {documents.length} passage{documents.length === 1 ? "" : "s"}</span><textarea className="field prompt-area embedding-input" value={passages} onChange={(event) => setPassages(event.target.value)} disabled={busy} /></label>
      <div className="play-controls embedding-options">
        <label className="play-control">Top results <span className="optional-label">Optional</span><input className="field" type="number" min={1} max={Math.max(1, documents.length)} step={1} value={topN} onChange={(event) => setTopN(event.target.value)} placeholder="All passages" disabled={busy} /></label>
        <label className="play-control">Passages over the window<select className="field" value={truncate} onChange={(event) => setTruncate(event.target.value as "NONE" | "END")} disabled={busy}><option value="NONE">Reject with 400</option><option value="END">Trim to fit</option></select></label>
      </div>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Sends {documents.length} passage{documents.length === 1 ? "" : "s"} and one query. Provider quota is used.<small>{modelsError ? "Model list may be stale" : `${models.length} rerank model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !query.trim() || documents.length === 0}><ArrowDownUp size={15} /> Rank passages</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Rerank inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Results</span><b>{ranked.length}</b></div><div><span>Top score</span><b>{ranked[0] ? ranked[0].relevance_score.toFixed(3) : "—"}</b></div><div><span>Prompt tokens</span><b>{result.usage?.total_tokens ?? "—"}</b></div></div>}
      {ranked.length > 0 && <ol className="rerank-results" aria-label="Ranked passages">{ranked.map((row, rank) => <li key={`${row.index}-${rank}`}><span className="rerank-rank">#{rank + 1}</span><span className="rerank-score">{row.relevance_score.toFixed(3)}</span><span className="rerank-text">{row.document?.text ?? `Passage ${row.index + 1}`}</span><small>Input {row.index + 1}</small></li>)}</ol>}
    </ServiceInspector>
  </div>;
}

function ModerationPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/moderation/models");
  const [model, setModel] = useState("");
  const [text, setText] = useState("This is a test message. Please read the notes at https://example.com before replying.");
  const operations = Math.max(1, Math.ceil([...text].length / 1_000));
  const [lang, setLang] = useState("en");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to check");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Checking the text with the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildModerationPlaygroundBody(model, text, lang);
      const response = await fetch("/api/admin/playground/moderation", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Moderation request failed (${response.status})`);
      setResult({ ...data, durationMs: Date.now() - started, provider: "sightengine" });
      setPhase("Check completed"); onDone(data?.request_id || "moderation-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Moderation request failed."); setPhase("Check failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const verdict = result?.results?.[0] as { flagged: boolean; categories: Record<string, boolean | null>; matches: Record<string, Array<{ type?: string; intensity?: string; match?: string; start?: number; end?: number }>> } | undefined;
  const hitCategories = verdict ? Object.entries(verdict.categories).filter(([, hit]) => hit === true).map(([name]) => name) : [];
  const uncheckedCategories = verdict ? Object.entries(verdict.categories).filter(([, hit]) => hit === null).map(([name]) => name) : [];
  const summary = result ? JSON.stringify({ object: result.object, model: result.model, results: result.results, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Moderation playground">
    <section className="play-composer" aria-label="Moderation request composer">
      <PlaygroundHeader kicker="TEXT MODERATION" title="Check text against rule categories" description="The text is checked once by the selected rule model. Each match names its category, the matched words and where they sit in the text." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Moderation model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading moderation models…" : "Select a moderation model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><ShieldCheck size={18}/><b>No moderation models are enabled</b><span>Add a Sightengine API user and secret on the Providers page. The model is listed once it passes its live probe.</span></div>}
      <label className="play-control prompt-control">Text <span className="optional-label">{text.length.toLocaleString()} of 10,000 characters</span><textarea className="field prompt-area embedding-input" value={text} maxLength={10000} onChange={(event) => setText(event.target.value)} disabled={busy} /></label>
      <label className="play-control">Language codes <span className="optional-label">Up to five of: en, zh, da, nl, fi, fr, de, it, ko, no, pl, pt, ro, ru, es, sv, tl, tr</span><input className="field" value={lang} placeholder="en" onChange={(event) => setLang(event.target.value)} disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Sends one text to the selected model. Uses {operations} Sightengine operation{operations === 1 ? "" : "s"} (one per 1,000 characters).<small>{modelsError ? "Model list may be stale" : `${models.length} moderation model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !text.trim()}><ShieldCheck size={15} /> Check text</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Moderation inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {verdict && <div className="embedding-result-summary"><div><span>Flagged</span><b>{verdict.flagged ? "Yes" : "No"}</b></div><div><span>Categories hit</span><b>{hitCategories.length}</b></div><div><span>Operations</span><b>{result.usage?.operations ?? "—"}</b></div></div>}
      {verdict && !verdict.flagged && hitCategories.length === 0 && <p className="muted">No rule category matched this text.</p>}
      {verdict && !verdict.flagged && hitCategories.length > 0 && <p className="muted">Only informational categories matched (contact details, links or medicine names). They are reported but do not flag the text.</p>}
      {uncheckedCategories.length > 0 && <div className="playground-inline-note" role="status">Not checked by Sightengine: {uncheckedCategories.join(", ")}.</div>}
      {hitCategories.length > 0 && <ul className="moderation-matches" aria-label="Matched categories">{hitCategories.map((category) => <li key={category}><b>{category}</b>{(verdict?.matches[category] ?? []).map((match, index) => <span key={index}>{match.match ?? match.type ?? "match"}{match.intensity ? ` · ${match.intensity}` : ""}{typeof match.start === "number" ? ` · characters ${match.start}–${match.end}` : ""}</span>)}</li>)}</ul>}
    </ServiceInspector>
  </div>;
}

/** Rendering a very long page as Markdown can stall the tab, so the preview is capped. */
const EXTRACT_PREVIEW_CHARS = 50_000;

function ExtractPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/extract/models");
  const [model, setModel] = useState("");
  const [url, setUrl] = useState("https://example.com");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to read");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Reading the page through the selected reader…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildExtractPlaygroundBody(model, url);
      const response = await fetch("/api/admin/playground/extract", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Extract request failed (${response.status})`);
      setResult({ ...data, durationMs: Date.now() - started, provider: "jina" });
      setPhase("Page read"); onDone(data?.request_id || "extract-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Extract request failed."); setPhase("Read failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ object: result.object, model: result.model, url: result.url, final_url: result.final_url, title: result.title, truncated: result.truncated, content_characters: typeof result.content === "string" ? result.content.length : 0 }, null, 2) : "";
  return <div className="playground-layout" aria-label="Extract playground">
    <section className="play-composer" aria-label="Extract request composer">
      <PlaygroundHeader kicker="WEB EXTRACT" title="Read a public page as Markdown" description="Reader fetches the public URL and returns its main content. No key is used, so the route is free and shares Reader's 20-requests-a-minute limit." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Extract model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading extract models…" : "Select an extract model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      <label className="play-control prompt-control">Public URL<input className="field" type="url" value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} placeholder="https://example.com" /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Only http and https URLs on public hosts are accepted. Private and local addresses are refused.<small>{modelsError ? "Model list may be stale" : `${models.length} extract model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !url.trim()}><Globe size={15} /> Read page</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Extract inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Title</span><b>{result.title || "—"}</b></div><div><span>Characters</span><b>{typeof result.content === "string" ? result.content.length.toLocaleString() : "—"}</b></div><div><span>Truncated</span><b>{result.truncated ? "Yes" : "No"}</b></div></div>}
      {result?.warning && <div className="playground-inline-note" role="status">Reader: {result.warning}</div>}
      {typeof result?.content === "string" && <div className="ocr-result"><MarkdownPreview content={result.content.length > EXTRACT_PREVIEW_CHARS ? result.content.slice(0, EXTRACT_PREVIEW_CHARS) : result.content} untrusted />{result.content.length > EXTRACT_PREVIEW_CHARS && <p className="muted">Preview shows the first {EXTRACT_PREVIEW_CHARS.toLocaleString()} of {result.content.length.toLocaleString()} characters. The API response carries the full content.</p>}</div>}
    </ServiceInspector>
  </div>;
}

function TranslationPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/translation/models");
  const [model, setModel] = useState("");
  const [text, setText] = useState("Good morning. The report is ready for review.");
  const [source, setSource] = useState("en");
  const [target, setTarget] = useState("fr");
  const characters = [...text].length;
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to translate");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Translating with the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildTranslationPlaygroundBody(model, text, source, target);
      const response = await fetch("/api/admin/playground/translation", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Translation request failed (${response.status})`);
      setResult({ ...data, durationMs: Date.now() - started, provider: "mymemory" });
      setPhase("Translation completed"); onDone(data?.request_id || "translation-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Translation request failed."); setPhase("Translation failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const first = result?.data?.[0] as { text: string; match: number | null } | undefined;
  const summary = result ? JSON.stringify({ object: result.object, model: result.model, source: result.source, target: result.target, data: result.data, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Translation playground">
    <section className="play-composer" aria-label="Translation request composer">
      <PlaygroundHeader kicker="TRANSLATION" title="Translate text between two languages" description="MyMemory translates one text of up to 500 characters. No key is used: every caller shares the gateway's free daily character quota." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Translation model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading translation models…" : "Select a translation model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><Languages size={18}/><b>No translation models are enabled</b><span>The keyless MyMemory model is listed once its live probe has passed.</span></div>}
      <label className="play-control prompt-control">Text <span className="optional-label">{characters.toLocaleString()} of 500 characters</span><textarea className="field prompt-area embedding-input" value={text} onChange={(event) => setText(event.target.value)} disabled={busy} aria-invalid={characters > 500} /></label>
      <div className="play-control-row">
        <label className="play-control">Source language<input className="field" value={source} placeholder="en" onChange={(event) => setSource(event.target.value)} disabled={busy} /></label>
        <label className="play-control">Target language<input className="field" value={target} placeholder="fr" onChange={(event) => setTarget(event.target.value)} disabled={busy} /></label>
      </div>
      <div className="play-submit-row"><p><Languages size={14} /> Use two- or three-letter language codes such as en, fr or ja, or a region such as pt-BR. Automatic detection is not supported.<small>{modelsError ? "Model list may be stale" : `${models.length} translation model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !text.trim() || characters > 500}><Languages size={15} /> Translate</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Translation inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {first && <div className="embedding-result-summary"><div><span>Languages</span><b>{result.source} → {result.target}</b></div><div><span>Match</span><b>{first.match === null ? "—" : first.match.toFixed(2)}</b></div><div><span>Characters</span><b>{result.usage?.characters ?? "—"}</b></div></div>}
      {first && <p className="translation-output" lang={result.target}>{first.text}</p>}
      {first && <p className="muted">A match of 1 means a human translation memory matched exactly; machine translation usually scores 0.85.</p>}
    </ServiceInspector>
  </div>;
}

function SearchPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/search/models");
  const [model, setModel] = useState("");
  const [query, setQuery] = useState("Recent research on retrieval-augmented generation evaluation");
  const [numResults, setNumResults] = useState(5);
  const [contents, setContents] = useState<"none" | "highlights" | "text">("highlights");
  const [domains, setDomains] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to search");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Searching the web with the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildSearchPlaygroundBody(model, query, numResults, contents, domains);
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

  const rows = (result?.data ?? []) as Array<{ index: number; title: string | null; url: string; published_date: string | null; author: string | null; text?: string; highlights?: string[] }>;
  const summary = result ? JSON.stringify({ object: result.object, model: result.model, results: rows.length, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Search playground">
    <section className="play-composer" aria-label="Search request composer">
      <PlaygroundHeader kicker="WEB SEARCH" title="Search the web for pages that answer a query" description="The chosen provider returns up to ten ranked pages, with highlights or page text. Each search spends part of a slot's free allowance." status="Non-streaming API" />
      <label className="play-control embedding-model-control">Search model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading search models…" : "Select a search model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><Search size={18}/><b>No search models are enabled</b><span>Add an Exa, Tavily or Firecrawl API key on the Providers page. A model is enabled once a live search with that provider has passed.</span></div>}
      <label className="play-control prompt-control">Query <span className="optional-label">{query.length.toLocaleString()} of 2,000 characters</span><textarea className="field prompt-area embedding-input" value={query} maxLength={2000} onChange={(event) => setQuery(event.target.value)} disabled={busy} /></label>
      <div className="play-control-row">
        <label className="play-control">Results<input className="field" type="number" min={1} max={10} value={numResults} onChange={(event) => setNumResults(Number(event.target.value))} disabled={busy} /></label>
        <label className="play-control">Contents<select className="field" value={contents} onChange={(event) => setContents(event.target.value as "none" | "highlights" | "text")} disabled={busy}><option value="highlights">Highlights</option><option value="text">Page text</option><option value="none">Links only</option></select></label>
      </div>
      <label className="play-control">Only these domains <span className="optional-label">Optional, comma separated</span><input className="field" value={domains} placeholder="arxiv.org, acm.org" onChange={(event) => setDomains(event.target.value)} disabled={busy} /></label>
      <div className="play-submit-row"><p><Search size={14} /> Each provider's free allowance is separate and resets monthly; a search spends part of the chosen slot's allowance.<small>{modelsError ? "Model list may be stale" : `${models.length} search model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !query.trim()}><Search size={15} /> Search</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Search inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Results</span><b>{rows.length}</b></div><div><span>{typeof result.usage?.credits === "number" ? "Credits used" : "Provider estimate"}</span><b>{typeof result.usage?.cost_usd === "number" ? `$${result.usage.cost_usd.toFixed(4)}` : typeof result.usage?.credits === "number" ? String(result.usage.credits) : "—"}</b></div><div><span>Search time</span><b>{typeof result.usage?.search_time_ms === "number" ? `${result.usage.search_time_ms} ms` : "—"}</b></div></div>}
      {result && !rows.length && <p className="muted">No pages found for this query.</p>}
      {rows.length > 0 && <ol className="rerank-results search-results" aria-label="Search results">{rows.map((row) => <li key={`${row.index}-${row.url}`}><span className="rerank-rank">#{row.index + 1}</span><span className="search-result-body"><a href={row.url} target="_blank" rel="noopener noreferrer nofollow">{row.title || row.url}</a><small>{new URL(row.url).hostname}{row.published_date ? ` · ${row.published_date.slice(0, 10)}` : ""}{row.author ? ` · ${row.author}` : ""}</small>{row.highlights?.map((highlight, index) => <span key={index} className="search-highlight">{highlight}</span>)}{row.text ? <span className="search-highlight">{row.text.length > 600 ? `${row.text.slice(0, 600)}…` : row.text}</span> : null}</span></li>)}</ol>}
    </ServiceInspector>
  </div>;
}

function DocumentPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/documents/models");
  const [model, setModel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [maxTokens, setMaxTokens] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Choose a page image");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  const maxBytes = 4 * 1024 * 1024;

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model || !file) return;
    if (file.size > maxBytes) { setError("The page must be 4 MiB or smaller. Export it as a smaller JPEG and try again."); return; }
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Parsing the page through the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const form = buildDocumentPlaygroundForm(file, model, maxTokens);
      const response = await fetch("/api/admin/playground/documents", { method: "POST", headers: { accept: "application/json" }, body: form, signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Document request failed (${response.status})`);
      const durationMs = Date.now() - started;
      setResult({ ...data, durationMs, model: data?.model || model, provider: models.find((item) => item.id === model)?.provider || "nvidia" });
      setPhase("Parsing completed"); onDone(data?.request_id || "document-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Document request failed."); setPhase("Parsing failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ object: result.object, model: result.model, finish_reason: result.finish_reason, usage: result.usage }, null, 2) : "";
  return <div className="playground-layout" aria-label="Document parsing playground">
    <section className="play-composer" aria-label="Document parsing request composer">
      <PlaygroundHeader kicker="DOCUMENT PARSING" title="Extract Markdown from a page" description="Upload one PNG or JPEG page (up to 4 MiB). The content keeps NVIDIA's layout tokens, exactly as the API returns it." status="Multipart upload" />
      <label className="play-control embedding-model-control">Document model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading document models…" : "Select a document model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><FileText size={18}/><b>No document models are enabled</b><span>Document parsing appears once a healthy NVIDIA credential is configured on the Providers page.</span></div>}
      <label className="play-control">Page image<input className="field" type="file" accept="image/png,image/jpeg" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />{file && <span className="optional-label">{file.name} · {(file.size / 1024).toFixed(0)} KiB</span>}</label>
      <label className="play-control">Maximum output tokens <span className="optional-label">Optional · 1–9000, default 9000</span><input className="field" type="number" min={1} max={9000} step={1} value={maxTokens} onChange={(event) => setMaxTokens(event.target.value)} placeholder="Use the default" disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> The page is sent once to the selected model. Its type is checked from the file bytes.<small>{modelsError ? "Model list may be stale" : `${models.length} document model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !file}><FileText size={15} /> Parse page</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Document inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Finish</span><b>{result.finish_reason ?? "—"}</b></div><div><span>Output tokens</span><b>{result.usage?.output_tokens ?? "—"}</b></div><div><span>Characters</span><b>{typeof result.content === "string" ? result.content.length : "—"}</b></div></div>}
      {typeof result?.content === "string" && <div className="audio-transcript"><b>Parsed content</b><pre className="document-content">{result.content}</pre></div>}
    </ServiceInspector>
  </div>;
}

type AudioDirection = "speech" | "transcription";

function AudioPlayground({ onDone }: { onDone: (id: string) => void }) {
  const [direction, setDirection] = useState<AudioDirection>("speech");
  return <div className="playground-audio">
    <div className="playground-modebar" role="tablist" aria-label="Audio direction">
      <button type="button" role="tab" aria-selected={direction === "speech"} className={direction === "speech" ? "active" : ""} onClick={() => setDirection("speech")}><Volume2 size={14} /> Text to speech <span>POST /v1/audio/speech</span></button>
      <button type="button" role="tab" aria-selected={direction === "transcription"} className={direction === "transcription" ? "active" : ""} onClick={() => setDirection("transcription")}><Mic size={14} /> Speech to text <span>POST /v1/audio/transcriptions</span></button>
    </div>
    {direction === "speech" ? <SpeechPlayground onDone={onDone} /> : <TranscriptionPlayground onDone={onDone} />}
  </div>;
}

function audioModelsOf(kind: "speech" | "transcription", models: PlaygroundServiceModel[]) {
  return models.filter((item) => item.kind === kind);
}

function audioErrorMessage(data: any, status: number, fallback: string) {
  return data?.error?.message || `${fallback} (${status})`;
}

function SpeechPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/audio/models");
  const speechModels = useMemo(() => audioModelsOf("speech", models), [models]);
  const [model, setModel] = useState("");
  const selectedIsElevenLabs = speechModels.find((item) => item.id === model)?.provider === "elevenlabs";
  const [input, setInput] = useState("FreeRouter speaks through Fish Audio, with the same key rotation as the API.");
  const [format, setFormat] = useState<SpeechPlaygroundFormat>("mp3");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to synthesize");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [result, setResult] = useState<ServiceRun | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  useEffect(() => {
    if (!model && speechModels.length) setModel(speechModels[0].id);
  }, [speechModels, model]);

  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  async function run() {
    if (busy || !model) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Synthesizing speech through the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload = buildSpeechPlaygroundBody(model, input, format, voice, speed);
      const response = await fetch("/api/admin/playground/audio/speech", { method: "POST", headers: { "content-type": "application/json", accept: "audio/*, application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(audioErrorMessage(data, response.status, "Speech request failed"));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      setAudioUrl((previous) => { if (previous) URL.revokeObjectURL(previous); return url; });
      const requestId = response.headers.get("x-request-id") || "";
      setResult({ requestId, model: response.headers.get("x-freerouter-resolved-model") || model, provider: models.find((item) => item.id === model)?.provider || "fish", durationMs: Date.now() - started, bytes: blob.size, contentType: blob.type, accountSlot: response.headers.get("x-freerouter-account-slot") || "—" });
      setPhase("Speech completed"); onDone(requestId || "speech-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Speech request failed."); setPhase("Speech failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ model: result.model, content_type: result.contentType, bytes: result.bytes, account_slot: result.accountSlot }, null, 2) : "";
  return <div className="playground-layout" aria-label="Speech playground">
    <section className="play-composer" aria-label="Speech request composer">
      <PlaygroundHeader kicker="TEXT TO SPEECH" title="Synthesize with an explicit speech model" description="Speech requests name one concrete model. Audio streams from Fish Audio as it is generated; the player appears when the stream completes." status="Streamed audio" />
      <label className="play-control embedding-model-control">Speech model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading speech models…" : "Select a speech model"}</option>{speechModels.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !speechModels.length && <div className="playground-empty-models"><Volume2 size={18}/><b>No speech models are enabled</b><span>Add a Fish Audio key on the Providers page to enable speech.</span></div>}
      <div className="play-controls embedding-options">
        <label className="play-control">Format<select className="field" value={format} onChange={(event) => setFormat(event.target.value as SpeechPlaygroundFormat)} disabled={busy}><option value="mp3">MP3</option><option value="wav" disabled={selectedIsElevenLabs}>WAV{selectedIsElevenLabs ? " · Fish only" : ""}</option><option value="opus">Opus</option><option value="pcm">PCM</option></select></label>
        <label className="play-control">Speed <span className="optional-label">{selectedIsElevenLabs ? "0.7–1.2 · optional" : "0.5–2 · optional"}</span><input className="field" type="number" min={selectedIsElevenLabs ? 0.7 : 0.5} max={selectedIsElevenLabs ? 1.2 : 2} step={0.05} value={speed} onChange={(event) => setSpeed(event.target.value)} placeholder="Model default" disabled={busy} /></label>
      </div>
      <label className="play-control">Voice model ID <span className="optional-label">{selectedIsElevenLabs ? "Optional · ElevenLabs voice ID (default: premade Sarah)" : "Optional · Fish Audio voice"}</span><input className="field" value={voice} onChange={(event) => setVoice(event.target.value)} placeholder={selectedIsElevenLabs ? "EXAVITQu4vr4xnSDxMaL" : "Fish default voice"} disabled={busy} /></label>
      <label className="play-control prompt-control">Text to speak<textarea className="field prompt-area" value={input} onChange={(event) => setInput(event.target.value)} maxLength={4096} disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Sends {input.length} of 4,096 characters. Provider credentials rotate across healthy Fish slots.<small>{modelsError ? "Model list may be stale" : `${speechModels.length} speech model${speechModels.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !input.trim()}><Volume2 size={15} /> Generate speech</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Speech inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.requestId} output={summary}>
      {audioUrl && <div className="audio-result"><audio controls src={audioUrl} aria-label="Generated speech" /><a className="text-button" href={audioUrl} download={`speech.${format}`}><Download size={13}/> Download {format.toUpperCase()}</a></div>}
    </ServiceInspector>
  </div>;
}

function TranscriptionPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/audio/models");
  const transcriptionModels = useMemo(() => audioModelsOf("transcription", models), [models]);
  const [model, setModel] = useState("");
  const [language, setLanguage] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Choose an audio file");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  const maxBytes = 4 * 1024 * 1024;

  useEffect(() => {
    if (!model && transcriptionModels.length) setModel(transcriptionModels[0].id);
  }, [transcriptionModels, model]);

  async function run() {
    if (busy || !model || !file) return;
    if (file.size > maxBytes) { setError("Audio must be 4 MiB or smaller. Compress it to MP3 or Opus and try again."); return; }
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Transcribing audio through the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const form = buildTranscriptionPlaygroundForm(file, model, language);
      const response = await fetch("/api/admin/playground/audio/transcription", { method: "POST", headers: { accept: "application/json" }, body: form, signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(audioErrorMessage(data, response.status, "Transcription request failed"));
      const durationMs = Date.now() - started;
      setResult({ ...data, durationMs, model: data?.model || model, provider: models.find((item) => item.id === model)?.provider || "fish", accountSlot: response.headers.get("x-freerouter-account-slot") || "—" });
      setPhase("Transcription completed"); onDone(data?.request_id || "transcription-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Transcription request failed."); setPhase("Transcription failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ text: result.text, duration: result.duration, language: result.language, model: result.model, account_slot: result.accountSlot }, null, 2) : "";
  return <div className="playground-layout" aria-label="Transcription playground">
    <section className="play-composer" aria-label="Transcription request composer">
      <PlaygroundHeader kicker="SPEECH TO TEXT" title="Transcribe an audio file" description="Upload one recording (up to 4 MiB). Transcripts come back as plain text without speaker markers." status="Multipart upload" />
      <label className="play-control embedding-model-control">Transcription model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading transcription models…" : "Select a transcription model"}</option>{transcriptionModels.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !transcriptionModels.length && <div className="playground-empty-models"><Mic size={18}/><b>No transcription models are enabled</b><span>Add a Fish Audio key on the Providers page to enable transcription.</span></div>}
      <label className="play-control">Audio file<input className="field" type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.opus,.flac,.webm" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />{file && <span className="optional-label">{file.name} · {(file.size / 1024).toFixed(0)} KiB</span>}</label>
      <label className="play-control">Language <span className="optional-label">ISO 639 code · optional</span><input className="field" value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="Detect automatically" disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> The file is sent once to the selected model. Provider credentials rotate across healthy Fish slots.<small>{modelsError ? "Model list may be stale" : `${transcriptionModels.length} transcription model${transcriptionModels.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !file}><Mic size={15} /> Transcribe audio</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Transcription inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Duration</span><b>{typeof result.duration === "number" ? `${result.duration.toFixed(1)} s` : "—"}</b></div><div><span>Language</span><b>{result.language || "—"}</b></div><div><span>Characters</span><b>{typeof result.text === "string" ? result.text.length : "—"}</b></div></div>}
      {result?.text && <div className="audio-transcript"><b>Transcript</b><p>{result.text}</p></div>}
    </ServiceInspector>
  </div>;
}

function ImagePlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/images/models");
  const [model, setModel] = useState("");
  const [prompt, setPrompt] = useState("A red bicycle on a white studio background, product photo");
  const [size, setSize] = useState<string>("512x512");
  const [steps, setSteps] = useState("4");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to generate");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [result, setResult] = useState<ServiceRun | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  const takesSteps = String(models.find((item) => item.id === model)?.input ?? "") === "json";

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model || !prompt.trim()) return;
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Generating the image through the selected model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const payload: Record<string, unknown> = takesSteps ? { model, prompt, steps: Number(steps) } : { model, prompt, size };
      const response = await fetch("/api/admin/playground/images", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(payload), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error?.message || `Image request failed (HTTP ${response.status})`);
      const encoded = data?.data?.[0]?.b64_json;
      if (typeof encoded !== "string" || !encoded) throw new Error("The image response contained no image.");
      setImageUrl(`data:image/jpeg;base64,${encoded}`);
      const requestId = response.headers.get("x-request-id") || "";
      setResult({ requestId, model: response.headers.get("x-freerouter-resolved-model") || model, provider: "cloudflare", durationMs: Date.now() - started, bytes: Math.floor(encoded.length * 3 / 4), contentType: "image/jpeg", accountSlot: response.headers.get("x-freerouter-account-slot") || "—" });
      setPhase("Image completed"); onDone(requestId || "image-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Image request failed."); setPhase("Image failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ model: result.model, content_type: result.contentType, bytes: result.bytes, account_slot: result.accountSlot }, null, 2) : "";
  return <div className="playground-layout" aria-label="Image playground">
    <section className="play-composer" aria-label="Image request composer">
      <PlaygroundHeader kicker="IMAGE GENERATION" title="Generate with a named image model" description="Each request names one Cloudflare Workers AI model. The image appears in the inspector when Cloudflare returns it." status="Single image" />
      <label className="play-control embedding-model-control">Image model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading image models…" : "Select an image model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><ImageIcon size={18}/><b>No image models are enabled</b><span>Add a Cloudflare token and account ID on the Providers page to enable image generation.</span></div>}
      <div className="play-controls embedding-options">
        {takesSteps
          ? <label className="play-control">Steps <span className="optional-label">1 to 8</span><input className="field" type="number" min={1} max={8} step={1} value={steps} onChange={(event) => setSteps(event.target.value)} disabled={busy} /></label>
          : <label className="play-control">Size <span className="optional-label">Multiples of 16</span><select className="field" value={size} onChange={(event) => setSize(event.target.value)} disabled={busy}>{IMAGE_SIZE_PRESETS.map((preset) => <option key={preset} value={preset}>{preset}</option>)}</select></label>}
      </div>
      <label className="play-control prompt-control">Prompt<textarea className="field prompt-area" value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={2048} disabled={busy} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Sends {prompt.length} of 2,048 characters. Credentials rotate across healthy Cloudflare slots.<small>{modelsError ? "Model list may be stale" : `${models.length} image model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !prompt.trim()}><ImageIcon size={15} /> Generate image</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="Image inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.requestId} output={summary}>
      {imageUrl && <div className="image-result"><img src={imageUrl} alt={`Generated by ${result?.model ?? model} from the prompt above`} /><a className="text-button" href={imageUrl} download="image.jpg"><Download size={13}/> Download JPEG</a></div>}
    </ServiceInspector>
  </div>;
}

function OcrPlayground({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/ocr/models");
  const [model, setModel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [view, setView] = useState<"rendered" | "raw">("rendered");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Choose a PDF, PNG or JPEG");
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);
  const maxBytes = 4 * 1024 * 1024;

  useEffect(() => {
    if (!model && models.length) setModel(models[0].id);
  }, [models, model]);

  async function run() {
    if (busy || !model || !file) return;
    if (file.size > maxBytes) { setError("The file must be 4 MiB or smaller. Compress the scan or split the PDF, then try again."); return; }
    const started = Date.now(); setStartedAt(started); setBusy(true); setPhase("Reading the document through the selected OCR model…"); setError(""); setResult(null);
    const aborter = new AbortController(); abortRef.current = aborter;
    try {
      const response = await fetch("/api/admin/playground/ocr", { method: "POST", headers: { accept: "application/json" }, body: buildOcrPlaygroundForm(file, model), signal: aborter.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(audioErrorMessage(data, response.status, "OCR request failed"));
      const durationMs = Date.now() - started;
      setResult({ ...data, durationMs, provider: models.find((item) => item.id === model)?.provider || "chandra", accountSlot: response.headers.get("x-freerouter-account-slot") || "—" });
      setPhase("OCR completed"); onDone(data?.request_id || "ocr-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "OCR request failed."); setPhase("OCR failed"); }
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const summary = result ? JSON.stringify({ model: result.model, page_count: result.page_count, pages_read: result.pages?.length ?? 0, failed_pages: result.failed_pages ?? [], account_slot: result.accountSlot }, null, 2) : "";
  return <div className="playground-layout" aria-label="OCR playground">
    <section className="play-composer" aria-label="OCR request composer">
      <PlaygroundHeader kicker="DOCUMENT OCR" title="Read a scanned document" description="Upload one PDF of up to 30 pages, or one PNG or JPEG page. The result comes back as Markdown per page, through the same key rotation as the API." status="Multipart upload" />
      <label className="play-control embedding-model-control">OCR model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}><option value="" disabled>{loading ? "Loading OCR models…" : "Select an OCR model"}</option>{models.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}</select></label>
      {modelsError && <div className="playground-inline-note" role="status">Model discovery failed: {modelsError}</div>}
      {!loading && !models.length && <div className="playground-empty-models"><FileText size={18}/><b>No OCR models are enabled</b><span>Add a Chandra OCR slot on the Providers page to enable document OCR.</span></div>}
      <label className="play-control">Document<input className="field" type="file" accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />{file && <span className="optional-label">{file.name} · {(file.size / 1024).toFixed(0)} KiB</span>}</label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> The document is sent once to the selected pipeline. Pages beyond 30 are rejected, not split.<small>{modelsError ? "Model list may be stale" : `${models.length} OCR model${models.length === 1 ? "" : "s"}`}</small></p>{busy ? <button className="button play-submit stop-request" onClick={() => { setPhase("Cancelling request…"); abortRef.current?.abort(); }}><span className="stop-square" /> Cancel request</button> : <button className="button primary play-submit" onClick={() => void run()} disabled={!model || !file}><FileText size={15} /> Read document</button>}</div>
      {busy && <div className="playground-advanced-row"><span>{phase}</span><span>{formatDuration(elapsed)}</span></div>}
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <ServiceInspector title="OCR inspector" busy={busy} error={error} phase={phase} startedAt={startedAt} metrics={result} requestId={result?.request_id} output={summary}>
      {result && <div className="embedding-result-summary"><div><span>Pages</span><b>{result.page_count ?? "—"}</b></div><div><span>Read</span><b>{result.pages?.length ?? 0}</b></div><div><span>Failed</span><b>{result.failed_pages?.length ?? 0}</b></div></div>}
      {result?.markdown && <div className="ocr-result"><div className="ocr-result-tabs" role="tablist" aria-label="OCR output view"><button type="button" role="tab" aria-selected={view === "rendered"} className={view === "rendered" ? "active" : ""} onClick={() => setView("rendered")}>Rendered</button><button type="button" role="tab" aria-selected={view === "raw"} className={view === "raw" ? "active" : ""} onClick={() => setView("raw")}>Markdown</button></div>{view === "rendered" ? <MarkdownPreview content={result.markdown} /> : <pre className="ocr-raw">{result.markdown}</pre>}</div>}
    </ServiceInspector>
  </div>;
}
