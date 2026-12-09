import { z } from "zod";
import { providers } from "@/lib/env";
import type { Provider } from "@/lib/models/catalog";
import { isValidTimeZone } from "./period";

export type QuotaMode = "off" | "observe" | "enforce";
export type QuotaScope = "group" | "model";

export interface QuotaLimit {
  /** Requests per minute. Zero or absent means unconfigured. */
  rpm?: number;
  /** Requests per provider-local day. Zero or absent means unconfigured. */
  rpd?: number;
  /** Input tokens per minute. */
  tpm?: number;
  /** Tokens per provider-local day. */
  tpd?: number;
}

export interface QuotaProviderConfig {
  scope: QuotaScope;
  timeZone: string;
  limits: QuotaLimit;
  models?: Record<string, QuotaLimit>;
}

export interface QuotaGroup {
  id: string;
  provider: Provider;
  slots: number[];
  label?: string;
}

export interface QuotaConfig {
  mode: QuotaMode;
  groups: QuotaGroup[];
  providers: Record<Provider, QuotaProviderConfig>;
}

export interface QuotaConfigResult {
  config: QuotaConfig;
  warnings: string[];
  valid: boolean;
}

const PROVIDER_IDS = [
  "google",
  "nvidia",
  "openrouter",
  "matilda",
  "zenmux",
  "orcarouter",
  "mistral",
  "tokenharbor",
  "groq",
  "novita",
  "hyperbolic",
  "inference",
  "azure",
  "fish",
  "chandra",
  "elevenlabs",
  "apinex",
  "cloudflare",
  "sightengine",
  "jina",
  "mymemory",
  "exa",
  "tavily",
  "firecrawl",
] as const satisfies readonly Provider[];

const PROVIDER_COUNT = new Map(providers.map((provider) => [provider.id, provider.count]));
const PROVIDER_LABEL = new Map(providers.map((provider) => [provider.id, provider.label]));

export const DEFAULT_PROVIDER_CONFIG: Record<Provider, QuotaProviderConfig> = {
  google: {
    scope: "model",
    timeZone: "America/Los_Angeles",
    // The public per-model table is gone. Five RPM is a conservative safety
    // default; operators should enter the current AI Studio limits.
    limits: { rpm: 5 },
  },
  nvidia: {
    scope: "model",
    timeZone: "UTC",
    // NVIDIA staff acknowledge a real-world ~40 RPM cap but publish no
    // per-model limit or reset contract.
    limits: { rpm: 40 },
  },
  openrouter: {
    scope: "group",
    timeZone: "UTC",
    // Free models: 20 RPM and 50 RPD by default; 1,000 RPD after enough
    // all-time credits. The daily counter is account-wide.
    limits: { rpm: 20, rpd: 50 },
  },
  matilda: {
    scope: "model",
    timeZone: "UTC",
    // Matilda has request-size limits rather than a documented free-tier
    // daily quota. Keep a conservative request guard.
    limits: { rpm: 5 },
  },
  zenmux: {
    scope: "group",
    timeZone: "UTC",
    // Unified free tier guard; operators configure real account bounds.
    limits: { rpm: 20 },
  },
  orcarouter: {
    scope: "group",
    timeZone: "UTC",
    // Unified free tier guard; operators configure real account bounds.
    limits: { rpm: 20 },
  },
  mistral: {
    scope: "model",
    timeZone: "UTC",
    // Conservative local guard; operators should configure account and model limits.
    limits: { rpm: 5 },
  },
  tokenharbor: {
    scope: "group",
    timeZone: "UTC",
    // Unified free tier guard; operators configure real account bounds.
    limits: { rpm: 20 },
  },
  groq: {
    scope: "model",
    timeZone: "UTC",
    // Published Groq Free plan for gpt-oss models. Other catalog IDs are not on that table.
    limits: { rpm: 30 },
    models: {
      "groq/openai/gpt-oss-120b": { rpm: 30, rpd: 1_000, tpm: 8_000, tpd: 200_000 },
      "groq/openai/gpt-oss-20b": { rpm: 30, rpd: 1_000, tpm: 8_000, tpd: 200_000 },
    },
  },
  novita: {
    scope: "model",
    timeZone: "UTC",
    // The official T1 table did not include numeric RPM or TPM on 11 November 2026.
    limits: {},
  },
  hyperbolic: {
    scope: "group",
    timeZone: "UTC",
    // Free Tier plan card: 60 RPM. The $1 phone credit is an account balance, not a request window.
    limits: { rpm: 60 },
  },
  inference: {
    scope: "group",
    timeZone: "UTC",
    // Pay as you go generation cap. The 1M included gateway requests are not a daily window.
    limits: { rpm: 30 },
  },
  azure: {
    scope: "model",
    timeZone: "UTC",
    // Published Tier 0 GlobalStandard windows. A free-trial subscription can still be blocked in the portal.
    limits: {},
    models: {
      "azure/gpt-4.1-mini": { rpm: 200, tpm: 200_000 },
      "azure/gpt-5-mini": { rpm: 500, tpm: 500_000 },
      "azure/o4-mini": { rpm: 100, tpm: 100_000 },
      "azure/text-embedding-3-small": { tpm: 1_000_000 },
    },
  },
  chandra: {
    scope: "model",
    timeZone: "UTC",
    limits: {},
  },
  elevenlabs: {
    scope: "model",
    timeZone: "UTC",
    limits: {},
  },
  apinex: {
    scope: "model",
    timeZone: "UTC",
    // APInex states 15 requests per minute per account; the 9 slots are summed conservatively per model.
    limits: { rpm: 15 },
  },
  fish: {
    scope: "model",
    timeZone: "UTC",
    // Fish Audio bills speech and transcription to account credit (HTTP 402 at zero balance) and publishes no RPM/TPM window for these routes.
    limits: {},
  },
  cloudflare: {
    scope: "model",
    timeZone: "UTC",
    // Workers AI meters free neurons per account per day, and returns quota errors that the dispatcher benches for an hour. No RPM window is published for these models.
    limits: {},
  },
  sightengine: {
    scope: "model",
    timeZone: "UTC",
    // Free plan: 2,000 operations a month, at most 500 a day and 1 request a second per account. Moderation reserves and settles
    // Sightengine operations (one per 1,000 characters) as tokens, so tpd is the 500-operation daily cap. The ledger has no monthly
    // window: the 2,000-a-month cap is enforced by Sightengine (usage_limit code 30), which benches the slot for a day.
    // The default shares one window across the slots, which is conservative; add per-slot groups in QUOTA_CONFIG_JSON when every slot is a separate account.
    limits: { rpm: 60, rpd: 500, tpd: 500 },
  },
  jina: {
    scope: "model",
    timeZone: "UTC",
    // Keyless Reader calls share the gateway's IP-based limit of 20 requests a minute. Keys are never used because they bill tokens.
    limits: { rpm: 20 },
  },
  mymemory: {
    scope: "model",
    timeZone: "UTC",
    // Anonymous MyMemory use is 5,000 characters a day per caller IP (50,000 with a contact email in `de`). Translation reserves and
    // settles characters as tokens, so tpd is the anonymous daily cap; raise it to 50,000 when MYMEMORY_CONTACT_EMAIL is set.
    // No request rate is published; 30 a minute keeps the gateway's shared IP polite.
    limits: { rpm: 30, tpd: 5_000 },
  },
  exa: {
    scope: "model",
    timeZone: "UTC",
    // Exa's Starter plan grants $10 a month that resets on the 1st; an `auto` search with at most 10 results costs about $0.007,
    // so one account covers about 1,400 searches a month. The ledger has no monthly window, so rpd 45 spreads that over 31 days.
    // Exa allows 10 searches a second per team; 60 a minute is a conservative gateway window. The default shares one window across
    // the slots; add per-slot groups in QUOTA_CONFIG_JSON when every slot is a separate Exa account.
    limits: { rpm: 60, rpd: 45 },
  },
  tavily: {
    scope: "model",
    timeZone: "UTC",
    // Tavily's free Researcher plan grants 1,000 credits a month with no card; a basic search is one credit, so rpd 30 spreads
    // that over 31 days. The plan allows 100 requests a minute per organisation, shared by every key, so 60 is a conservative window.
    // The default shares one window across the slots; add per-slot groups in QUOTA_CONFIG_JSON when every slot is a separate account.
    limits: { rpm: 60, rpd: 30 },
  },
  firecrawl: {
    scope: "model",
    timeZone: "UTC",
    // Firecrawl's free plan grants 1,000 credits a month with no card and no pay-as-you-go; a search of at most ten results costs
    // two credits, so one account covers 500 searches and rpd 15 spreads that over 31 days. The plan allows 10 searches a minute
    // per team, so 8 leaves headroom. The default shares one window across the slots; use per-slot groups for separate accounts.
    limits: { rpm: 8, rpd: 15 },
  },
};

const limitSchema = z
  .object({
    rpm: z.number().int().min(0).max(60_000).optional(),
    rpd: z.number().int().min(0).max(1_000_000).optional(),
    tpm: z.number().int().min(0).max(1_000_000_000).optional(),
    tpd: z.number().int().min(0).max(1_000_000_000).optional(),
  })
  .strict();

const providerSchema = z
  .object({
    scope: z.enum(["group", "model"]).optional(),
    timeZone: z.string().min(1).max(64).optional(),
    limits: limitSchema.optional(),
    models: z.record(z.string().min(1).max(200), limitSchema).optional(),
  })
  .strict();

const groupSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/),
    provider: z.enum(PROVIDER_IDS),
    slots: z.array(z.number().int().min(1).max(9)).min(1).max(9),
    label: z.string().min(1).max(80).optional(),
  })
  .strict();

const configSchema = z
  .object({
    mode: z.enum(["off", "observe", "enforce"]).optional(),
    groups: z.array(groupSchema).max(64).optional(),
    providers: z.record(z.string(), providerSchema).optional(),
  })
  .strict();

/** Audio-only providers bill to account credit and are not metered by the chat quota ledger. */
export const QUOTA_EXEMPT_PROVIDERS: readonly string[] = ["fish", "chandra", "elevenlabs", "cloudflare"];

function defaultGroups(): QuotaGroup[] {
  return PROVIDER_IDS.filter((provider) => !QUOTA_EXEMPT_PROVIDERS.includes(provider) && (PROVIDER_COUNT.get(provider) ?? 9) > 0).map((provider) => ({
    id: "default",
    provider,
    slots: Array.from({ length: PROVIDER_COUNT.get(provider) ?? 9 }, (_, index) => index + 1),
    label: `${PROVIDER_LABEL.get(provider) ?? provider} default account`,
  }));
}

function defaultProviderConfig(): Record<Provider, QuotaProviderConfig> {
  return Object.fromEntries(
    PROVIDER_IDS.map((provider) => [
      provider,
      {
        ...DEFAULT_PROVIDER_CONFIG[provider],
        limits: { ...DEFAULT_PROVIDER_CONFIG[provider].limits },
        ...(DEFAULT_PROVIDER_CONFIG[provider].models
          ? { models: Object.fromEntries(Object.entries(DEFAULT_PROVIDER_CONFIG[provider].models!).map(([id, limit]) => [id, { ...limit }])) }
          : {}),
      },
    ]),
  ) as Record<Provider, QuotaProviderConfig>;
}

function normalizeGroups(rawGroups: z.infer<typeof groupSchema>[] | undefined): QuotaGroup[] {
  const groups: QuotaGroup[] = rawGroups
    ? rawGroups.map((group) => ({
        id: group.id,
        provider: group.provider,
        slots: [...group.slots],
        ...(group.label ? { label: group.label } : {}),
      }))
    : defaultGroups();

  for (const provider of PROVIDER_IDS) {
    if (QUOTA_EXEMPT_PROVIDERS.includes(provider)) continue;
    const providerGroups = groups.filter((group) => group.provider === provider);
    const ids = new Set<string>();
    const assigned = new Set<number>();
    for (const group of providerGroups) {
      if (ids.has(group.id)) throw new Error(`duplicate quota group ${provider}:${group.id}`);
      ids.add(group.id);
      for (const slot of group.slots) {
        if (assigned.has(slot)) throw new Error(`quota slot ${provider}:${slot} is assigned twice`);
        assigned.add(slot);
      }
    }
    const count = PROVIDER_COUNT.get(provider) ?? 9;
    const missing = Array.from({ length: count }, (_, index) => index + 1).filter((slot) => !assigned.has(slot));
    if (missing.length) {
      const fallback = providerGroups.find((group) => group.id === "default");
      if (fallback) fallback.slots.push(...missing);
      else
        groups.push({
          id: "default",
          provider,
          slots: missing,
          label: `${PROVIDER_LABEL.get(provider) ?? provider} default account`,
        });
    }
  }
  return groups;
}

function mergeProviderConfig(
  defaults: Record<Provider, QuotaProviderConfig>,
  rawProviders: z.infer<typeof configSchema>["providers"],
): Record<Provider, QuotaProviderConfig> {
  const merged = defaults;
  for (const [provider, raw] of Object.entries(rawProviders ?? {})) {
    if (!(PROVIDER_IDS as readonly string[]).includes(provider)) throw new Error(`unknown provider ${provider}`);
    const key = provider as Provider;
    const current = merged[key];
    merged[key] = {
      ...current,
      ...(raw.scope ? { scope: raw.scope } : {}),
      ...(raw.timeZone ? { timeZone: raw.timeZone } : {}),
      limits: { ...current.limits, ...(raw.limits ?? {}) },
      ...(raw.models
        ? {
            models: Object.fromEntries(
              Object.entries(raw.models).map(([model, limit]) => [model, { ...(current.models?.[model] ?? {}), ...limit }]),
            ),
          }
        : current.models
          ? { models: current.models }
          : {}),
    };
  }
  for (const provider of PROVIDER_IDS) {
    if (!isValidTimeZone(merged[provider].timeZone)) throw new Error(`invalid time zone for ${provider}: ${merged[provider].timeZone}`);
  }
  return merged;
}

function resolveModeOverride(modeOverride?: string): QuotaMode | undefined {
  if (!modeOverride) return undefined;
  const parsed = configSchema.shape.mode.safeParse(modeOverride);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Parse a quota config object. Invalid configuration returns conservative
 * defaults plus a warning instead of enforcing a half-valid policy. A valid
 * mode override survives an invalid payload so enforce still fails closed.
 */
export function parseQuotaConfig(raw: unknown, modeOverride?: string): QuotaConfigResult {
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      config: { mode: resolveModeOverride(modeOverride) ?? "observe", groups: defaultGroups(), providers: defaultProviderConfig() },
      warnings: ["quota_config_invalid"],
      valid: false,
    };
  }
  try {
    const providers = mergeProviderConfig(defaultProviderConfig(), parsed.data.providers);
    const groups = normalizeGroups(parsed.data.groups);
    const override = resolveModeOverride(modeOverride);
    const modeValue: QuotaMode = override ?? parsed.data.mode ?? "observe";
    const warnings = modeOverride && !override ? [`quota_mode_invalid:${modeOverride}`] : [];
    for (const provider of PROVIDER_IDS) {
      const providerConfig = providers[provider];
      if (providerConfig.scope === "group" && providerConfig.models && Object.keys(providerConfig.models).length) {
        warnings.push(`quota_models_ignored:${provider}`);
      }
    }
    return {
      config: { mode: modeValue, groups, providers },
      warnings,
      valid: true,
    };
  } catch (error) {
    return {
      config: { mode: resolveModeOverride(modeOverride) ?? "observe", groups: defaultGroups(), providers: defaultProviderConfig() },
      warnings: [`quota_config_invalid:${error instanceof Error ? error.message : "unknown"}`],
      valid: false,
    };
  }
}

/** Read `QUOTA_CONFIG_JSON`, with `QUOTA_MODE` as an operational override. */
export function loadQuotaConfig(): QuotaConfigResult {
  const text = process.env.QUOTA_CONFIG_JSON?.trim();
  const mode = process.env.QUOTA_MODE?.trim();
  if (!text) {
    const base = parseQuotaConfig({}, mode || undefined);
    return base;
  }
  try {
    return parseQuotaConfig(JSON.parse(text), mode || undefined);
  } catch {
    return {
      config: { mode: resolveModeOverride(mode) ?? "observe", groups: defaultGroups(), providers: defaultProviderConfig() },
      warnings: ["quota_config_invalid_json"],
      valid: false,
    };
  }
}
