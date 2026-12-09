import { getDb } from "@/lib/db";
import { getProviderCredentials } from "@/lib/providers/credentials";
import { EXTRACT_MODELS } from "@/lib/models/extract-catalog";
import { MODERATION_MODELS } from "@/lib/models/moderation-catalog";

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
