"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, RefreshCw, X } from "lucide-react";
import { ProviderMark } from "@/components/provider-mark";
import type { UsageCounts, UsageModelRow, UsageRange, UsageSummary } from "@/lib/usage/summary";

type Field = "read" | "write" | "cacheRead" | "cacheWrite";

interface RequestRow {
  _id: string;
  requestId?: string;
  requestedModel?: string;
  model?: string;
  provider?: string;
  status?: string;
  createdAt?: string;
  durationMs?: number;
  tokens?: Record<Field, number | null> | null;
}

interface ChartPoint {
  t: number;
  read: number;
  write: number;
  cacheRead: number;
  cacheWrite: number;
}

const RANGES: { id: UsageRange; label: string; binMs: number }[] = [
  { id: "24h", label: "24 hours", binMs: 3_600_000 },
  { id: "7d", label: "7 days", binMs: 6 * 3_600_000 },
];

const FIELDS: { id: Field; label: string; note: string; color: string }[] = [
  { id: "read", label: "Read", note: "Prompt, uncached", color: "#76a9ff" },
  { id: "write", label: "Write", note: "Completion", color: "#58d6a2" },
  { id: "cacheRead", label: "Cache read", note: "Prompt cache hits", color: "#f2bd65" },
  { id: "cacheWrite", label: "Cache write", note: "Prompt cache writes", color: "#c59bff" },
];

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat("en-US");

function compactCount(value: number | null | undefined): string {
  return value == null ? "—" : compact.format(value);
}

function share(part: number | null, total: number | null | undefined): string {
  if (part == null || !total) return "—";
  const value = (part / total) * 100;
  return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`;
}

function tone(status: string): string {
  return /completed/i.test(status) ? "green" : /failed|error/i.test(status) ? "red" : /unknown|streaming|connecting|retrying|admitted|pending/i.test(status) ? "amber" : "blue";
}

function Badge({ value }: { value: string }) {
  return <span className={`badge ${tone(value)}`}><span className="dot" />{value}</span>;
}

function cumulativeSeries(usage: UsageSummary, binMs: number): ChartPoint[] {
  const now = Date.parse(usage.generatedAt);
  let running = { read: 0, write: 0, cacheRead: 0, cacheWrite: 0 };
  const points: ChartPoint[] = [{ t: Date.parse(usage.since), ...running }];
  for (const bucket of usage.series) {
    running = {
      read: running.read + bucket.read,
      write: running.write + bucket.write,
      cacheRead: running.cacheRead + bucket.cacheRead,
      cacheWrite: running.cacheWrite + bucket.cacheWrite,
    };
    points.push({ t: Math.min(Date.parse(bucket.at) + binMs, now), ...running });
  }
  points.push({ t: now, ...running });
  return points;
}

function ledgerCaption(totals: UsageCounts | undefined, failed: boolean): string {
  if (!totals) return failed ? "Usage unavailable" : "Loading usage";
  if (totals.requests === 0) return "No requests in this window";
  if (totals.total === null) return `No provider reported usage across ${totals.requests.toLocaleString()} requests`;
  return `Reported on ${totals.reported.toLocaleString()} of ${totals.requests.toLocaleString()} requests`;
}

export function RequestsPanel({ providerLabels = {}, refreshKey = 0 }: { providerLabels?: Record<string, string>; refreshKey?: number }) {
  const [range, setRange] = useState<UsageRange>("7d");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [tick, setTick] = useState(0);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [hidden, setHidden] = useState<Field[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ range });
    if (provider) params.set("provider", provider);
    if (model) params.set("model", model);

    async function load() {
      setLoading(true);
      try {
        const [summaryResponse, rowsResponse] = await Promise.all([
          fetch(`/api/admin/requests/usage?${params}`, { cache: "no-store", signal: controller.signal }),
          fetch(`/api/admin/requests?${params}`, { cache: "no-store", signal: controller.signal }),
        ]);
        if (!summaryResponse.ok || !rowsResponse.ok) throw new Error("Request data is unavailable");
        const [summary, list] = await Promise.all([summaryResponse.json() as Promise<UsageSummary>, rowsResponse.json() as Promise<RequestRow[]>]);
        if (controller.signal.aborted) return;
        setUsage(summary);
        setRows(list);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [range, provider, model, tick, refreshKey]);

  const totals = usage?.totals;
  const scoped = Boolean(provider || model);
  const rangeLabel = RANGES.find((option) => option.id === range)?.label ?? "7 days";
  const providerIds = usage?.options.providers ?? [];
  const modelOptions = useMemo(
    () => [...new Set((usage?.options.models ?? []).filter((option) => !provider || option.provider === provider).map((option) => option.model))].sort(),
    [usage, provider],
  );
  const chartPoints = useMemo(() => {
    const binMs = RANGES.find((option) => option.id === range)?.binMs ?? RANGES[1].binMs;
    return usage ? cumulativeSeries(usage, binMs) : [];
  }, [usage, range]);

  function chooseProvider(next: string) {
    setProvider(next);
    if (model && !(usage?.options.models ?? []).some((option) => option.provider === next && option.model === model)) setModel("");
  }

  function clearFilters() {
    setProvider("");
    setModel("");
  }

  function selectModel(row: UsageModelRow) {
    const selected = model === row.model && (!provider || provider === row.provider);
    if (selected) {
      setModel("");
      return;
    }
    setProvider(row.provider ?? "");
    setModel(row.model);
  }

  function toggleField(field: Field) {
    setHidden((current) => {
      if (current.includes(field)) return current.filter((item) => item !== field);
      return current.length >= FIELDS.length - 1 ? current : [...current, field];
    });
  }

  const updatedAt = usage ? new Date(usage.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  const hasTokens = totals?.total != null && totals.total > 0;

  return (
    <div className="requests-page">
      <section className="panel requests-toolbar" aria-label="Request filters">
        <div className="range-switch" role="group" aria-label="Time range">
          {RANGES.map((option) => (
            <button key={option.id} type="button" aria-pressed={range === option.id} onClick={() => setRange(option.id)}>
              {option.label}
            </button>
          ))}
        </div>
        <label className="requests-field">
          <span>Provider</span>
          <select className="field" value={provider} onChange={(event) => chooseProvider(event.target.value)}>
            <option value="">All providers</option>
            {providerIds.map((id) => <option key={id} value={id}>{providerLabels[id] ?? id}</option>)}
          </select>
        </label>
        <label className="requests-field">
          <span>Model</span>
          <select className="field" value={model} onChange={(event) => setModel(event.target.value)} disabled={!modelOptions.length && !model}>
            <option value="">All models</option>
            {modelOptions.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        {scoped && (
          <button type="button" className="text-button requests-clear" onClick={clearFilters}>
            <X size={13} /> Clear filters
          </button>
        )}
        <div className="requests-status">
          <span aria-live="polite">{loading ? "Updating…" : updatedAt ? `Updated ${updatedAt}` : ""}</span>
          <button type="button" className="icon-button" aria-label="Refresh request data" title="Refresh" onClick={() => setTick((value) => value + 1)} disabled={loading}>
            <RefreshCw size={14} className={loading ? "requests-spin" : undefined} />
          </button>
        </div>
      </section>

      {failed && (
        <div className="warning-banner">
          <Activity size={16} />
          <span>{usage ? "Could not refresh. Showing the last successful data." : "Request data could not be loaded."}</span>
          <button type="button" className="text-button" onClick={() => setTick((value) => value + 1)}>Try again</button>
        </div>
      )}

      <section className="panel section-card requests-ledger">
        <div className="section-title">
          <div>
            <h2>Token usage</h2>
            <p>Running total for the last {rangeLabel.toLowerCase()}{scoped ? ", for the selected filters" : ""}. Read is prompt tokens; write is completion tokens.</p>
          </div>
        </div>

        <div className="ledger-summary">
          <div className="ledger-total">
            <span className="ledger-total-label">Total tokens</span>
            <strong title={totals?.total != null ? exact.format(totals.total) : undefined}>{compactCount(totals?.total)}</strong>
            <small>{ledgerCaption(totals, failed)}</small>
          </div>
          <div className="ledger-composition" role="img" aria-label={hasTokens ? FIELDS.map((field) => `${field.label} ${share(totals?.[field.id] ?? null, totals?.total)}`).join(", ") : "No token composition yet"}>
            {FIELDS.map((field) => {
              const value = totals?.[field.id] ?? null;
              const width = hasTokens && value != null && totals?.total ? (value / totals.total) * 100 : 0;
              return <span key={field.id} style={{ width: `${width}%`, background: field.color }} />;
            })}
          </div>
        </div>

        <div className="ledger-metrics">
          {FIELDS.map((field) => {
            const value = totals?.[field.id] ?? null;
            const on = !hidden.includes(field.id);
            return (
              <button
                key={field.id}
                type="button"
                className="ledger-metric"
                aria-pressed={on}
                aria-label={`${field.label}, ${compactCount(value)} tokens. ${on ? "Shown" : "Hidden"} in chart; select to toggle`}
                style={{ "--series": field.color } as CSSProperties}
                onClick={() => toggleField(field.id)}
              >
                <span className="ledger-metric-label"><i aria-hidden="true" />{field.label}</span>
                <strong title={value != null ? exact.format(value) : "Not reported by provider"}>{compactCount(value)}</strong>
                <small>{field.note} · {share(value, totals?.total)}</small>
              </button>
            );
          })}
        </div>

        <div className="ledger-chart">
          {!usage && <div className="ledger-chart-empty">{failed ? "Token usage could not be loaded. Try again to read the counters." : "Reading token counters…"}</div>}
          {usage && (!totals || totals.requests === 0) && <div className="ledger-chart-empty">No requests were recorded in the last {rangeLabel.toLowerCase()}{scoped ? " for these filters" : ""}.</div>}
          {usage && totals && totals.requests > 0 && totals.total === null && <div className="ledger-chart-empty">Requests were recorded, but no provider reported token usage for them.</div>}
          {usage && hasTokens && (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartPoints} margin={{ top: 10, right: 14, bottom: 0, left: 0 }}>
                <defs>
                  {FIELDS.map((field) => (
                    <linearGradient key={field.id} id={`requests-fill-${field.id}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={field.color} stopOpacity={0.24} />
                      <stop offset="100%" stopColor={field.color} stopOpacity={0} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid stroke="#1e262d" vertical={false} />
                <XAxis
                  dataKey="t"
                  type="number"
                  domain={[Date.parse(usage.since), Date.parse(usage.generatedAt)]}
                  ticks={Array.from({ length: 5 }, (_, index) => Date.parse(usage.since) + ((Date.parse(usage.generatedAt) - Date.parse(usage.since)) * index) / 4)}
                  tickFormatter={(value: number) => new Date(value).toLocaleString([], range === "24h" ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  tick={{ fill: "#7d8890", fontSize: 10 }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis width={48} tickFormatter={(value: number) => compactCount(value)} tick={{ fill: "#7d8890", fontSize: 10 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ stroke: "#3a464f" }} content={(props: { active?: boolean; label?: unknown }) => <LedgerTooltip active={props.active} label={props.label} points={chartPoints} hidden={hidden} />} />
                {FIELDS.map((field) => (
                  <Area
                    key={field.id}
                    dataKey={field.id}
                    type="stepAfter"
                    stroke={field.color}
                    strokeWidth={2}
                    fill={`url(#requests-fill-${field.id})`}
                    hide={hidden.includes(field.id)}
                    dot={false}
                    activeDot={{ r: 3, strokeWidth: 0, fill: field.color }}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        <p className="requests-footnote">
          Totals include completed requests that reported usage, kept for the 7-day metadata retention. Cache values show — when a provider does not report them.
        </p>
      </section>

      <section className="panel section-card">
        <div className="section-title">
          <div>
            <h2>By model</h2>
            <p>Select a model to filter the page. Sorted by total tokens.</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="requests-table">
            <thead>
              <tr>
                <th>Model</th>
                <th className="num">Requests</th>
                {FIELDS.map((field) => <th key={field.id} className="num">{field.label}</th>)}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {(usage?.models ?? []).map((row) => {
                const selected = model === row.model && (!provider || provider === row.provider);
                return (
                  <tr key={`${row.provider}/${row.model}`} className={selected ? "is-selected" : undefined}>
                    <td>
                      <button type="button" className="model-select" aria-pressed={selected} onClick={() => selectModel(row)}>
                        <ProviderMark provider={row.provider ?? "unknown"} />
                        <span>
                          <b>{row.model}</b>
                          <small>{row.provider ? providerLabels[row.provider] ?? row.provider : "Unknown provider"}</small>
                        </span>
                      </button>
                    </td>
                    <td className="num">{row.requests.toLocaleString()}</td>
                    {FIELDS.map((field) => <td key={field.id} className="num">{tokenCell(row[field.id])}</td>)}
                    <td className="num strong">{tokenCell(row.total)}</td>
                  </tr>
                );
              })}
              {usage && !usage.models.length && <tr><td colSpan={7}><span className="muted">No model activity in this window.</span></td></tr>}
              {!usage && <tr><td colSpan={7}><span className="muted">Loading models…</span></td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-title">
          <div>
            <h2>Request activity</h2>
            <p>Metadata only · payload capture is off{totals ? ` · showing ${rows.length.toLocaleString()} of ${totals.requests.toLocaleString()}` : ""}</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="requests-table requests-activity">
            <thead>
              <tr>
                <th>Request</th>
                <th>Model</th>
                <th>Provider</th>
                <th>Status</th>
                <th>Created</th>
                <th className="num">Duration</th>
                {FIELDS.map((field) => <th key={field.id} className="num">{field.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.requestId ?? index}>
                  <td className="mono">{row.requestId ?? "—"}</td>
                  <td>
                    <b>{row.requestedModel ?? row.model ?? "—"}</b>
                    {row.requestedModel && row.model && row.model !== row.requestedModel && <small className="table-sub">→ {row.model}</small>}
                  </td>
                  <td>{row.provider ? providerLabels[row.provider] ?? row.provider : "—"}</td>
                  <td><Badge value={row.status ?? "unknown"} /></td>
                  <td>{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</td>
                  <td className="num">{row.durationMs ? `${row.durationMs.toLocaleString()} ms` : "—"}</td>
                  {FIELDS.map((field) => <td key={field.id} className="num">{tokenCell(row.tokens?.[field.id] ?? null)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {usage && !rows.length && (
            <div className="empty-state">
              <b>Nothing to show</b>
              <span>{scoped ? "No requests match these filters." : "No requests have been recorded in this window."}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function tokenCell(value: number | null | undefined) {
  if (value == null) return <span className="muted" title="Not reported by the provider">—</span>;
  return <span title={`${exact.format(value)} tokens`}>{exact.format(value)}</span>;
}

function LedgerTooltip({ active, label, points, hidden }: { active?: boolean; label?: unknown; points: ChartPoint[]; hidden: Field[] }) {
  if (!active || label == null) return null;
  const point = points.find((candidate) => candidate.t === Number(label));
  if (!point) return null;
  return (
    <div className="ledger-tooltip">
      <b>{new Date(point.t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}</b>
      <span className="ledger-tooltip-caption">Running total</span>
      {FIELDS.filter((field) => !hidden.includes(field.id)).map((field) => (
        <div key={field.id}>
          <i style={{ background: field.color }} aria-hidden="true" />
          {field.label}
          <span>{exact.format(point[field.id])}</span>
        </div>
      ))}
    </div>
  );
}
