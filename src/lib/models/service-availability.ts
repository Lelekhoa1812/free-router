import { getDb } from "@/lib/db";
import { getProviderCredentials } from "@/lib/providers/credentials";
import { EXTRACT_MODELS } from "@/lib/models/extract-catalog";
import { MODERATION_MODELS } from "@/lib/models/moderation-catalog";
import { SEARCH_MODELS } from "@/lib/models/search-catalog";
import { TRANSLATION_MODELS } from "@/lib/models/translation-catalog";

/** A moderation model is listed only while at least one Sightengine slot has an API user and is not paused or rejected. */
export async function availablePublicModerationModels() {
  const credentials = (await getProviderCredentials("sightengine")).filter((credential) => typeof credential.fields.apiUser === "string" && credential.fields.apiUser.length > 0);
  if (!credentials.length) return [];
  const rows = await (await getDb()).collection<any>("credential_health").find({ provider: "sightengine", fingerprint: { $in: credentials.map((credential) => credential.fingerprint) } }).toArray();
  const health = new Map(rows.map((row) => [row.fingerprint, row]));
  const usable = credentials.some((credential) => {
    const h = health.get(credential.fingerprint);
    return !h?.paused && h?.authStatus !== "invalid";
  });
  if (!usable) return [];
  const now = Math.floor(Date.now() / 1000);
  return MODERATION_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label }));
}

export function availablePublicExtractModels() {
  const now = Math.floor(Date.now() / 1000);
  return EXTRACT_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label }));
}

/** MyMemory is keyless, so a ready translation model is listed without any Providers slot. */
export function availablePublicTranslationModels() {
  const now = Math.floor(Date.now() / 1000);
  return TRANSLATION_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label }));
}

/** A search model is listed only while at least one slot of its provider is not paused, rejected or out of free allowance. */
export async function availablePublicSearchModels() {
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const models = SEARCH_MODELS.filter((model) => model.status === "ready");
  const listed = [];
  for (const provider of [...new Set(models.map((model) => model.provider))]) {
    const credentials = await getProviderCredentials(provider);
    if (!credentials.length) continue;
    const rows = await (await getDb()).collection<any>("credential_health").find({ provider, fingerprint: { $in: credentials.map((credential) => credential.fingerprint) } }).toArray();
    const health = new Map(rows.map((row) => [row.fingerprint, row]));
    // A slot benched for a spent monthly allowance cannot serve until it resets, so it does not keep the model listed.
    const serving = credentials.some((credential) => {
      const h = health.get(credential.fingerprint);
      const spent = h?.lastErrorCode === "upstream_quota_exhausted" && h?.cooldownUntil && new Date(h.cooldownUntil).getTime() > nowMs;
      return !h?.paused && h?.authStatus !== "invalid" && !spent;
    });
    if (serving) listed.push(...models.filter((model) => model.provider === provider));
  }
  return listed.map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label }));
}
