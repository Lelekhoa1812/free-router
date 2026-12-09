#!/usr/bin/env node
// Probes Groq's free gpt-oss models directly with slot 1 (GROQ_API_KEY_1): plain text, a forced tool call
// and strict JSON Schema output. The key is never printed. Each run spends six of the 1,000 free requests a day.
// Usage: node --env-file=.env scripts/groq-probe.mjs
const key = process.env.GROQ_API_KEY_1;
const url = 'https://api.groq.com/openai/v1/chat/completions';
const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

async function call(model, extra) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_completion_tokens: 512, ...extra }),
    signal: AbortSignal.timeout(60_000),
  });
  const raw = await response.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { /* reported below */ }
  if (!response.ok || !body) return { ok: false, detail: `${response.status} ${(body?.error?.message ?? raw).slice(0, 200).replace(/\s+/g, ' ')}` };
  return { ok: true, message: body.choices?.[0]?.message ?? {}, usage: body.usage };
}

const checks = {
  text: async (model) => {
    const r = await call(model, { messages: [{ role: 'user', content: 'Reply with exactly: FR_GROQ_OK' }] });
    return r.ok && String(r.message.content ?? '').includes('FR_GROQ_OK') ? 'passed' : `failed ${r.detail ?? JSON.stringify(r.message.content).slice(0, 80)}`;
  },
  tools: async (model) => {
    const r = await call(model, {
      messages: [{ role: 'user', content: 'What is the weather in Sydney?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', description: 'Current weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }],
      tool_choice: { type: 'function', function: { name: 'get_weather' } },
    });
    const callArgs = r.ok ? r.message.tool_calls?.[0]?.function : null;
    try { return callArgs?.name === 'get_weather' && JSON.parse(callArgs.arguments).city ? 'passed' : `failed ${r.detail ?? 'no tool call'}`; } catch { return 'failed unparseable arguments'; }
  },
  schema: async (model) => {
    const r = await call(model, {
      messages: [{ role: 'user', content: 'Give the capital of France.' }],
      response_format: { type: 'json_schema', json_schema: { name: 'capital', strict: true, schema: { type: 'object', properties: { capital: { type: 'string' } }, required: ['capital'], additionalProperties: false } } },
    });
    try { return r.ok && typeof JSON.parse(r.message.content).capital === 'string' ? 'passed' : `failed ${r.detail ?? 'bad JSON'}`; } catch { return 'failed content is not JSON'; }
  },
};

if (!key) {
  console.log('Set GROQ_API_KEY_1 in .env first.');
  process.exit(1);
}
let failed = 0;
for (const model of models) {
  for (const [name, check] of Object.entries(checks)) {
    const result = await check(model);
    if (!result.startsWith('passed')) failed += 1;
    console.log(`groq/${model} ${name}: ${result}`);
  }
}
process.exit(failed ? 1 : 0);
