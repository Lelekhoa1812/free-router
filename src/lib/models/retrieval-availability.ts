import { getDb } from "@/lib/db";
import { getProviderCredentials } from "@/lib/providers/credentials";
import { DOCUMENT_MODELS, RERANK_MODELS } from "@/lib/models/retrieval-catalog";

type RetrievalCatalogModel = { id: string; upstream: string; status: string };

async function availableRetrievalModelIds(models: RetrievalCatalogModel[]) {
  const credentials = (await getProviderCredentials("nvidia")).filter((credential) => credential.provider === "nvidia");
  if (!credentials.length) return new Set<string>();
  const fingerprints = credentials.map((credential) => credential.fingerprint);
  const db = await getDb();
  const [health, bindings] = await Promise.all([
    db.collection<any>("credential_health").find({ provider: "nvidia", fingerprint: { $in: fingerprints } }).toArray(),
    db.collection<any>("retrieval_bindings").find({ provider: "nvidia", fingerprint: { $in: fingerprints } }).toArray(),
  ]);
  const healthByFingerprint = new Map(health.map((row) => [row.fingerprint, row]));
  const bindingByKey = new Map(bindings.map((row) => [`${row.model}:${row.fingerprint}`, row]));
  const now = Date.now();
  const isUsable = (model: RetrievalCatalogModel, fingerprint: string) => {
    const credentialHealth = healthByFingerprint.get(fingerprint);
    const binding = bindingByKey.get(`${model.upstream}:${fingerprint}`);
    if (credentialHealth?.paused || credentialHealth?.authStatus === "invalid") return false;
    if (credentialHealth?.cooldownUntil && new Date(credentialHealth.cooldownUntil).getTime() > now) return false;
    if (binding?.status === "unavailable") return false;
    if (binding?.cooldownUntil && new Date(binding.cooldownUntil).getTime() > now) return false;
    return true;
  };
  return new Set(models.filter((model) => model.status === "ready" && credentials.some((credential) => isUsable(model, credential.fingerprint))).map((model) => model.id));
}

export async function availablePublicRerankModels(now = Math.floor(Date.now() / 1000)) {
  const available = await availableRetrievalModelIds(RERANK_MODELS);
  return RERANK_MODELS.filter((model) => available.has(model.id)).map((model) => ({
    id: model.id,
    object: "model",
    created: now,
    owned_by: model.provider,
    task: "rerank",
    max_pair_tokens: model.maxPairTokens,
  }));
}

export async function availablePublicDocumentModels(now = Math.floor(Date.now() / 1000)) {
  const available = await availableRetrievalModelIds(DOCUMENT_MODELS);
  return DOCUMENT_MODELS.filter((model) => available.has(model.id)).map((model) => ({
    id: model.id,
    object: "model",
    created: now,
    owned_by: model.provider,
    task: "document_parse",
    max_output_tokens: model.maxOutputTokens,
  }));
}
