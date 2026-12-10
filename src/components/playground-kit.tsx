"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { extractPlaygroundModels, type PlaygroundServiceModel } from "@/lib/playground";

/** Pieces shared by the Playground panels: duration formatting, model discovery, a run clock, headers and the run inspector. */
export function formatDuration(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`;
}

export type ServiceRun = { requestId?: string; model?: string; provider?: string; durationMs?: number; usage?: Record<string, unknown>; [key: string]: unknown };

export function useServiceModels(path: string, fallback: PlaygroundServiceModel[] = []) {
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

export function useRunClock(busy: boolean, startedAt: number | null) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy || startedAt === null) return;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt), 200);
    return () => window.clearInterval(timer);
  }, [busy, startedAt]);
  return elapsed;
}

export function PlaygroundHeader({ kicker, title, description, status }: { kicker: string; title: string; description: string; status?: string }) {
  return <div className="play-section-title"><div><span className="ops-kicker">{kicker}</span><h3>{title}</h3><p>{description}</p></div>{status && <span className="endpoint-protocol"><i aria-hidden="true" />{status}</span>}</div>;
}

export function ServiceInspector({ title, busy, error, phase, startedAt, metrics, requestId, output, children }: { title: string; busy: boolean; error: string; phase: string; startedAt: number | null; metrics: ServiceRun | null; requestId?: string; output?: string; children?: ReactNode }) {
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

