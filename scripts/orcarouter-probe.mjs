#!/usr/bin/env node
// Probes OrcaRouter's free model on every configured slot (ORCAROUTER_API_KEY_1..9): model discovery, then one
// tiny text call. On the first slot that answers, also a forced tool call and strict JSON Schema. Keys are never printed.
// The free plan is 10 requests a minute and 50 a day, so the sweep waits between slots.
// Usage: node --env-file=.env scripts/orcarouter-probe.mjs
const base = 'https://api.orcarouter.ai/v1';
const model = process.env.ORCAROUTER_PROBE_MODEL || 'deepseek/deepseek-v4.1-flash-free';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function call(key, path, init = {}) {
  const response = await fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(60_000) });
  const raw = await response.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { /* reported below */ }
  return { status: response.status, ok: response.ok, body, detail: `${response.status} ${body?.error?.code ?? ''} ${(body?.error?.message ?? raw).slice(0, 160).replace(/\s+/g, ' ')}` };
}
const chat = (key, extra) => call(key, '/chat/completions', { method: 'POST', body: JSON.stringify({ model, max_tokens: 256, ...extra }) });

const slots = [];
for (let slot = 1; slot <= 9; slot += 1) if (process.env[`ORCAROUTER_API_KEY_${slot}`]) slots.push({ slot, key: process.env[`ORCAROUTER_API_KEY_${slot}`] });
if (!slots.length) { console.log('Set ORCAROUTER_API_KEY_1 (and more slots) in .env first.'); process.exit(1); }

let failed = 0, capabilityDone = false;
for (const { slot, key } of slots) {
  const models = await call(key, '/models');
  const listed = models.ok && (models.body?.data ?? []).some((item) => item.id === model);
  const text = await chat(key, { messages: [{ role: 'user', content: 'Reply with exactly: FR_ORCA_OK' }] });
  const ok = text.ok && String(text.body?.choices?.[0]?.message?.content ?? '').includes('FR_ORCA_OK');
  if (!ok) failed += 1;
  console.log(`slot ${slot}: models ${models.ok ? `ok (${model} ${listed ? 'listed' : 'NOT listed'})` : `failed ${models.detail}`}; text ${ok ? 'passed' : `failed ${text.detail}`}`);
  if (ok && !capabilityDone) {
    capabilityDone = true;
    const tool = await chat(key, {
      messages: [{ role: 'user', content: 'What is the weather in Sydney?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', description: 'Current weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
      tool_choice: { type: 'function', function: { name: 'get_weather' } },
    });
    let toolOk = false;
    try { const fn = tool.body?.choices?.[0]?.message?.tool_calls?.[0]?.function; toolOk = fn?.name === 'get_weather' && Boolean(JSON.parse(fn.arguments).city); } catch { /* failed */ }
    console.log(`slot ${slot}: tools ${toolOk ? 'passed' : `failed ${tool.detail}`}`);
    const schema = await chat(key, {
      messages: [{ role: 'user', content: 'Give the capital of France.' }],
      response_format: { type: 'json_schema', json_schema: { name: 'capital', strict: true, schema: { type: 'object', properties: { capital: { type: 'string' } }, required: ['capital'], additionalProperties: false } } },
    });
    let schemaOk = false;
    try { schemaOk = typeof JSON.parse(schema.body?.choices?.[0]?.message?.content).capital === 'string'; } catch { /* failed */ }
    console.log(`slot ${slot}: schema ${schemaOk ? 'passed' : `failed ${schema.detail}`}`);
    if (!toolOk) failed += 1;
    if (!schemaOk) failed += 1;
  }
  await sleep(7_000);
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
