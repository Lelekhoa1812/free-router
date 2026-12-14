// Loads provider keys from .env into the database, with the same probe and save code the Providers page uses.
// It never prints a key. Use it to fill a fresh database; slots already holding the same key are left alone.
//
//   npx tsx --env-file=.env --env-file=.env.production.local scripts/seed-provider-credentials.ts          (dry run)
//   npx tsx --env-file=.env --env-file=.env.production.local scripts/seed-provider-credentials.ts --apply
//   add --only=groq,exa to limit the providers
//
// The later --env-file wins, so .env.production.local picks the database and the encryption key.
import { providers } from "@/lib/env";
import { parseCredentialFields } from "@/lib/providers/credential-fields";
import { probeProviderCredential, saveProviderCredential, getProviderCredentials, type ProviderId } from "@/lib/providers/credentials";

// Extra per-slot fields live beside the secret as <NAME>_<slot>; names match credential-fields.ts.
const FIELD_ENV: Record<string, Record<string, string>> = {
  chandra: { pipeline: "CHANDRA_OCR_PIPELINE_", version: "CHANDRA_OCR_VERSION_" },
  cloudflare: { accountId: "CLOUDFLARE_ACCOUNT_ID_" },
  sightengine: { apiUser: "SIGHTENGINE_API_USER_" },
};

const apply = process.argv.includes("--apply");
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function main() {
  if (!process.env.MONGO_DB_CONNECTION_STRING || !process.env.STATE_ENCRYPTION_KEY) throw new Error("MONGO_DB_CONNECTION_STRING and STATE_ENCRYPTION_KEY are required");
  console.log(`${apply ? "APPLY" : "DRY RUN"} into database ${process.env.MONGODB_DB ?? "freerouter"}`);
  const existing = apply ? await getProviderCredentials() : [];
  const have = new Map(existing.map((row) => [`${row.provider}:${row.slot}`, row.secret]));
  const totals: Record<string, number> = {};
  const count = (key: string) => { totals[key] = (totals[key] ?? 0) + 1; };

  for (const provider of providers) {
    if (provider.count <= 0 || (only && !only.includes(provider.id))) continue;
    const results: string[] = [];
    for (let slot = 1; slot <= provider.count; slot++) {
      const secret = process.env[`${provider.envPrefix}${slot}`]?.trim();
      if (!secret) continue;
      const raw: Record<string, string> = {};
      for (const [name, prefix] of Object.entries(FIELD_ENV[provider.id] ?? {})) raw[name] = process.env[`${prefix}${slot}`] ?? "";
      const parsed = parseCredentialFields(provider.id, raw);
      if (parsed.error) { results.push(`${slot}:fields-invalid`); count("fields-invalid"); continue; }
      if (have.get(`${provider.id}:${slot}`) === secret) { results.push(`${slot}:already`); count("already"); continue; }
      if (!apply) { results.push(`${slot}:would-add`); count("would-add"); continue; }
      try {
        const probe = await probeProviderCredential(provider.id as ProviderId, secret, parsed.fields);
        const saved = await saveProviderCredential({ provider: provider.id as ProviderId, slot, secret, fields: parsed.fields, probeStatus: probe.status });
        results.push(`${slot}:${saved.authStatus}`);
        count(saved.authStatus);
      } catch (error) {
        results.push(`${slot}:error(${error instanceof Error ? error.name : "unknown"})`);
        count("error");
      }
      await sleep(250);
    }
    if (results.length) console.log(`${provider.id.padEnd(12)} ${results.join(" ")}`);
  }
  console.log("totals:", JSON.stringify(totals));
  process.exit(0);
}

main().catch((error) => { console.error("failed:", error instanceof Error ? error.message : error); process.exit(1); });
