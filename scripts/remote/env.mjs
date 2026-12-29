import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const STATE_DIR = process.env.FREEROUTER_STATE_DIR ?? path.join(os.homedir(), '.freerouter', 'remote');
export const SECRETS_FILE = path.join(STATE_DIR, 'secrets.json');
export const RUNTIME_FILE = path.join(STATE_DIR, 'runtime.json');
export const NAME = process.env.FREEROUTER_REMOTE_NAME ?? 'free-router';
export const GATEWAY_PORT = Number(process.env.FREEROUTER_REMOTE_PORT ?? 3300);
export const APP_PORT = Number(process.env.FREEROUTER_REMOTE_APP_PORT ?? 3301);
export const TUNNEL_STATUS_PORT = Number(process.env.FREEROUTER_REMOTE_METRICS_PORT ?? 3302);

export function loadEnvFile(file, { override = false } = {}) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return; }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    if (!key || (!override && process.env[key])) continue;
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[key] = value;
  }
}

export function loadLocalEnv() {
  loadEnvFile(path.join(ROOT, '.env'));
  loadEnvFile(path.join(os.homedir(), 'Downloads/projects/codoptic/.env.local'));
}

/** Production Next.js loads `.env.production.local` over `.env`. The tunnel must use that same database and hash secret. */
export function loadRuntimeEnv() {
  loadLocalEnv();
  loadEnvFile(path.join(ROOT, '.env.production.local'), { override: true });
}

export function cloudflareAuth() {
  loadLocalEnv();
  const token = process.env.FREEROUTER_CLOUDFLARE_API_TOKEN || process.env.CODOPTIC_CLOUDFLARE_API_TOKEN;
  const account = process.env.FREEROUTER_CLOUDFLARE_ACCOUNT_ID || process.env.CODOPTIC_CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    throw new Error('Set FREEROUTER_CLOUDFLARE_API_TOKEN and FREEROUTER_CLOUDFLARE_ACCOUNT_ID, or reuse the Codoptic Cloudflare account token.');
  }
  return { token, account };
}
