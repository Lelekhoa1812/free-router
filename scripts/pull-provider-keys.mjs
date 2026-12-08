#!/usr/bin/env node
// Reveals every stored provider key on the dashboard Providers page and writes it to .env.
// Uses a dedicated Chrome profile (Chrome blocks remote debugging on the default profile).
// Clicks only Replace, Reveal and Close; it never clicks "Verify and save". Values are never printed.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const envPath = join(root, '.env');
const appUrl = (process.env.FREEROUTER_APP_URL || 'https://free-router-olive.vercel.app').replace(/\/$/, '');
const chromePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profileDir = process.env.KEY_PULL_PROFILE || join(homedir(), '.free-router-key-pull-profile');
const debugPort = Number(process.env.KEY_PULL_DEBUG_PORT || 9333);
const signInTimeoutMs = 10 * 60 * 1000;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function providerPrefixes() {
  const source = readFileSync(join(root, 'src/lib/env.ts'), 'utf8');
  const map = new Map();
  for (const match of source.matchAll(/label:\s*"([^"]+)",\s*envPrefix:\s*"([^"]+)"/g)) map.set(match[1], match[2]);
  return map;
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

async function pageTarget() {
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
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

async function listStoredSlots(cdp) {
  return cdp.evaluate(`(() => [...document.querySelectorAll('.provider-key-row')]
    .filter((row) => !/No key is stored/.test(row.innerText))
    .map((row) => row.querySelector('button[aria-label^="Replace "]')?.getAttribute('aria-label')?.match(/^Replace (.+) slot (\\d+)$/))
    .filter(Boolean)
    .map((m) => ({ label: m[1], slot: Number(m[2]) })))()`);
}

async function revealSlot(cdp, label, slot) {
  const replaceLabel = JSON.stringify(`Replace ${label} slot ${slot}`);
  const clicked = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button[aria-label]')].find((x) => x.getAttribute('aria-label') === ${replaceLabel});
    if (b) b.click();
    return !!b;
  })()`);
  if (!clicked) return null;
  const opened = await waitFor(cdp, `!!document.querySelector('[role=dialog] input[aria-label="Stored provider key"]')`);
  if (!opened) return null;
  await cdp.evaluate(clickByText('Reveal', "document.querySelector('[role=dialog]')"));
  const value = await waitFor(
    cdp,
    `(() => { const i = document.querySelector('[role=dialog] input[aria-label="Stored provider key"]'); return i && i.value ? i.value : null; })()`,
  );
  await cdp.evaluate(`(() => { const c = document.querySelector('[role=dialog] button[aria-label="Close"]'); if (c) c.click(); return true; })()`);
  await waitFor(cdp, `!document.querySelector('[role=dialog]')`, 5000);
  return value;
}

function writeEnv(entries) {
  const updates = new Map(entries);
  const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8').split('\n') : [];
  const written = new Set();
  const out = [];
  for (const line of existing) {
    const key = line.match(/^([A-Z0-9_]+)=/)?.[1];
    if (key && updates.has(key)) {
      if (!written.has(key)) out.push(`${key}='${updates.get(key)}'`);
      written.add(key);
      continue;
    }
    out.push(line);
  }
  for (const [key, value] of entries) if (!written.has(key)) out.push(`${key}='${value}'`);
  while (out.length && out[out.length - 1] === '') out.pop();
  writeFileSync(envPath, `${out.join('\n')}\n`, { mode: 0o600 });
  chmodSync(envPath, 0o600);
}

async function main() {
  const prefixes = providerPrefixes();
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
    const slots = await listStoredSlots(cdp);
    console.log(`Found ${slots.length} stored key slots.`);

    const entries = [];
    const summary = new Map();
    for (const { label, slot } of slots) {
      const prefix = prefixes.get(label);
      if (!prefix) {
        console.log(`Skipped ${label} slot ${slot}: no envPrefix in src/lib/env.ts.`);
        continue;
      }
      const value = await revealSlot(cdp, label, slot);
      if (!value || /[\s'\n]/.test(value)) {
        console.log(`Failed ${label} slot ${slot}: ${value ? 'value contains characters that cannot be written safely' : 'key did not reveal'}.`);
        continue;
      }
      const key = `${prefix}${slot}`;
      entries.push([key, value]);
      summary.set(label, [...(summary.get(label) || []), key]);
    }

    if (entries.length) writeEnv(entries);
    for (const [label, keys] of summary) console.log(`${label}: ${keys.length} key(s) → ${keys.join(', ')}`);
    console.log(`Wrote ${entries.length} provider key(s) to .env. Values were not printed.`);
  } finally {
    cdp.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
