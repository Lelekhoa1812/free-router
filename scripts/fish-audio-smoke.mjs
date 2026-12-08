#!/usr/bin/env node
// Live check of /v1/audio/speech and /v1/audio/transcriptions on a deployed FreeRouter.
// Needs a client key with the `audio` scope in FREEROUTER_API_KEY. The key is never printed.
// Usage: FREEROUTER_API_KEY=sk-fr-... node scripts/fish-audio-smoke.mjs
const appUrl = (process.env.FREEROUTER_APP_URL || 'https://free-router-olive.vercel.app').replace(/\/$/, '');
const key = process.env.FREEROUTER_API_KEY;
if (!key) throw new Error('Set FREEROUTER_API_KEY to a client key with the audio scope.');

const headers = { authorization: `Bearer ${key}` };
const results = {};

const speech = await fetch(`${appUrl}/v1/audio/speech`, {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'fish/s3-pro-free',
    input: 'FreeRouter speech check. Routing this request through Fish Audio.',
    response_format: 'mp3',
  }),
});
results.speech = { status: speech.status, contentType: speech.headers.get('content-type'), resolvedModel: speech.headers.get('x-freerouter-resolved-model'), accountSlot: speech.headers.get('x-freerouter-account-slot') };
if (speech.ok) {
  const started = Date.now();
  const reader = speech.body.getReader();
  const chunks = [];
  let firstByteMs = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (firstByteMs === null) firstByteMs = Date.now() - started;
    chunks.push(value);
  }
  const audio = Buffer.concat(chunks);
  results.speech.bytes = audio.length;
  results.speech.chunks = chunks.length;
  results.speech.firstByteMs = firstByteMs;
  results.speech.totalMs = Date.now() - started;

  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/mpeg' }), 'speech.mp3');
  form.append('model', 'fish/transcribe-2-pro');
  form.append('language', 'en');
  const transcription = await fetch(`${appUrl}/v1/audio/transcriptions`, { method: 'POST', headers, body: form });
  const body = await transcription.json().catch(() => ({}));
  results.transcription = { status: transcription.status, resolvedModel: transcription.headers.get('x-freerouter-resolved-model'), accountSlot: transcription.headers.get('x-freerouter-account-slot'), text: body.text, duration: body.duration, language: body.language };
}

const badKey = await fetch(`${appUrl}/v1/audio/speech`, {
  method: 'POST',
  headers: { authorization: 'Bearer sk-fr-invalid', 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'fish/s3-pro-free', input: 'Hi' }),
});
const unknownModel = await fetch(`${appUrl}/v1/audio/speech`, {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'fr-auto', input: 'Hi' }),
});
results.negative = { invalidKey: badKey.status, unknownModel: unknownModel.status };

const rotation = [];
for (let i = 0; i < 6; i += 1) {
  const response = await fetch(`${appUrl}/v1/audio/speech`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'fish/s3-pro-free', input: `Rotation check ${i + 1}.` }) });
  rotation.push({ status: response.status, accountSlot: response.headers.get('x-freerouter-account-slot') });
  await response.arrayBuffer();
}
results.rotation = rotation;

console.log(JSON.stringify(results, null, 2));
