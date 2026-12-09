import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { providers } from "@/lib/env";
import { publicFieldSpecs } from "@/lib/providers/credential-fields";
import { probeSightengineCredential } from "@/lib/providers/sightengine-moderation";
import { probeExaCredential } from "@/lib/providers/exa-search";
import { probeFirecrawlCredential } from "@/lib/providers/firecrawl-search";
import { probeTavilyCredential } from "@/lib/providers/tavily-search";

export type ProviderId = (typeof providers)[number]["id"];
export type ProviderCredential = { provider: ProviderId; label: string; slot: number; secret: string; fields: Record<string, string>; fingerprint: string };
export type DuplicateSlotRef = { provider: ProviderId; providerLabel: string; slot: number; label: string | null };
type StoredCredential = { v: number; nonce: string; tag: string; body: string };

const aad = (provider: string, slot: number) => `freerouter:provider-credential:${provider}:${slot}:v1`;
const fingerprint = (secret: string, fields: Record<string, string> = {}) => createHash("sha256").update(Object.keys(fields).length ? `${secret}\n${JSON.stringify(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)))}` : secret).digest("hex");
const providerConfig = (provider: string) => providers.find((p) => p.id === provider);

export async function getProviderCredentials(provider?: ProviderId): Promise<ProviderCredential[]> {
  const db = await getDb();
  const query = provider ? { provider } : {};
  const rows = await db.collection<any>("provider_credentials").find(query).sort({ provider: 1, slot: 1 }).toArray();
  return rows.map((row) => {
    const config = providerConfig(row.provider);
    if (!config) return null;
    const stored = decryptJson<{ secret: string; fields?: Record<string, string> }>(row.encryptedSecret as StoredCredential, aad(row.provider, row.slot));
    return { provider: row.provider, label: row.label || config.label, slot: row.slot, secret: stored.secret, fields: stored.fields ?? {}, fingerprint: row.fingerprint } as ProviderCredential;
  }).filter((row): row is ProviderCredential => row !== null);
}

export async function getProviderCredentialSlots() {
  const db = await getDb();
  const [rows, slotLabelRows] = await Promise.all([
    db.collection<any>("provider_credentials").find({}, { projection: { provider: 1, slot: 1, label: 1, fingerprint: 1, fields: 1, createdAt: 1, updatedAt: 1, lastRetestAt: 1 } }).toArray(),
    db.collection<any>("provider_slot_labels").find({}, { projection: { provider: 1, slot: 1, label: 1 } }).toArray(),
  ]);
  const healthRows = rows.length ? await db.collection<any>("credential_health").find({ fingerprint: { $in: rows.map((r) => r.fingerprint) } }).toArray() : [];
  const health = new Map(healthRows.map((row) => [`${row.provider}:${row.fingerprint}`, row]));
  const customLabels = new Map(slotLabelRows.map((row) => [`${row.provider}:${row.slot}`, typeof row.label === "string" ? row.label : null]));
  const byFingerprint = new Map<string, DuplicateSlotRef[]>();
  for (const row of rows) {
    const config = providerConfig(row.provider);
    if (!config || typeof row.fingerprint !== "string") continue;
    const list = byFingerprint.get(row.fingerprint) ?? [];
    list.push({ provider: row.provider as ProviderId, providerLabel: config.label, slot: row.slot, label: row.label || null });
    byFingerprint.set(row.fingerprint, list);
  }
  return providers.map((provider) => {
    const credentials = new Map(rows.filter((row) => row.provider === provider.id).map((row) => [row.slot, row]));
    const slots = Array.from({ length: provider.count }, (_, i) => {
      const slot = i + 1, row = credentials.get(slot), h = row && health.get(`${provider.id}:${row.fingerprint}`);
      const duplicates = row
        ? (byFingerprint.get(row.fingerprint) ?? [])
            .filter((entry) => !(entry.provider === provider.id && entry.slot === slot))
            .sort((a, b) => a.provider === b.provider ? a.slot - b.slot : a.providerLabel.localeCompare(b.providerLabel))
        : [];
      return { slot, configured: Boolean(row), label: row?.label || customLabels.get(`${provider.id}:${slot}`) || null, fields: row?.fields ?? null, health: row ? (h?.authStatus || "unknown") : "empty", paused: h?.paused === true, lastSuccessAt: h?.lastSuccessAt || null, lastRetestAt: h?.lastRetestAt || row?.lastRetestAt || null, fingerprint: row?.fingerprint ? `${row.fingerprint.slice(0, 10)}…` : null, duplicates };
    });
    return { id: provider.id, label: provider.label, configured: slots.filter((s) => s.configured).length, fieldSpecs: publicFieldSpecs(provider.id), slots };
  });
}

export async function renameProviderSlot(provider: ProviderId, slot: number, label: string) {
  const config = providerConfig(provider);
  if (!config || !Number.isInteger(slot) || slot < 1 || slot > config.count) throw new Error("invalid_provider_slot");
  const trimmed = label.trim();
  if (trimmed.length > 80) throw new Error("invalid_label");
  const db = await getDb();
  const now = new Date();
  const existing = await db.collection<any>("provider_credentials").findOne({ provider, slot }, { projection: { _id: 1 } });
  if (existing) {
    const nextLabel = trimmed || `${config.label} key ${slot}`;
    await Promise.all([
      db.collection<any>("provider_credentials").updateOne({ provider, slot }, { $set: { label: nextLabel, updatedAt: now } }),
      db.collection("provider_slot_labels").deleteOne({ provider, slot }),
    ]);
    await db.collection("audit_events").insertOne({ action: "provider_credential_renamed", provider, slot, createdAt: now });
    return { label: nextLabel, configured: true };
  }
  if (trimmed) {
    await db.collection<any>("provider_slot_labels").updateOne({ provider, slot }, { $set: { provider, slot, label: trimmed, updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
    return { label: trimmed, configured: false };
  }
  await db.collection("provider_slot_labels").deleteOne({ provider, slot });
  return { label: null, configured: false };
}

export async function saveProviderCredential(input: { provider: ProviderId; slot: number; secret: string; fields?: Record<string, string>; label?: string; probeStatus: number }) {
  const config = providerConfig(input.provider);
  if (!config || !Number.isInteger(input.slot) || input.slot < 1 || input.slot > config.count) throw new Error("invalid_provider_slot");
  const db = await getDb();
  const now = new Date();
  const extraFields = input.fields ?? {};
  const fp = fingerprint(input.secret, extraFields);
  const [existing, customLabelRow] = await Promise.all([
    db.collection<any>("provider_credentials").findOne({ provider: input.provider, slot: input.slot }),
    db.collection<any>("provider_slot_labels").findOne({ provider: input.provider, slot: input.slot }),
  ]);
  if (existing?.fingerprint && existing.fingerprint !== fp) {
    await Promise.all([
      db.collection("credential_health").deleteOne({ provider: input.provider, fingerprint: existing.fingerprint }),
      db.collection("model_bindings").deleteMany({ provider: input.provider, fingerprint: existing.fingerprint }),
      db.collection("embedding_bindings").deleteMany({ provider: input.provider, fingerprint: existing.fingerprint }),
    ]);
  }
  const encryptedSecret = encryptJson({ secret: input.secret, fields: extraFields }, aad(input.provider, input.slot));
  const authStatus = input.probeStatus >= 200 && input.probeStatus < 300 ? "healthy" : input.probeStatus === 401 ? "invalid" : input.probeStatus === 429 ? "rate_limited" : "unknown";
  const resolvedLabel = input.label?.trim() || existing?.label || customLabelRow?.label || `${config.label} key ${input.slot}`;
  await Promise.all([
    db.collection<any>("provider_credentials").updateOne({ provider: input.provider, slot: input.slot }, {
      $set: { provider: input.provider, slot: input.slot, label: resolvedLabel, fingerprint: fp, encryptedSecret, fields: extraFields, updatedAt: now, probeStatus: input.probeStatus },
      $setOnInsert: { createdAt: now },
    }, { upsert: true }),
    db.collection("provider_slot_labels").deleteOne({ provider: input.provider, slot: input.slot }),
  ]);
  await db.collection<any>("credential_health").updateOne({ provider: input.provider, fingerprint: fp }, { $set: { authStatus, lastRetestAt: now, lastErrorStatus: input.probeStatus >= 400 ? input.probeStatus : null, updatedAt: now } }, { upsert: true });
  await db.collection("audit_events").insertOne({ action: existing ? "provider_credential_replaced" : "provider_credential_added", provider: input.provider, slot: input.slot, fingerprint: fp.slice(0, 10), createdAt: now });
  return { authStatus, fingerprint: fp.slice(0, 10) };
}

export async function removeProviderCredential(provider: ProviderId, slot: number) {
  const db = await getDb();
  const existing = await db.collection<any>("provider_credentials").findOne({ provider, slot });
  if (!existing) return false;
  await Promise.all([
    db.collection("provider_credentials").deleteOne({ provider, slot }),
    db.collection("provider_slot_labels").deleteOne({ provider, slot }),
    db.collection("credential_health").deleteOne({ provider, fingerprint: existing.fingerprint }),
    db.collection("model_bindings").deleteMany({ provider, fingerprint: existing.fingerprint }),
    db.collection("embedding_bindings").deleteMany({ provider, fingerprint: existing.fingerprint }),
  ]);
  await db.collection("audit_events").insertOne({ action: "provider_credential_removed", provider, slot, fingerprint: String(existing.fingerprint).slice(0, 10), createdAt: new Date() });
  return true;
}

export async function probeProviderCredential(provider: ProviderId, secret: string, fields: Record<string, string> = {}): Promise<{ status: number; ok: boolean; problem?: string }> {
  const config = providerConfig(provider);
  if (!config) throw new Error("invalid_provider");
  if (provider === "chandra") return probeChandraPipeline(config.baseUrl, secret, fields);
  if (provider === "elevenlabs") return probeElevenLabsSubscription(config.baseUrl, secret);
  if (provider === "cloudflare") return probeCloudflareModels(config.baseUrl, secret, fields);
  if (provider === "sightengine") return probeSightengineCredential(fields.apiUser ?? "", secret);
  if (provider === "exa") return probeExaCredential(secret);
  if (provider === "tavily") return probeTavilyCredential(secret);
  if (provider === "firecrawl") return probeFirecrawlCredential(secret);
  const url = provider === "openrouter" ? "https://openrouter.ai/api/v1/key" : provider === "google" ? "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1" : provider === "fish" ? `${config.baseUrl}/apikey/self` : `${config.baseUrl}/models`;
  const headers: Record<string, string> = provider === "google" ? { "x-goog-api-key": secret } : { authorization: `Bearer ${secret}` };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(12000), cache: "no-store" });
  return { status: response.status, ok: response.ok };
}

/** Datalab's pipeline GET is free and shows whether the key, the pipeline and the chosen version really exist. */
async function probeChandraPipeline(baseUrl: string, secret: string, fields: Record<string, string>): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(`${baseUrl}/pipelines/${encodeURIComponent(fields.pipeline ?? "")}`, { headers: { "X-API-Key": secret }, signal: AbortSignal.timeout(12000), cache: "no-store" });
  if (!response.ok) return { status: response.status, ok: false };
  const body = await response.json().catch(() => ({})) as { archived?: unknown; active_version?: unknown };
  if (body.archived === true) return { status: response.status, ok: false, problem: "This Datalab pipeline is archived. Choose an active pipeline." };
  const latest = typeof body.active_version === "number" ? body.active_version : undefined;
  if (latest !== undefined && Number(fields.version) > latest) return { status: response.status, ok: false, problem: `Version ${fields.version} is not published. The latest published version of this pipeline is ${latest}.` };
  return { status: response.status, ok: true };
}

/** Listing one Workers AI model is free, and proves the token can use Workers AI on this account. */
async function probeCloudflareModels(baseUrl: string, secret: string, fields: Record<string, string>): Promise<{ status: number; ok: boolean; problem?: string }> {
  const response = await fetch(`${baseUrl}/accounts/${encodeURIComponent(fields.accountId ?? "")}/ai/models/search?per_page=1`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(12000), cache: "no-store" });
  if (response.ok) return { status: response.status, ok: true };
  const body = await response.text().catch(() => "");
  if (body.includes("\"code\":9109")) {
    return { status: response.status, ok: false, problem: "Cloudflare refuses this token from this network. Remove the token's client IP filter, or allow 0.0.0.0/0 and ::/0." };
  }
  return { status: response.status, ok: false };
}

/** ElevenLabs' subscription endpoint is free, and proves the key is valid on this account. */
async function probeElevenLabsSubscription(baseUrl: string, secret: string): Promise<{ status: number; ok: boolean }> {
  const response = await fetch(`${baseUrl}/v1/user/subscription`, { headers: { "xi-api-key": secret }, signal: AbortSignal.timeout(12000), cache: "no-store" });
  return { status: response.status, ok: response.ok };
}
