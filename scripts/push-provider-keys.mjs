#!/usr/bin/env node
// Enters provider keys from .env into the dashboard Providers page, one slot at a time.
// Uses the same dedicated Chrome profile as pull-provider-keys.mjs so the dashboard sign-in persists.
// Keys are typed through the DevTools protocol and are never printed. Only "Add", "Replace" and "Verify and save" are clicked.
// Usage: PUSH_PROVIDER=fish node scripts/push-provider-keys.mjs   (default: fish)
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const envPath = join(root, '.env');
const appUrl = (process.env.FREEROUTER_APP_URL || 'https://free-router-olive.vercel.app').replace(/\/$/, '');
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profileDir = process.env.KEY_PULL_PROFILE || join(homedir(), '.free-router-key-pull-profile');
const debugPort = Number(process.env.KEY_PULL_DEBUG_PORT || 9333);
const signInTimeoutMs = 10 * 60 * 1000;
const providerId = process.env.PUSH_PROVIDER || 'fish';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function providerConfig() {
  const source = readFileSync(join(root, 'src/lib/env.ts'), 'utf8');
  const match = source.match(new RegExp(`\\{\\s*id:\\s*"${providerId}",\\s*label:\\s*"([^"]+)",\\s*envPrefix:\\s*"([^"]+)",\\s*baseUrl:[^}]*count:\\s*(\\d+)`));
  if (!match) throw new Error(`Provider ${providerId} is not registered in src/lib/env.ts.`);
  return { label: match[1], envPrefix: match[2], count: Number(match[3]) };
}

// Extra per-slot fields that live beside the secret, as <NAME>_<slot> in .env.
// The field names match src/lib/providers/credential-fields.ts.
const FIELD_ENV = {
  sightengine: { apiUser: 'SIGHTENGINE_API_USER_' },
  cloudflare: { accountId: 'CLOUDFLARE_ACCOUNT_ID_' },
  chandra: { pipeline: 'CHANDRA_OCR_PIPELINE_', version: 'CHANDRA_OCR_VERSION_' },
};

function fieldsFromEnv(fieldPrefixes, count) {
  const bySlot = new Map();
  if (!fieldPrefixes || !existsSync(envPath)) return bySlot;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!match) continue;
    for (const [field, prefix] of Object.entries(fieldPrefixes)) {
      if (!match[1].startsWith(prefix)) continue;
      const slot = Number(match[1].slice(prefix.length));
      const value = match[2].trim().replace(/^['"]|['"]$/g, '');
      if (!value || slot < 1 || slot > count) continue;
      bySlot.set(slot, { ...(bySlot.get(slot) ?? {}), [field]: value });
    }
  }
  return bySlot;
}

function keysFromEnv({ envPrefix, count }) {
  if (!existsSync(envPath)) throw new Error('.env is missing.');
  const values = new Map();
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!match || !match[1].startsWith(envPrefix)) continue;
    const value = match[2].trim().replace(/^['"]|['"]$/g, '');
    if (value) values.set(Number(match[1].slice(envPrefix.length)), value);
  }
  return [...values.entries()].filter(([slot]) => slot >= 1 && slot <= count).sort(([a], [b]) => a - b);
}

async function debuggerVersion() {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`).catch(() => null);
  return response && response.ok;
}

async function startChrome() {
  if (await debuggerVersion()) return;
  if (!existsSync(chromePath)) throw new Error(`Chrome not found at ${chromePath}. Set CHROME_PATH.`);
  const child = spawn(
    chromePath,
    [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', appUrl],
    { stdio: 'ignore', detached: true },
  );
  child.unref();
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await debuggerVersion()) return;
    await sleep(500);
  }
  throw new Error('Chrome did not open its debugging port.');
}

async function findPage() {
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  return targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
}

async function pageTarget() {
  let page = await findPage();
  if (!page) {
    await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(`${appUrl}/`)}`, { method: 'PUT' });
    for (let attempt = 0; attempt < 20 && !page; attempt += 1) {
      await sleep(500);
      page = await findPage();
    }
  }
  if (!page) throw new Error('No Chrome page target found.');
  return page;
}

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
  }

  open() {
    return new Promise((resolveOpen, rejectOpen) => {
      this.socket.onopen = () => resolveOpen();
      this.socket.onerror = () => rejectOpen(new Error('Could not connect to Chrome debugging.'));
      this.socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
      };
    });
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolveSend, rejectSend) => this.pending.set(id, { resolve: resolveSend, reject: rejectSend }));
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error('Page script failed.');
    return result.result.value;
  }

  close() {
    this.socket.close();
  }
}

async function waitFor(cdp, expression, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await cdp.evaluate(expression);
    if (value) return value;
    await sleep(300);
  }
  return null;
}

const clickByText = (text, scope = 'document') => `(() => {
  const el = [...${scope}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(text)});
  if (el) el.click();
  return !!el;
})()`;

async function signIn(cdp) {
  const deadline = Date.now() + signInTimeoutMs;
  let announced = false;
  while (Date.now() < deadline) {
    const signedIn = await cdp.evaluate(`[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Providers')`);
    if (signedIn) return;
    if (!announced) {
      console.log('Sign in to the dashboard in the Chrome window that just opened. Waiting…');
      announced = true;
    }
    await sleep(3000);
  }
  throw new Error('Sign-in timed out after 10 minutes.');
}

async function enterSlot(cdp, label, slot, secret, fields = {}) {
  const existing = await cdp.evaluate(`!!document.querySelector(${JSON.stringify(`button[aria-label="Replace ${label} slot ${slot}"]`)})`);
  const openLabel = existing ? `Replace ${label} slot ${slot}` : `Add ${label} slot ${slot}`;
  const opened = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button[aria-label]')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(openLabel)});
    if (b) b.click();
    return !!b;
  })()`);
  if (!opened) return `no button for ${openLabel}`;
  if (!await waitFor(cdp, `!!document.querySelector('[role=dialog] input[name="secret"]')`)) return 'dialog did not open';
  await cdp.evaluate(`document.querySelector('[role=dialog] input[name="secret"]').focus()`);
  await cdp.send('Input.insertText', { text: secret });
  const typed = await cdp.evaluate(`document.querySelector('[role=dialog] input[name="secret"]').value.length`);
  if (typed !== secret.length) return `typed ${typed} of ${secret.length} characters`;
  for (const [name, value] of Object.entries(fields)) {
    // A replaced slot opens with its stored value prefilled: select it so the typed value overwrites it.
    await cdp.evaluate(`(() => { const el = document.querySelector('[role=dialog] input[name="field_${name}"]'); el.focus(); el.select(); })()`);
    await cdp.send('Input.insertText', { text: value });
    const fieldTyped = await cdp.evaluate(`document.querySelector('[role=dialog] input[name="field_${name}"]').value.length`);
    if (fieldTyped !== value.length) return `typed ${fieldTyped} of ${value.length} characters into ${name}`;
  }
  await cdp.evaluate(`if (!window.__fetchWrapped) { window.__fetchWrapped = true; const original = window.fetch.bind(window); window.fetch = async (...args) => { const isSave = String(args[0]).includes('/api/admin/providers') && args[1]?.method === 'POST'; if (!isSave) return original(...args); const started = Date.now(); window.__lastSave = 'pending'; try { const r = await original(...args); const body = await r.clone().text(); window.__lastSave = 'status ' + r.status + ' after ' + (Date.now() - started) + 'ms: ' + body.replace(/\\s+/g, ' ').slice(0, 200); return r; } catch (e) { window.__lastSave = 'threw ' + e.name + ' after ' + (Date.now() - started) + 'ms'; throw e; } }; }`);
  await cdp.evaluate(clickByText('Verify and save', "document.querySelector('[role=dialog]')"));
  // A click can be swallowed while the last typed field still has focus: if the button never switched to its
  // "Checking and saving" state, press Enter in the form (the standard submit) and click again.
  await sleep(1500);
  const submitting = await cdp.evaluate(`/Checking and saving/.test(document.querySelector('[role=dialog]')?.innerText || '') || !document.querySelector('[role=dialog]')`);
  if (!submitting) {
    await cdp.evaluate(`document.querySelector('[role=dialog] form')?.requestSubmit()`);
  }
  const closed = await waitFor(cdp, `!document.querySelector('[role=dialog]') || !!document.querySelector('[role=dialog] .error-text')`, 60000);
  if (!closed) {
    // Report what the dialog says (innerText excludes typed input values), then close it so the next slot starts clean.
    if (process.env.PUSH_DEBUG_SHOT) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      (await import('node:fs')).writeFileSync(process.env.PUSH_DEBUG_SHOT, Buffer.from(shot.data, 'base64'));
    }
    const text = await cdp.evaluate(`(document.querySelector('[role=dialog]')?.innerText || '').replace(/\\s+/g, ' ').slice(-260)`);
    await cdp.evaluate(`(document.querySelector('[role=dialog] button[aria-label="Close"]') || [...document.querySelectorAll('[role=dialog] button')].find((x) => /cancel|close/i.test(x.innerText)))?.click()`);
    await waitFor(cdp, `!document.querySelector('[role=dialog]')`, 5000);
    const invalid = await cdp.evaluate(`[...document.querySelectorAll('[role=dialog] input')].filter((x) => !x.validity.valid).map((x) => x.name + ':' + (x.validationMessage || '')).join(', ')`);
    const net = await cdp.evaluate(`window.__lastSave || 'no request sent'`);
    const nowConfigured = await cdp.evaluate(`!!document.querySelector(${JSON.stringify(`button[aria-label="Replace ${label} slot ${slot}"]`)})`);
    return `save did not finish (request: ${net}; invalid fields: ${invalid || 'none'}; slot now ${nowConfigured ? 'configured' : 'empty'})`;
  }
  const error = await cdp.evaluate(`document.querySelector('[role=dialog] .error-text')?.innerText || null`);
  if (error) {
    await cdp.evaluate(`document.querySelector('[role=dialog] button[aria-label="Close"]')?.click()`);
    return `rejected: ${error}`;
  }
  await waitFor(cdp, `!document.querySelector('[role=dialog]')`, 5000);
  return null;
}

async function main() {
  const provider = providerConfig();
  const keys = keysFromEnv(provider);
  if (!keys.length) {
    console.log(`No ${provider.envPrefix}<n> values are set in .env. Nothing to push.`);
    return;
  }
  console.log(`Pushing ${keys.length} ${provider.label} key(s) from .env (values are not printed).`);

  await startChrome();
  const target = await pageTarget();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.open();
  try {
    await cdp.send('Page.navigate', { url: `${appUrl}/` });
    await sleep(1500);
    await signIn(cdp);
    await cdp.evaluate(clickByText('Providers'));
    await waitFor(cdp, `document.querySelectorAll('.provider-key-row').length > 0`);

    const fieldsBySlot = fieldsFromEnv(FIELD_ENV[providerId], provider.count);
    const requiredFields = Object.keys(FIELD_ENV[providerId] ?? {});
    for (const [slot, secret] of keys) {
      const fields = fieldsBySlot.get(slot) ?? {};
      const missing = requiredFields.filter((name) => !fields[name]);
      if (missing.length) {
        console.log(`slot ${String(slot).padStart(2, '0')}: skipped (set ${missing.map((name) => `${FIELD_ENV[providerId][name]}${slot}`).join(', ')} in .env)`);
        continue;
      }
      const problem = await enterSlot(cdp, provider.label, slot, secret, fields);
      const health = problem ? null : await waitFor(cdp, `(() => {
        const b = [...document.querySelectorAll('button[aria-label]')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(`Retest ${provider.label} slot ${slot}`)} || x.getAttribute('aria-label') === ${JSON.stringify(`Replace ${provider.label} slot ${slot}`)});
        const row = b && b.closest('.provider-key-row');
        return row ? row.querySelector('.badge')?.innerText.trim() || null : null;
      })()`, 5000);
      console.log(`slot ${String(slot).padStart(2, '0')}: ${problem ? `not saved (${problem})` : `saved · status ${health ?? 'unknown'}`}`);
    }
  } finally {
    cdp.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
