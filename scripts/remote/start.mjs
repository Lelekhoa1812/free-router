#!/usr/bin/env node
// Starts the production Next.js server on loopback, the host-checking gateway, and the Cloudflare tunnel.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createGateway } from './gateway.mjs';
import { APP_PORT, GATEWAY_PORT, loadRuntimeEnv, ROOT, RUNTIME_FILE, SECRETS_FILE, STATE_DIR, TUNNEL_STATUS_PORT } from './env.mjs';

loadRuntimeEnv();

const cloudflared = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared'].find((file) => existsSync(file));
if (!cloudflared) throw new Error('cloudflared is not installed. Install it with: brew install cloudflared');

let secrets;
try { secrets = JSON.parse(readFileSync(SECRETS_FILE, 'utf8')); } catch { throw new Error('The address is not set up yet. Run pnpm remote:setup once.'); }
if (!secrets.url || !secrets.tunnelToken) throw new Error('The address is not set up yet. Run pnpm remote:setup once.');

const { host } = new URL(secrets.url);
mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

try {
  const runtime = JSON.parse(readFileSync(RUNTIME_FILE, 'utf8'));
  if (alive(runtime.supervisor)) {
    console.log(`already running: ${secrets.url}`);
    process.exit(0);
  }
} catch { /* not running */ }

if (!existsSync(`${ROOT}/.next/BUILD_ID`) && !existsSync(`${ROOT}/.next/build-manifest.json`)) {
  throw new Error('No production build found. Run pnpm build first.');
}

const children = [];
const stop = () => {
  for (const child of children) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
};

const nextBin = `${ROOT}/node_modules/next/dist/bin/next`;
const app = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(APP_PORT)], {
  cwd: ROOT,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(APP_PORT), FREE_ROUTER_BASE_URL: secrets.url },
  stdio: ['ignore', 'inherit', 'inherit'],
});
children.push(app);

const gateway = createGateway({ publicHost: host, appPort: APP_PORT });
await new Promise((resolve, reject) => {
  gateway.once('error', reject);
  gateway.listen(GATEWAY_PORT, '127.0.0.1', resolve);
});

const tunnel = spawn(cloudflared, ['tunnel', '--no-autoupdate', '--metrics', `127.0.0.1:${TUNNEL_STATUS_PORT}`, 'run'], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { PATH: '/usr/bin:/bin:/opt/homebrew/bin', HOME: process.env.HOME ?? '/', TUNNEL_TOKEN: secrets.tunnelToken },
});
children.push(tunnel);

let awake = null;
if (process.platform === 'darwin') {
  awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  children.push(awake);
}

writeFileSync(RUNTIME_FILE, JSON.stringify({
  supervisor: process.pid,
  app: app.pid,
  tunnel: tunnel.pid,
  url: secrets.url,
  startedAt: new Date().toISOString(),
}, null, 1), { mode: 0o600 });

const shutdown = (code) => {
  stop();
  gateway.close();
  process.exit(code);
};
process.on('SIGTERM', () => shutdown(143));
process.on('SIGINT', () => shutdown(130));
app.on('exit', (code) => { if (code) shutdown(code ?? 1); });
tunnel.on('exit', (code) => { if (code) shutdown(code ?? 1); });

async function waitFor(url, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

if (!await waitFor(`http://127.0.0.1:${APP_PORT}/api/health/live`)) {
  shutdown(1);
  throw new Error('FreeRouter did not become ready on the loopback port.');
}
if (!await waitFor(`http://127.0.0.1:${TUNNEL_STATUS_PORT}/ready`)) {
  console.error('cloudflared started, but the tunnel ready check did not pass yet.');
}
console.log(`address ready: ${secrets.url}`);
