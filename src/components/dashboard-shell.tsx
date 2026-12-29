"use client";
import { useEffect, useState } from "react";
import { Activity, ArrowRight, Ban, Bot, Boxes, BookOpen, Check, Cloud, Command, Database, Gauge, KeyRound, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw, Settings2, ShieldCheck, Sparkles, Trash2, UsersRound, Waypoints, X, type LucideIcon } from "lucide-react";
import { ProviderMark } from "./provider-mark";
import { Playground, StoragePanel } from "@/components/operations-panels";
import { QuotaPanel } from "@/components/quota-panel";
import { UsersPanel } from "@/components/users-panel";
import { ProviderKeysPanel } from "@/components/provider-keys-panel";
import { ALIASES } from "@/lib/models/catalog";
import { API_SCOPES } from "@/lib/auth/scopes";
import { EndpointsPage } from "@/components/endpoints-page";
import { ModelsPanel } from "@/components/models-panel";
import { VisibilitySettings, type VisibilityInfo } from "@/components/visibility-settings";
import { DEFAULT_DASHBOARD_VISIBILITY, visibleModels, visibleProviders } from "@/lib/dashboard-visibility-filter";
import { STORAGE_KEYS, parseTab, type DashboardTab } from "@/lib/ui-state";
import { usePersistentState } from "@/lib/use-persistent-state";
import { RequestsPanel } from "@/components/requests-panel";
import { CopyButton, IconButton, useEscape } from "@/components/ui";

type Tab = DashboardTab;

const navigation: { label: Tab; icon: LucideIcon; about: string }[] = [
  { label: "Overview", icon: LayoutDashboard, about: "Provider accounts, readiness and recent traffic." },
  { label: "Providers", icon: Cloud, about: "Encrypted key slots, health checks and quota grouping." },
  { label: "Models", icon: Boxes, about: "Every catalogued model with its probed capabilities." },
  { label: "Routing", icon: Waypoints, about: "What each alias tries, in order." },
  { label: "Quota", icon: Gauge, about: "Declared free-tier limits against live counters." },
  { label: "API keys", icon: KeyRound, about: "Client keys for SDKs, editors and agents." },
  { label: "Users", icon: UsersRound, about: "Who receives the shared sign-in password." },
  { label: "Requests", icon: Activity, about: "Token usage and request metadata for the last seven days." },
  { label: "Playground", icon: Command, about: "Run any endpoint against live providers." },
  { label: "Endpoints", icon: BookOpen, about: "The /v1 API, with copyable examples." },
  { label: "Storage", icon: Database, about: "MongoDB footprint and retention." },
  { label: "Settings", icon: Settings2, about: "Editor setup, Jev routing and deployment configuration." },
];

const tone = (s: string) => /missing|not configured/i.test(s) ? "amber" : /ready|passed|active|healthy|completed|configured|enabled|keyless/i.test(s) ? "green" : /failed|invalid|unavailable|revoked|error/i.test(s) ? "red" : /unknown|warming|experimental|partial/i.test(s) ? "amber" : "blue";

const REQUIRED_SETTINGS = ["mongo", "sessionSecret", "encryptionKey", "clientKeyHashSecret"];
const SETTING_LABELS: Record<string, string> = { mongo: "MongoDB", smtp: "SMTP email", sessionSecret: "Session secret", encryptionKey: "Encryption key", clientKeyHashSecret: "Key hash secret", baseUrl: "Public base URL" };

export function DashboardShell({ todayLabel }: { todayLabel: string }) {
  const [visibility, setVisibility] = useState<VisibilityInfo>(DEFAULT_DASHBOARD_VISIBILITY);
  const [tab, setTab] = usePersistentState<Tab>(STORAGE_KEYS.tab, "Overview", parseTab, (value) => value);
  const [overview, setOverview] = useState<any>(null);
  const [models, setModels] = useState<any[]>([]);
  const [keys, setKeys] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [freshKey, setFreshKey] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [toast, setToast] = useState("");
  const [jevEnabled, setJevEnabled] = useState(false);
  const [jevSaving, setJevSaving] = useState(false);
  const [baseUrl, setBaseUrl] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newScopes, setNewScopes] = useState<string[]>([...API_SCOPES]);
  const shownModels = visibleModels(models, visibility);
  const shownProviders = visibleProviders(providers, visibility);

  function closeModal() {
    setModal(false);
    setFreshKey("");
  }
  // A fresh secret is shown once, so Escape must not discard it.
  useEscape(modal && !freshKey, closeModal);

  async function refresh() {
    setLoading(true);
    let unauthorized = false;
    const [o, m, k, p, v] = await Promise.all(["/api/admin/overview", "/api/admin/models", "/api/admin/keys", "/api/admin/providers", "/api/admin/settings/visibility"].map(async (u) => {
      try {
        const x = await fetch(u, { cache: "no-store" });
        if (x.status === 401) unauthorized = true;
        return x.ok ? x.json() : null;
      } catch { return null; }
    }));
    if (unauthorized) { location.reload(); return; }
    setOverview(o); setModels(m || []); setKeys(k || []); setProviders(p || []);
    if (v) setVisibility(v);
    setLoading(false);
    setRefreshCount((c) => c + 1);
  }

  useEffect(() => {
    void refresh();
    void fetch("/api/admin/settings/jev").then((r) => (r.ok ? r.json() : null)).then((v) => v && setJevEnabled(v.enabled));
    const i = setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => clearInterval(i);
  }, []);

  useEffect(() => {
    void fetch("/api/public/config", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data && setBaseUrl((data.baseUrl || window.location.origin).replace(/\/$/, "") + "/v1"))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function toggleJev() {
    if (jevSaving) return;
    if (!jevEnabled && !window.confirm("Jev will receive up to 8,192 characters from the latest user message for fr-auto routing. This uses your existing TypeSafe credits. Enable Jev classification?")) return;
    const enabled = !jevEnabled;
    setJevSaving(true);
    try {
      const r = await fetch("/api/admin/settings/jev", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled, acknowledged: enabled }) });
      if (r.ok) { setJevEnabled(enabled); setToast(enabled ? "Jev routing enabled" : "Jev routing disabled"); }
      else setToast("Could not update Jev routing");
    } catch { setToast("Could not update Jev routing"); }
    finally { setJevSaving(false); }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.reload();
  }

  async function createKey(form: FormData) {
    if (creating) return;
    if (!newScopes.length) { setToast("Choose at least one scope"); return; }
    setCreating(true);
    try {
      const idempotencyKey = `fr-create-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const r = await fetch("/api/admin/keys", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": idempotencyKey }, body: JSON.stringify({ name: form.get("name"), description: form.get("description"), scopes: newScopes, models: ["*"], allowJevRouting: true }) });
      if (!r.ok) { setToast("Could not create key"); return; }
      const x = await r.json();
      setFreshKey(x.key);
      setNewScopes([...API_SCOPES]);
      await refresh();
    } finally { setCreating(false); }
  }

  async function keyAction(k: any, action: "revoke" | "delete") {
    const question = action === "revoke" ? `Revoke "${k.name}"? Clients using it stop working immediately.` : `Delete "${k.name}" from this list?`;
    if (!window.confirm(question)) return;
    const r = await fetch(`/api/admin/keys/${k._id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
    if (!r.ok) setToast(`Could not ${action} key`);
    await refresh();
  }

  const current = navigation.find((item) => item.label === tab) ?? navigation[0];
  const configuration: Record<string, unknown> = overview?.configuration ?? {};
  const missing = REQUIRED_SETTINGS.filter((key) => !configuration[key]);
  const health = !overview ? { tone: "idle", text: loading ? "Checking gateway" : "Status unavailable" }
    : overview.database === "unavailable" ? { tone: "bad", text: "Database unavailable" }
    : missing.length ? { tone: "warn", text: `${missing.length} setting${missing.length === 1 ? "" : "s"} missing` }
    : { tone: "ok", text: "Gateway ready" };
  const readyModels = models.filter((model) => model.status === "ready");
  const modelProviders = new Set(readyModels.map((model) => model.provider)).size;
  const configuredAccounts = shownProviders.reduce((sum, provider) => sum + (provider.configured || 0), 0);
  const accountProviders = shownProviders.filter((provider) => provider.configured > 0 || provider.slots?.length === 0);
  const emptyProviders = shownProviders.filter((provider) => provider.configured === 0 && provider.slots?.length > 0);
  const providerLabels = Object.fromEntries(providers.map((provider: any) => [provider.id, provider.label]));

  return <div className="app-shell">
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="brand-row">
        <div className="brand-mark small"><img src="/brand/freerouter-mark.svg" width={33} height={33} alt="FreeRouter" /></div>
        {!collapsed && <><div className="brand-name">FreeRouter<span>CONTROL PLANE</span></div><IconButton label="Collapse sidebar" tip="bottom" icon={PanelLeftClose} className="collapse" onClick={() => setCollapsed(true)} /></>}
      </div>
      {collapsed && <IconButton label="Expand sidebar" tip="right" icon={PanelLeftOpen} className="expand" onClick={() => setCollapsed(false)} />}
      <nav aria-label="Dashboard">
        {navigation.map(({ label, icon: Icon }) => <button key={label} type="button" className={`nav-link ${tab === label ? "active" : ""}`} aria-current={tab === label ? "page" : undefined} aria-label={label} data-tip={collapsed ? label : undefined} data-tip-side="right" onClick={() => setTab(label)}>
          <Icon size={17} aria-hidden="true" />
          {!collapsed && <span>{label}</span>}
          {!collapsed && label === "API keys" && <span className="nav-count">{keys.filter((key) => key.status === "active").length}</span>}
        </button>)}
      </nav>
      <div className="sidebar-bottom">
        <div className={`status-box ${health.tone}`} role="status" data-tip={collapsed ? health.text : undefined} data-tip-side="right">
          <span className="status-live" />
          {!collapsed && <div><b>{health.text}</b><small>{readyModels.length || "—"} enabled model routes</small></div>}
        </div>
        <div className="profile-row">
          {!collapsed && <><div className="avatar" aria-hidden="true">A</div><div><b>Administrator</b><small>Free tier</small></div></>}
          <IconButton label="Sign out" tip={collapsed ? "right" : "top"} icon={LogOut} onClick={() => void logout()} />
        </div>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar">
        <div className="breadcrumbs"><span>FreeRouter</span><span>/</span><b>{tab}</b></div>
        <div className="top-actions">
          <span className="topbar-date">{todayLabel}</span>
          <IconButton label="API reference" tip="bottom" icon={BookOpen} onClick={() => setTab("Endpoints")} />
          <IconButton label={loading ? "Refreshing" : "Refresh data"} tip="bottom" icon={RefreshCw} iconClassName={loading ? "spin" : undefined} disabled={loading} onClick={() => void refresh()} />
        </div>
      </header>

      <div className="content">
        <div className="page-heading">
          <div><h1>{tab}</h1><p className="muted">{current.about}</p></div>
          {tab === "API keys" && <IconButton label="Create API key" tip="left" variant="primary" icon={Plus} size={19} onClick={() => { setFreshKey(""); setModal(true); }} />}
        </div>

        {toast && <div className="toast" role="status"><span>{toast}</span><IconButton label="Dismiss" tip="bottom" icon={X} size={14} onClick={() => setToast("")} /></div>}

        {tab === "Overview" && <>
          <div className="stat-grid">
            <Stat label="Enabled models" value={overview?.models ?? "—"} hint={modelProviders ? `Across ${modelProviders} providers` : "Capability-probed"} icon={Bot} onOpen={() => setTab("Models")} />
            <Stat label="Active API keys" value={overview?.keys ?? "—"} hint="Scoped client keys" icon={KeyRound} onOpen={() => setTab("API keys")} />
            <Stat label="Requests · 24h" value={overview?.requests24h?.toLocaleString() ?? "—"} hint="Metadata kept for 7 days" icon={Activity} onOpen={() => setTab("Requests")} />
            <Stat label="Provider accounts" value={configuredAccounts || "—"} hint={`${accountProviders.length} providers connected`} icon={Cloud} onOpen={() => setTab("Providers")} />
          </div>

          <div className="overview-grid">
            <section className="panel section-card">
              <div className="section-title">
                <div><h2>Connected providers</h2><p>Filled segments are stored key slots</p></div>
                <IconButton label="Manage providers" tip="left" icon={ArrowRight} onClick={() => setTab("Providers")} />
              </div>
              <ul className="provider-tiles">
                {accountProviders.map((p) => <li key={p.id} className="provider-tile">
                  <ProviderMark provider={p.id} />
                  <b title={p.label}>{p.label}</b>
                  {p.slots?.length ? <span className="slot-meter" role="img" aria-label={`${p.configured} of ${p.slots.length} key slots configured`}>{p.slots.map((slot: any) => <i key={slot.slot} className={!slot.configured ? "" : slot.paused ? "paused" : slot.health === "healthy" ? "on" : slot.health === "invalid" ? "bad" : "unsure"} />)}</span> : <small>Keyless</small>}
                </li>)}
              </ul>
              {emptyProviders.length > 0 && <div className="provider-empty-line">
                <span>No key yet</span>
                {emptyProviders.map((p) => <span key={p.id} data-tip={p.label} role="img" aria-label={p.label} tabIndex={0}><ProviderMark provider={p.id} /></span>)}
              </div>}
              {!providers.length && <Empty title={loading ? "Loading providers" : "No provider status"} body={loading ? "Reading key slots…" : "Refresh to try again."} />}
            </section>

            <section className="panel section-card">
              <div className="section-title"><div><h2>Gateway readiness</h2><p>Server settings this deployment can see</p></div><span className={`badge ${health.tone === "ok" ? "green" : health.tone === "bad" ? "red" : "amber"}`}><span className="dot" />{health.text}</span></div>
              <div className="readiness-list">
                {Object.entries(configuration).filter(([k]) => !["providers", "jev"].includes(k)).map(([k, v]) => <div className="readiness-row" key={k}>
                  <span className={`check-icon ${v ? "ok" : "warn"}`}>{v ? <Check size={11} aria-hidden="true" /> : "!"}</span>
                  <span>{SETTING_LABELS[k] ?? k}</span>
                  <b className={v ? "green-text" : "amber-text"}>{v ? "Ready" : "Not set"}</b>
                </div>)}
              </div>
              <div className="info-banner"><Sparkles size={16} /><span>Jev classification is {jevEnabled ? "on" : "off"}. It only applies to <code>fr-auto</code>.</span></div>
              <div className="info-banner"><ShieldCheck size={16} /><span>Provider keys are encrypted in MongoDB. They are shown only when an administrator reveals one.</span></div>
            </section>
          </div>

          <section className="panel section-card">
            <div className="section-title">
              <div><h2>Recent requests</h2><p>Operational metadata; prompts are not captured</p></div>
              <IconButton label="All requests" tip="left" icon={ArrowRight} onClick={() => setTab("Requests")} />
            </div>
            <RequestTable rows={overview?.recent || []} providerLabels={providerLabels} empty="No requests yet. Create an API key and send your first request." />
          </section>
        </>}

        {tab === "Providers" && <ProviderKeysPanel providers={shownProviders} onRefresh={refresh} onToast={setToast} />}
        {tab === "Models" && <ModelsPanel models={shownModels} providerLabels={providerLabels} />}

        {tab === "Routing" && <>
          <div className="info-banner wide"><Waypoints size={17} /><span>An alias only picks models that passed the probes it needs. A pinned model ID never changes model.</span></div>
          <div className="route-grid">
            {["fr-fast", "fr-code", "fr-quality", "fr-vision"].map((alias) => {
              const chain = (ALIASES[alias] || []).map((id) => models.find((m) => m.id === id)).filter((m) => m?.status === "ready");
              return <section className="panel route-card" key={alias}>
                <div className="route-head"><h2 className="mono">{alias}</h2><span className="route-count">{chain.length} models</span><CopyButton value={alias} label={`Copy ${alias}`} tip="left" /></div>
                <ol className="route-chain">
                  {chain.map((model, i) => {
                    const keyed = providers.find((p) => p.id === model.provider);
                    const noKey = keyed && keyed.slots?.length > 0 && !keyed.configured;
                    return <li key={model.id} className={noKey ? "route-node idle" : "route-node"}>
                      <span className="node-number">{i + 1}</span>
                      <ProviderMark provider={model.provider} />
                      <div><b>{model.label}</b><small>{providerLabels[model.provider] ?? model.provider}{noKey ? " · no key, skipped" : ""}</small></div>
                    </li>;
                  })}
                </ol>
              </section>;
            })}
            <section className="panel route-card route-auto">
              <div className="route-head"><h2 className="mono">fr-auto</h2><span className="route-count">{jevEnabled ? "Jev classifier on" : "Deterministic"}</span><CopyButton value="fr-auto" label="Copy fr-auto" tip="left" /></div>
              <div className="auto-rules">
                <span><b>Image input</b><ArrowRight size={14} aria-label="routes to" /><code>fr-vision</code></span>
                <span><b>High reasoning</b><ArrowRight size={14} aria-label="routes to" /><code>fr-quality</code></span>
                <span><b>Low reasoning</b><ArrowRight size={14} aria-label="routes to" /><code>fr-fast</code></span>
                <span><b>Everything else</b><ArrowRight size={14} aria-label="routes to" /><code>fr-code</code></span>
              </div>
            </section>
          </div>
        </>}

        {tab === "API keys" && <section className="panel section-card">
          <div className="section-title"><div><h2>Client keys</h2><p>Each secret is shown once, at creation</p></div></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Created</th><th>Last used</th><th>Status</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {keys.map((k) => <tr key={k._id}>
                  <td><b>{k.name}</b><small className="table-sub">{k.description || "No description"}</small></td>
                  <td className="mono">{k.prefix}…</td>
                  <td><KeyScopeCell k={k} onSaved={() => void refresh()} onToast={setToast} /></td>
                  <td>{new Date(k.createdAt).toLocaleDateString()}</td>
                  <td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "Never"}</td>
                  <td><Badge value={k.status} /></td>
                  <td><div className="row-actions">
                    {k.status === "active" && <IconButton label={`Revoke ${k.name}`} tip="left" variant="danger" icon={Ban} onClick={() => void keyAction(k, "revoke")} />}
                    {k.status === "revoked" && <IconButton label={`Delete ${k.name}`} tip="left" variant="danger" icon={Trash2} onClick={() => void keyAction(k, "delete")} />}
                  </div></td>
                </tr>)}
              </tbody>
            </table>
            {keys.length === 0 && <Empty title="No API keys yet" body="Create a key to connect Cursor or an OpenAI-compatible client." />}
          </div>
        </section>}

        {tab === "Requests" && <RequestsPanel providerLabels={providerLabels} refreshKey={refreshCount} />}
        {tab === "Playground" && <Playground models={shownModels} onDone={(id) => { setToast(`Request sent · ${id}`); void refresh(); }} />}
        {tab === "Endpoints" && <EndpointsPage />}
        {tab === "Storage" && <StoragePanel />}
        {tab === "Quota" && <QuotaPanel />}
        {tab === "Users" && <UsersPanel />}

        {tab === "Settings" && <div className="settings-stack">
          <section className="panel section-card settings-card">
            <div className="settings-card-heading"><span className="settings-card-icon"><Command size={15} /></span><div><h2>Connect Cursor</h2><p>Use the gateway as Cursor's OpenAI-compatible provider.</p></div></div>
            <dl className="connect-values">
              <div><dt>Base URL</dt><dd><code>{baseUrl || "https://your-deployment.vercel.app/v1"}</code><CopyButton value={baseUrl || "https://your-deployment.vercel.app/v1"} label="Copy base URL" tip="left" /></dd></div>
              <div><dt>Models</dt><dd><code>fr-auto</code><CopyButton value="fr-auto" label="Copy fr-auto" /><code>fr-code</code><CopyButton value="fr-code" label="Copy fr-code" /></dd></div>
              <div><dt>API key</dt><dd><span className="muted">A key from the API keys page</span><IconButton label="Open API keys" tip="left" icon={ArrowRight} onClick={() => setTab("API keys")} /></dd></div>
            </dl>
            <p className="muted settings-note">Cursor's own Auto selector is separate from <code>fr-auto</code>. Which features work depends on the Cursor workflow.</p>
          </section>

          <section className="panel section-card settings-card">
            <div className="settings-card-heading">
              <span className="settings-card-icon jev"><Sparkles size={15} /></span>
              <div><h2 id="jev-settings-title">Jev classifier</h2><p>Optional guidance for <code>fr-auto</code>; deterministic routing stays the fallback.</p></div>
              <button type="button" role="switch" aria-checked={jevEnabled} aria-labelledby="jev-settings-title" aria-busy={jevSaving} className="switch" disabled={jevSaving} onClick={() => void toggleJev()}><i /></button>
            </div>
            <p className="muted settings-description">When on, <code>fr-auto</code> sends up to 8,192 characters of the latest user message and the request requirements to TypeSafe, using your Jev credits. Low confidence, timeouts and errors fall back to deterministic routing.</p>
            <dl className="jev-policy" aria-label="Classifier limits">
              <div><dt>Minimum confidence</dt><dd>0.85</dd></div>
              <div><dt>Decision deadline</dt><dd>1 sec</dd></div>
              <div><dt>Daily allowance</dt><dd>25 <span>calls per key</span></dd></div>
            </dl>
          </section>

          <section className="panel section-card settings-card">
            <div className="settings-card-heading"><span className="settings-card-icon config"><Settings2 size={15} /></span><div><h2>Deployment configuration</h2><p>Set as server-only environment variables. Values never reach the browser.</p></div></div>
            <p className="settings-description settings-auth-note">SMTP delivers the shared sign-in password. The first authorised address is created when <code>SMTP_USER</code> asks for a sign-in email. IMAP is unused.</p>
            <div className="env-grid">
              {["MONGO_DB_CONNECTION_STRING", "ADMIN_SESSION_SECRET", "STATE_ENCRYPTION_KEY", "CLIENT_KEY_HASH_SECRET", "CRON_SECRET", "JEV_TYPESAFE_API_KEY"].map((k) => <div key={k}><span className="mono">{k}</span><Badge value={k.includes("JEV") ? (configuration.jev ? "Configured" : "Not configured") : "Server only"} /></div>)}
              <div><span className="mono">SMTP_HOST · SMTP_PORT · SMTP_USER · SMTP_PASSWORD</span><Badge value={configuration.smtp ? "SMTP configured" : "SMTP missing"} /></div>
              <div><span className="mono">IMAP_HOST · IMAP_PORT</span><Badge value="Unused optional" /></div>
            </div>
          </section>

          <VisibilitySettings info={visibility} providers={providers} models={models} />
        </div>}

        {loading && !overview && <div className="loading-line" role="status"><span />Loading operational data…</div>}
      </div>
    </main>

    {modal && <div className="modal-backdrop">
      <div className="modal panel" role="dialog" aria-modal="true" aria-labelledby="key-modal-title">
        <div className="modal-title">
          <div><h2 id="key-modal-title">{freshKey ? "Key created" : "Create API key"}</h2><p>{freshKey ? "Copy it now. This secret is shown once." : "A client credential for one app or agent."}</p></div>
          <IconButton label="Close" tip="left" icon={X} onClick={closeModal} />
        </div>
        {freshKey ? <>
          <div className="secret-box"><code>{freshKey}</code><CopyButton value={freshKey} label="Copy key" variant="outline" tip="left" /></div>
          <div className="warning-banner">This key will not be shown again. Store it in your password manager or client configuration.</div>
          <button type="button" className="button primary full" onClick={closeModal}>I have copied the key <Check size={15} /></button>
        </> : <form action={createKey}>
          <label htmlFor="key-name">Key name</label>
          <input id="key-name" className="field" name="name" maxLength={64} placeholder="Cursor on laptop" required autoFocus />
          <label htmlFor="key-description">Description <small>Optional</small></label>
          <textarea id="key-description" className="field" name="description" maxLength={500} placeholder="What will this key be used for?" />
          <details className="advanced-settings">
            <summary>Advanced settings <small>{newScopes.length} of {API_SCOPES.length} scopes on</small></summary>
            <div className="scope-grid" role="group" aria-label="Scopes for the new key">{API_SCOPES.map((scope) => <label key={scope} className="scope-option"><input type="checkbox" checked={newScopes.includes(scope)} disabled={creating} onChange={(event) => setNewScopes(event.target.checked ? [...newScopes, scope] : newScopes.filter((item) => item !== scope))} />{SCOPE_LABELS[scope]}</label>)}</div>
          </details>
          <button className="button primary full" type="submit" disabled={creating}>{creating ? "Generating…" : <>Generate key <ArrowRight size={15} /></>}</button>
        </form>}
      </div>
    </div>}
  </div>;
}

const SCOPE_LABELS: Record<string, string> = { chat: "Chat", responses: "Responses", decisions: "Decisions", embeddings: "Embeddings", rerank: "Rerank", documents: "Documents", audio: "Audio", images: "Images", extract: "Extract", moderation: "Moderation", translation: "Translation", search: "Search" };

function KeyScopeCell({ k, onSaved, onToast }: { k: any; onSaved: () => void; onToast: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const current: string[] = k.scopes || [];
  async function save() {
    if (!selected.length) { onToast("Choose at least one scope"); return; }
    setSaving(true);
    try {
      const r = await fetch(`/api/admin/keys/${k._id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "scopes", scopes: selected }) });
      if (r.ok) { setEditing(false); onToast("Scopes updated"); onSaved(); }
      else onToast("Could not update scopes");
    } catch { onToast("Could not update scopes"); }
    finally { setSaving(false); }
  }
  if (!editing) return <div className="scope-cell">
    <span>{current.map((scope) => <span key={scope} className="scope-chip">{SCOPE_LABELS[scope] || scope}</span>)}{k.status === "active" && <IconButton label={`Edit scopes of ${k.name}`} className="ibtn-sm" icon={Pencil} size={13} onClick={() => { setSelected([...current]); setEditing(true); }} />}</span>
  </div>;
  return <div className="scope-cell scope-editor" role="group" aria-label={`Scopes for ${k.name}`}>
    <div className="scope-grid">{API_SCOPES.map((scope) => <label key={scope} className="scope-option"><input type="checkbox" checked={selected.includes(scope)} disabled={saving} onChange={(event) => setSelected(event.target.checked ? [...selected, scope] : selected.filter((item) => item !== scope))} />{SCOPE_LABELS[scope]}</label>)}</div>
    <div className="scope-editor-actions">
      <IconButton label="Save scopes" variant="primary" icon={Check} disabled={saving} onClick={() => void save()} />
      <IconButton label="Cancel" variant="outline" icon={X} disabled={saving} onClick={() => setEditing(false)} />
    </div>
  </div>;
}

function Badge({ value }: { value: string }) {
  return <span className={`badge ${tone(value)}`}><span className="dot" />{value}</span>;
}

function Stat({ label, value, hint, icon: Icon, onOpen }: { label: string; value: string | number; hint: string; icon: LucideIcon; onOpen: () => void }) {
  return <button type="button" className="panel stat-card" onClick={onOpen}>
    <span className="stat-top"><span>{label}</span><Icon size={16} aria-hidden="true" /></span>
    <strong>{value}</strong>
    <small>{hint}</small>
  </button>;
}

function Empty({ title, body }: { title: string; body: string }) {
  return <div className="empty-state"><div className="empty-icon"><Boxes size={19} /></div><b>{title}</b><span>{body}</span></div>;
}

function RequestTable({ rows, providerLabels, empty }: { rows: any[]; providerLabels: Record<string, string>; empty: string }) {
  return <div className="table-wrap">
    <table>
      <thead><tr><th>Model</th><th>Provider</th><th>Status</th><th>Created</th><th className="num">Duration</th><th>Request</th></tr></thead>
      <tbody>{rows.slice(0, 8).map((r, i) => {
        const duration = r.durationMs ?? r.latencyMs;
        return <tr key={r.requestId || i}>
          <td><b>{r.requestedModel || r.model || "—"}</b>{r.requestedModel && r.model && r.model !== r.requestedModel && <small className="table-sub">→ {r.model}</small>}</td>
          <td>{r.provider ? <span className="provider-cell"><ProviderMark provider={r.provider} />{providerLabels[r.provider] ?? r.provider}</span> : "—"}</td>
          <td><Badge value={r.status || "unknown"} /></td>
          <td>{r.createdAt ? new Date(r.createdAt).toLocaleString() : "—"}</td>
          <td className="num">{duration ? `${duration.toLocaleString()} ms` : "—"}</td>
          <td className="mono muted">{r.requestId || "—"}</td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && <Empty title="Nothing to show" body={empty} />}
  </div>;
}
