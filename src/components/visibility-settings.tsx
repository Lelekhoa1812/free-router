"use client";

import { EyeOff, RotateCcw } from "lucide-react";
import { useState } from "react";
import { isModelHidden, type DashboardVisibility } from "@/lib/dashboard-visibility-filter";

type Model = { id: string; provider: string; label: string; status: string };
type Provider = { id: string; label: string };

/**
 * Settings card for what the dashboard hides. Each chip is a switch: pressed means hidden. Changes save at
 * once, and hiding is display only, so nothing about routing or stored keys changes.
 */
export function VisibilitySettings({ visibility, defaults, providers, models, onChange, onToast }: {
  visibility: DashboardVisibility;
  defaults: DashboardVisibility | null;
  providers: Provider[];
  models: Model[];
  onChange: (next: DashboardVisibility) => void;
  onToast: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  // Models worth a switch: anything not ready, plus anything already hidden on its own.
  const candidates = models.filter((model) => model.status !== "ready" || visibility.models.includes(model.id));

  async function save(next: DashboardVisibility, message: string) {
    if (saving) return;
    setSaving(true);
    try {
      const response = await fetch("/api/admin/settings/visibility", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
      const data = await response.json().catch(() => null);
      if (!response.ok) { onToast(data?.error ? `Could not save: ${data.error}` : "Could not save visibility"); return; }
      onChange({ providers: data.providers, models: data.models });
      onToast(message);
    } catch { onToast("Could not save visibility"); }
    finally { setSaving(false); }
  }

  const toggleProvider = (provider: Provider) => {
    const hidden = visibility.providers.includes(provider.id);
    void save({ ...visibility, providers: hidden ? visibility.providers.filter((id) => id !== provider.id) : [...visibility.providers, provider.id] }, `${provider.label} ${hidden ? "shown" : "hidden"}`);
  };
  const toggleModel = (model: Model) => {
    const hidden = visibility.models.includes(model.id);
    void save({ ...visibility, models: hidden ? visibility.models.filter((id) => id !== model.id) : [...visibility.models, model.id] }, `${model.label} ${hidden ? "shown" : "hidden"}`);
  };

  return (
    <section className="panel section-card settings-card" aria-labelledby="visibility-heading">
      <div className="settings-card-heading">
        <span className="settings-card-icon"><EyeOff size={15} /></span>
        <div>
          <h2 id="visibility-heading">Hidden from the dashboard</h2>
          <p>Highlighted entries are hidden from Providers, Models and the Playground. Select one to show it again. Routing, aliases and /v1/models are unchanged.</p>
        </div>
      </div>
      <p className="visibility-label">Providers <small>{visibility.providers.length} hidden</small></p>
      <div className="filter-row visibility-chips">
        {providers.map((provider) => {
          const hidden = visibility.providers.includes(provider.id);
          return <button key={provider.id} type="button" className={`filter-chip ${hidden ? "active" : ""}`} aria-pressed={hidden} disabled={saving} onClick={() => toggleProvider(provider)}>{provider.label}</button>;
        })}
      </div>
      <p className="visibility-label">Models not ready <small>{visibility.models.length} hidden on their own</small></p>
      <div className="filter-row visibility-chips">
        {candidates.map((model) => {
          const hidden = visibility.models.includes(model.id);
          const viaProvider = !hidden && isModelHidden(model, visibility);
          return (
            <button key={model.id} type="button" className={`filter-chip ${hidden ? "active" : ""}`} aria-pressed={hidden} disabled={saving || viaProvider} title={viaProvider ? "Hidden with its provider" : model.id} onClick={() => toggleModel(model)}>
              {model.label} <small>{model.provider}{viaProvider ? " · provider hidden" : ""}</small>
            </button>
          );
        })}
      </div>
      {defaults && (
        <button type="button" className="text-button" disabled={saving} onClick={() => void save(defaults, "Visibility reset to the defaults")}>
          <RotateCcw size={12} /> Reset to defaults
        </button>
      )}
    </section>
  );
}
