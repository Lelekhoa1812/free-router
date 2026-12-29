#!/usr/bin/env node
/**
 * Fills a throwaway local database with demo data, for UI review and README screenshots.
 *
 * It refuses any database that is not on this machine. Start the app first, with the same
 * MONGO_DB_CONNECTION_STRING, MONGODB_DB, ADMIN_SESSION_SECRET, STATE_ENCRYPTION_KEY and
 * CLIENT_KEY_HASH_SECRET, then run:
 *
 *   APP_URL=http://localhost:3555 node scripts/seed-demo-data.mjs [--provider-keys .env]
 *
 * Request history, usage and client keys are synthetic. `--provider-keys` additionally saves up to
 * three slots per provider from an env file through the admin API, so the Playground can make real
 * calls. Those calls spend the accounts' quota.
 *
 * Sign in afterwards as admin@example.com with the password 246810.
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { MongoClient, ObjectId } from "mongodb";

const EMAIL = "admin@example.com";
const CODE = "246810";
const APP_URL = (process.env.APP_URL || "http://localhost:3555").replace(/\/$/, "");
const uri = process.env.MONGO_DB_CONNECTION_STRING || "";
const dbName = process.env.MONGODB_DB || "";

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(uri)) throw new Error("Refusing to seed: MONGO_DB_CONNECTION_STRING is not a local MongoDB.");
if (!dbName || dbName === "freerouter") throw new Error("Refusing to seed: set MONGODB_DB to a scratch database name.");
if (!process.env.STATE_ENCRYPTION_KEY) throw new Error("STATE_ENCRYPTION_KEY is required.");

function encryptJson(value, aad) {
  const key = createHash("sha256").update(Buffer.from(process.env.STATE_ENCRYPTION_KEY)).digest();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(value)))), cipher.final()]);
  return { v: 2, nonce: nonce.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), body: body.toString("base64url") };
}

// A small fixed-seed generator, so two runs draw the same traffic shape.
let state = 7;
const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];

const client = await new MongoClient(uri).connect();
const db = client.db(dbName);
const now = Date.now();
const DAY = 86_400_000;

await db.collection("admin_users").updateOne({ email: EMAIL }, { $setOnInsert: { email: EMAIL, createdAt: new Date(now - 40 * DAY) } }, { upsert: true });
await db.collection("admin_auth").updateOne(
  { _id: "current" },
  { $set: { password: encryptJson({ code: CODE }, "freerouter:admin-access-password:v1"), rotatedAt: new Date(now - 6 * DAY), epoch: 1 } },
  { upsert: true },
);

const login = await fetch(`${APP_URL}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: APP_URL },
  body: JSON.stringify({ email: EMAIL, password: CODE }),
});
if (!login.ok) throw new Error(`Sign-in failed with ${login.status}. Do the app and this script share one database and secrets?`);
const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
const admin = async (path, body) => {
  const response = await fetch(`${APP_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, origin: APP_URL, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
};

const clients = [
  ["Cursor on laptop", "Coding agent on the work machine", ["chat", "responses"]],
  ["Docs search pipeline", "Embeds and reranks the handbook every night", ["embeddings", "rerank", "documents"]],
  ["Research agent", "Cited reports for the product team", ["search", "chat", "decisions"]],
  ["Support triage bot", "Classifies and translates inbound tickets", ["decisions", "moderation", "translation"]],
  ["Voice and media studio", "Narration, transcripts and thumbnails", ["audio", "images"]],
  ["Old staging key", "Replaced after the October rotation", ["chat"]],
];
await db.collection("client_keys").deleteMany({});
await db.collection("client_keys").insertMany(clients.map(([name, description, scopes], index) => ({
  _id: new ObjectId(),
  name,
  description,
  prefix: `sk-fr-${randomBytes(6).toString("base64url").slice(0, 8)}`,
  tokenHash: randomBytes(32).toString("hex"),
  scopes,
  models: ["*"],
  status: name.startsWith("Old") ? "revoked" : "active",
  allowJevRouting: true,
  createdAt: new Date(now - (30 - index * 4) * DAY),
  lastUsedAt: name.startsWith("Old") ? new Date(now - 21 * DAY) : new Date(now - (index * 37 + 3) * 60_000),
  expiresAt: null,
})));

const catalog = (await admin("/api/admin/models")).data ?? [];
const favourites = ["google", "nvidia", "openrouter", "mistral", "groq", "matilda"];
const models = favourites.flatMap((provider) => catalog.filter((model) => model.provider === provider && model.status === "ready").slice(0, 3));
if (!models.length) throw new Error("The model catalog is empty.");
await db.collection("requests").deleteMany({ requestId: /^demo_/ });
const requests = Array.from({ length: 640 }, (_, index) => {
  // Skewed towards recent hours, with a daytime swell.
  const age = random() ** 1.6 * 6.8 * DAY;
  const model = models[Math.floor(random() ** 1.7 * models.length)];
  const roll = random();
  const status = roll < 0.93 ? "completed" : roll < 0.975 ? "failed" : "streaming";
  const prompt = Math.round(400 + random() ** 2 * 24_000);
  const cacheRead = random() < 0.45 ? Math.round(prompt * (0.3 + random() * 0.6)) : 0;
  const createdAt = new Date(now - (index < 14 ? index * 90_000 + 20_000 : age));
  return {
    requestId: `demo_${randomBytes(9).toString("base64url")}`,
    keyId: "demo",
    requestedModel: random() < 0.55 ? pick(["fr-code", "fr-fast", "fr-quality", "fr-auto"]) : model.id,
    model: model.id,
    provider: model.provider,
    status,
    createdAt,
    durationMs: Math.round(350 + random() ** 2 * 14_000),
    tokens: status === "completed" ? { read: prompt - cacheRead, write: Math.round(80 + random() ** 2 * 3_600), cacheRead, cacheWrite: random() < 0.12 ? Math.round(prompt * 0.2) : 0 } : null,
    expiresAt: new Date(now + 7 * DAY),
  };
});
await db.collection("requests").insertMany(requests);
console.log(`Seeded ${clients.length} client keys and ${requests.length} requests.`);

const envFile = process.argv.includes("--provider-keys") ? process.argv[process.argv.indexOf("--provider-keys") + 1] : null;
if (envFile) {
  const vars = Object.fromEntries(readFileSync(envFile, "utf8").split("\n").flatMap((line) => {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    return match ? [[match[1], match[2].replace(/^(["'])(.*)\1$/, "$2")]] : [];
  }));
  const providers = {
    openrouter: "OPEN_ROUTER_API_KEY_", google: "GEMINI_API_KEY_", nvidia: "NVIDIA_NIM_API_KEY_", mistral: "MISTRAL_API_KEY_", groq: "GROQ_API_KEY_",
    matilda: "MATILDA_API_KEY_", zenmux: "ZENMUX_API_KEY_", orcarouter: "ORCAROUTER_API_KEY_", cloudflare: "CLOUDFLARE_API_KEY_", exa: "EXA_API_KEY_",
    tavily: "TAVILY_API_KEY_", firecrawl: "FIRECRAWL_API_KEY_", fish: "FISH_AUDIO_API_KEY_", elevenlabs: "ELEVENLABS_API_KEY_", chandra: "CHANDRA_OCR_API_",
    sightengine: "SIGHTENGINE_API_KEY_", apinex: "APInex_API_KEY_",
  };
  const labels = ["Personal account", "Team project", "Side project"];
  for (const [provider, prefix] of Object.entries(providers)) {
    for (let slot = 1; slot <= 3; slot += 1) {
      const secret = vars[`${prefix}${slot}`];
      if (!secret) continue;
      const fields = provider === "cloudflare" ? { accountId: vars[`CLOUDFLARE_ACCOUNT_ID_${slot}`] }
        : provider === "chandra" ? { pipeline: vars[`CHANDRA_OCR_PIPELINE_${slot}`], version: vars[`CHANDRA_OCR_VERSION_${slot}`] }
        : provider === "sightengine" ? { apiUser: vars[`SIGHTENGINE_API_USER_${slot}`] }
        : {};
      const result = await admin("/api/admin/providers", { provider, slot, action: "save", secret, fields, label: labels[slot - 1] });
      console.log(`${provider} slot ${slot}: ${result.status} ${result.data?.health ?? result.data?.error ?? ""}`);
    }
  }
}
await client.close();
