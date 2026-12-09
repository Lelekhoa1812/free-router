export interface CredentialFieldSpec {
  name: string;
  label: string;
  placeholder: string;
  hint: string;
  pattern: RegExp;
}

const FIELD_SPECS: Record<string, CredentialFieldSpec[]> = {
  chandra: [
    { name: "pipeline", label: "Pipeline ID", placeholder: "pl_…", hint: "The saved Datalab pipeline this slot runs. It starts with pl_.", pattern: /^pl_[A-Za-z0-9]{6,40}$/ },
    { name: "version", label: "Pipeline version", placeholder: "1", hint: "The published version number of that pipeline, as a whole number.", pattern: /^\d{1,6}$/ },
  ],
  cloudflare: [
    { name: "accountId", label: "Account ID", placeholder: "32-character hex ID", hint: "The Cloudflare account that owns the Workers AI quota. It is 32 hexadecimal characters.", pattern: /^[a-f0-9]{32}$/i },
  ],
  sightengine: [
    { name: "apiUser", label: "API user", placeholder: "1234567", hint: "The api_user shown on the Sightengine API keys page. It is sent with the API secret on every moderation request.", pattern: /^[A-Za-z0-9_-]{3,64}$/ },
  ],
};

export function credentialFieldSpecs(provider: string): CredentialFieldSpec[] {
  return FIELD_SPECS[provider] ?? [];
}

export function publicFieldSpecs(provider: string) {
  return credentialFieldSpecs(provider).map(({ name, label, placeholder, hint }) => ({ name, label, placeholder, hint }));
}

/** Validates the extra per-slot fields a provider needs next to its API key. Returns trimmed values or the first error. */
export function parseCredentialFields(provider: string, input: unknown): { fields: Record<string, string>; error?: string } {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const fields: Record<string, string> = {};
  for (const spec of credentialFieldSpecs(provider)) {
    const raw = source[spec.name];
    const value = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (!spec.pattern.test(value)) return { fields: {}, error: `${spec.label}: ${spec.hint}` };
    fields[spec.name] = value;
  }
  return { fields };
}
