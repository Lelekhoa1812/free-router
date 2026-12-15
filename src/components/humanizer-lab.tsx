"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Feather, ShieldCheck } from "lucide-react";
import { MarkdownPreview } from "@/components/markdown-preview";
import { PlaygroundHeader, formatDuration, useRunClock, useServiceModels } from "@/components/playground-kit";
import { findTells } from "@/lib/humanizer/tells";
import { MODEL_BY_ID } from "@/lib/models/catalog";

type Mode = "respond" | "rewrite";
type Run = { requestId?: string; model?: string; durationMs?: number; ttftMs?: number | null; usage?: { prompt_tokens?: number; completion_tokens?: number }; finishReason?: string };

const SAMPLE_REWRITE = "Great question! In today's rapidly evolving landscape, remote work isn't just a trend — it's a fundamental shift. It plays a pivotal role in fostering collaboration, enhancing productivity, and driving innovation. Additionally, it showcases the vibrant tapestry of modern work culture. I hope this helps!";
const SAMPLE_RESPOND = "Write a short note to my team explaining why we are moving the release from Thursday to Monday: the payment provider changed its API on Tuesday and our tests caught two failures.";

/** Playground for /v1/humanizer: streams the reply and counts the AI-writing tells left in it. */
export function HumanizerLab({ onDone }: { onDone: (id: string) => void }) {
  const { models, loading, error: modelsError } = useServiceModels("/api/admin/playground/humanizer", [{ id: "fr-humanizer", name: "fr-humanizer" }]);
  const [model, setModel] = useState("fr-humanizer");
  const [mode, setMode] = useState<Mode>("rewrite");
  const [text, setText] = useState(SAMPLE_REWRITE);
  const [voice, setVoice] = useState("");
  const [maxTokens, setMaxTokens] = useState(2048);
  const [maxTokensCap, setMaxTokensCap] = useState(8192);
  const [answer, setAnswer] = useState("");
  const [view, setView] = useState<"raw" | "preview">("raw");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("Ready to send");
  const [error, setError] = useState("");
  const [run, setRun] = useState<Run | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const elapsed = useRunClock(busy, startedAt);

  // Fetch the max output cap for the selected model
  useEffect(() => {
    async function fetchMaxOutput() {
      try {
        const res = await fetch("/api/admin/playground/humanizer", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const modelData = data.data.find((m: any) => m.id === model);
          if (modelData && modelData.context) {
            // Use the model's maxOutput from the catalog
            const profile = MODEL_BY_ID.get(model);
            if (profile && profile.maxOutput) {
              setMaxTokensCap(profile.maxOutput);
            }
          }
        }
      } catch {
        // Ignore errors, keep default cap
      }
    }
    if (model !== "fr-humanizer") fetchMaxOutput();
    else setMaxTokensCap(131072); // fr-humanizer tries multiple models, use max possible
  }, [model]);

  const inputTells = useMemo(() => mode === "rewrite" ? findTells(text) : [], [mode, text]);
  const outputTells = useMemo(() => answer ? findTells(answer) : [], [answer]);
  const count = (hits: ReturnType<typeof findTells>) => hits.reduce((sum, hit) => sum + hit.count, 0);

  function switchMode(next: Mode) {
    if (next === mode) return;
    if (text === SAMPLE_REWRITE || text === SAMPLE_RESPOND) setText(next === "rewrite" ? SAMPLE_REWRITE : SAMPLE_RESPOND);
    setMode(next);
  }

  async function send() {
    if (busy || !text.trim()) return;
    const started = Date.now();
    setBusy(true); setStartedAt(started); setAnswer(""); setError(""); setRun({ model }); setPhase("Connecting to an eligible model…");
    const aborter = new AbortController(); abortRef.current = aborter;
    let firstAt: number | null = null;
    let usage: Run["usage"]; let finishReason: string | undefined;
    let requestId: string | undefined;
    try {
      const body = { model, stream: true, stream_options: { include_usage: true }, max_completion_tokens: maxTokens, messages: [{ role: "user", content: text }], humanizer: { mode, ...(voice.trim() ? { voice_sample: voice } : {}) } };
      const response = await fetch("/api/admin/playground/humanizer", { method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body), signal: aborter.signal });
      requestId = response.headers.get("x-request-id") || undefined;
      const resolved = response.headers.get("x-freerouter-resolved-model") || undefined;
      setRun({ model: resolved || model, requestId });
      if (!response.ok || !response.body) { const data = await response.json().catch(() => null); throw new Error(data?.error?.message || `Request failed (${response.status})`); }
      setPhase("Waiting for the first token…");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || "";
        for (const frame of frames) {
          const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
          if (!data || data === "[DONE]") continue;
          let event: any; try { event = JSON.parse(data); } catch { continue; }
          if (event.error) throw new Error(event.error.message || "The model stream failed.");
          const delta = event.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta) { if (firstAt === null) { firstAt = Date.now(); setPhase("Writing"); } setAnswer((current) => current + delta); }
          if (event.choices?.[0]?.finish_reason) finishReason = event.choices[0].finish_reason;
          if (event.usage) usage = event.usage;
        }
      }
      setRun({ model: resolved || model, requestId, durationMs: Date.now() - started, ttftMs: firstAt === null ? null : firstAt - started, usage, finishReason });
      setPhase("Completed");
      onDone(requestId || "humanizer-playground");
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") setPhase("Cancelled");
      else { setError(cause instanceof Error ? cause.message : "Request failed."); setPhase("Failed"); }
      setRun((current) => ({ ...current, durationMs: Date.now() - started }));
    } finally { abortRef.current = null; setBusy(false); setStartedAt(null); }
  }

  const status = error ? "failed" : busy ? "running" : run?.durationMs !== undefined && !error && phase === "Completed" ? "complete" : "idle";
  return <div className="playground-layout" aria-label="Humanizer playground">
    <section className="play-composer" aria-label="Humanizer request composer">
      <PlaygroundHeader kicker="HUMANIZER" title="Write like a person" description="Calls /v1/humanizer: our style guide goes in as the system prompt, and only models that can follow it are used." status="Streaming on" />
      <div className="play-controls">
        <label className="play-control">Mode<select className="field" value={mode} onChange={(event) => switchMode(event.target.value as Mode)} disabled={busy}><option value="rewrite">Rewrite · edit my text</option><option value="respond">Respond · answer my request</option></select></label>
        <label className="play-control">Model<select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={busy || loading}>{models.map((item) => <option key={item.id} value={item.id}>{item.id === "fr-humanizer" ? "fr-humanizer · tries eligible models in order" : item.name || item.id}</option>)}</select></label>
        <label className="play-control token-control">Output budget <span className="token-field"><input className="field" type="number" min={64} max={maxTokensCap} step={256} value={maxTokens} onChange={(event) => setMaxTokens(Math.min(maxTokensCap, Math.max(64, Number(event.target.value) || 64)))} disabled={busy} /><small>tokens max</small></span></label>
      </div>
      <label className="play-control prompt-control">{mode === "rewrite" ? "Text to rewrite" : "Request"}<textarea className="field prompt-area" value={text} onChange={(event) => setText(event.target.value)} disabled={busy} placeholder={mode === "rewrite" ? "Paste text that sounds machine-written…" : "Ask for something to be written…"} /></label>
      {mode === "rewrite" && <p className="humanizer-tells-line" aria-live="polite">{count(inputTells) ? `${count(inputTells)} tells found in this text: ${inputTells.map((hit) => `${hit.label.toLowerCase()} ×${hit.count}`).join(", ")}` : "No mechanical tells found in this text."}</p>}
      <label className="play-control prompt-control">Writing sample (optional)<textarea className="field decision-question" value={voice} onChange={(event) => setVoice(event.target.value)} disabled={busy} placeholder="Paste a few paragraphs you wrote; the reply will match their voice." maxLength={8000} /></label>
      <div className="play-submit-row"><p><ShieldCheck size={14} /> Real provider quota is used. Prompt content is not added to ordinary request logs.<small>{modelsError ? `Model discovery unavailable · ${modelsError}` : `${Math.max(0, models.length - 1)} eligible models`} · /v1/humanizer</small></p>{busy ? <button className="button play-submit stop-request" type="button" onClick={() => abortRef.current?.abort()}>Stop</button> : <button className="button play-submit" type="button" onClick={() => void send()} disabled={!text.trim()}><Feather size={15} /> {mode === "rewrite" ? "Rewrite" : "Write"}</button>}</div>
      {error && <div className="play-error" role="alert">{error}</div>}
    </section>
    <aside className="play-inspector" aria-label="Humanizer run inspector">
      <div className="play-inspector-head"><div><span className="ops-kicker">RUN DETAILS</span><h3>Humanizer inspector</h3></div><span className={`run-state ${status}`}><i aria-hidden="true" />{error ? "Failed" : busy ? "In progress" : status === "complete" ? "Complete" : "Idle"}</span></div>
      <div className="run-phase"><span className={busy ? "phase-pulse" : "phase-dot"} aria-hidden="true" />{phase}<small>{formatDuration(busy ? elapsed : run?.durationMs ?? null)}</small></div>
      <div className="run-metrics-grid"><div><span>Time to first token</span><b>{formatDuration(run?.ttftMs ?? null)}</b></div><div><span>Total duration</span><b>{formatDuration(busy ? elapsed : run?.durationMs ?? null)}</b></div><div><span>Output tokens</span><b>{run?.usage?.completion_tokens ?? "—"}</b></div><div><span>Tells left</span><b>{answer && !busy ? count(outputTells) : "—"}</b></div></div>
      <div className="run-route"><span>Model</span><b className="mono">{run?.model || model}</b></div>
      <div className="run-route"><span>Finish reason</span><b>{run?.finishReason || "Not available"}</b></div>
      <div className="run-route"><span>Request ID</span><b className="mono">{run?.requestId || "Assigned at admission"}</b></div>
      {answer && !busy && outputTells.length > 0 && <div className="decision-inspector-note"><span>Left in the reply: {outputTells.map((hit) => `${hit.label.toLowerCase()} (${hit.samples.join(", ")})`).join("; ")}</span></div>}
      <div className="answer-panel"><div className="answer-panel-head"><span>{mode === "rewrite" ? "REWRITTEN TEXT" : "REPLY"}</span><div className="answer-panel-actions"><div className="output-mode-switch" role="group" aria-label="Output display mode"><button type="button" aria-pressed={view === "raw"} className={view === "raw" ? "active" : ""} onClick={() => setView("raw")}>Raw</button><button type="button" aria-pressed={view === "preview"} className={view === "preview" ? "active" : ""} onClick={() => setView("preview")}>Preview</button></div></div></div>
        {view === "preview" && answer ? <MarkdownPreview content={answer} untrusted /> : <pre aria-live="polite">{answer || (busy ? "Waiting for the first token…" : "The reply will appear here.")}</pre>}</div>
    </aside>
  </div>;
}
