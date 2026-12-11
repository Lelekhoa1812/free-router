"use client";

import { EyeOff } from "lucide-react";
import type { DashboardVisibility } from "@/lib/dashboard-visibility-filter";

type Model = { id: string; provider: string; label: string };
type Provider = { id: string; label: string };
export type VisibilityInfo = DashboardVisibility & {
  source?: { providers: "env" | "default"; models: "env" | "default" };
  unknown?: string[];
  variables?: { providers: string; models: string };
};

/**
 * Read-only Settings card: what the dashboard hides and where that list comes from. The list is set by
 * environment variables, so changing it is a deploy, not a click.
 */
export function VisibilitySettings({ info, providers, models }: { info: VisibilityInfo; providers: Provider[]; models: Model[] }) {
  const providerLabel = (id: string) => providers.find((provider) => provider.id === id)?.label ?? id;
  const modelLabel = (id: string) => models.find((model) => model.id === id)?.label ?? id;
  const variables = info.variables ?? { providers: "DASHBOARD_HIDDEN_PROVIDERS", models: "DASHBOARD_HIDDEN_MODELS" };
  const from = (which: "env" | "default" | undefined, name: string) => which === "env" ? <>set by <code>{name}</code></> : <>defaults, <code>{name}</code> unset</>;

  return (
    <section className="panel section-card settings-card" aria-labelledby="visibility-heading">
      <div className="settings-card-heading">
        <span className="settings-card-icon"><EyeOff size={15} /></span>
        <div>
          <h2 id="visibility-heading">Hidden from the dashboard</h2>
          <p>These are left out of Providers, Models and the Playground. Routing, aliases and /v1/models are unchanged.</p>
        </div>
      </div>
      <p className="visibility-label">Providers <small>{info.providers.length} hidden · {from(info.source?.providers, variables.providers)}</small></p>
      <div className="filter-row visibility-chips">
        {info.providers.length ? info.providers.map((id) => <span key={id} className="filter-chip active" title={id}>{providerLabel(id)}</span>) : <span className="muted">None</span>}
      </div>
      <p className="visibility-label">Models <small>{info.models.length} hidden on their own · {from(info.source?.models, variables.models)}</small></p>
      <div className="filter-row visibility-chips">
        {info.models.length ? info.models.map((id) => <span key={id} className="filter-chip active" title={id}>{modelLabel(id)}</span>) : <span className="muted">None</span>}
      </div>
      {!!info.unknown?.length && <p className="error-text">Ignored, no such provider or model: {info.unknown.join(", ")}</p>}
      <p className="muted settings-note">
        To change the list, set <code>{variables.providers}</code> and <code>{variables.models}</code> in the Vercel project to comma-separated IDs
        (for example <code>apinex,azure</code> or <code>groq/llama-3.1-8b-instant</code>), or to <code>none</code> to show everything, then redeploy.
        Remove a variable to go back to its defaults.
      </p>
    </section>
  );
}
