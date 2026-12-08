#!/usr/bin/env node
// Live checks for NVIDIA reranking, document parsing and Bolt chat.
//
// Direct mode (default): calls NVIDIA with NVIDIA_NIM_API_KEY_* from .env.
// Gateway mode: set FREEROUTER_BASE_URL and FREEROUTER_API_KEY to exercise
// /v1/models, /v1/rerank, /v1/documents/parse and /v1/chat/completions.
// Prints check names, statuses and latencies. Never prints keys or response text
// beyond short excerpts used to judge answer quality.
import nextEnv from '@next/env';
import { deflateSync } from 'node:zlib';
const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const timeout = Number(process.env.SMOKE_TIMEOUT_MS || 180000);
const gatewayBase = (process.env.FREEROUTER_BASE_URL || '').replace(/\/$/, '');
const gatewayKey = process.env.FREEROUTER_API_KEY || '';
const nvidiaKeys = Object.keys(process.env)
  .filter((name) => /^NVIDIA_NIM_API_KEY_\d+$/.test(name))
  .sort((a, b) => Number(a.split('_').pop()) - Number(b.split('_').pop()))
  .map((name) => process.env[name].trim())
  .filter(Boolean);

const RETRIEVAL = 'https://ai.api.nvidia.com/v1/retrieval';
const CHAT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const PAGE_SAMPLE = 'https://assets.ngc.nvidia.com/products/api-catalog/nemoretriever-parse/example_1.jpg';

const results = [];
const record = (name, ok, detail = '', ms = 0) => {
  results.push({ name, ok, detail, ms });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}  ${ms}ms`);
};

async function timed(fn) {
  const started = Date.now();
  try {
    return { value: await fn(), ms: Date.now() - started };
  } catch (error) {
    return { error, ms: Date.now() - started };
  }
}

function isPng(bytes) {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function pngPage(width = 64, height = 64) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0xff)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = crc32(body);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc >>> 0);
    return Buffer.concat([len, body, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function gatewayUrl(path) { return `${gatewayBase}${path}`; }

async function postJson(url, key, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await response.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, headers: response.headers, text, json };
}

async function directRerank(model, body, key) {
  const response = await fetch(`${RETRIEVAL}/${model}/reranking`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  return { status: response.status, json: await response.json().catch(() => undefined) };
}

const RELEVANCE_QUERY = 'What is the capital of France?';
const RELEVANCE_DOCS = [
  'Bananas are a good source of potassium and are grown in tropical climates.',
  'Paris is the capital and largest city of France, on the Seine river.',
  'The Eiffel Tower was completed in 1889 for the World Fair in Paris.',
  'Lyon is famous for its cuisine and its Roman-era history.',
];

function assertRanked(name, json, docs) {
  const rankings = json?.rankings;
  if (!Array.isArray(rankings) || rankings.length !== docs.length) return record(name, false, 'rankings missing or wrong length');
  const indices = rankings.map((row) => row.index);
  const unique = new Set(indices).size === docs.length && indices.every((i) => Number.isInteger(i) && i >= 0 && i < docs.length);
  if (!unique) return record(name, false, 'indices not a permutation');
  const logits = rankings.map((row) => row.logit);
  if (!logits.every(Number.isFinite)) return record(name, false, 'non-finite logits');
  const sorted = [...logits].sort((a, b) => b - a);
  const best = rankings.find((row) => row.logit === sorted[0]);
  const order = [...rankings].sort((a, b) => b.logit - a.logit).map((row) => row.index);
  const relevantTop = order[0] === 1 && order[order.length - 1] === 0;
  record(name, relevantTop && unique, `order ${order.join('>')} (Paris first, bananas last)`);
}

async function directChecks() {
  const slot = Number(process.env.NVIDIA_SMOKE_SLOT || 1);
  const key = process.env[`NVIDIA_NIM_API_KEY_${slot}`]?.trim();
  if (!key) return record(`direct: NVIDIA_NIM_API_KEY_${slot} present`, false, 'key slot not set in .env');
  console.log(`direct slot ${slot}`);

  for (const model of ['nvidia/nemotron-3.5-rerank-8b', 'nvidia/nemotron-3.5-rerank-1b']) {
    const { value, error, ms } = await timed(() => directRerank(model, { model, query: { text: RELEVANCE_QUERY }, passages: RELEVANCE_DOCS.map((text) => ({ text })), truncate: 'NONE' }, key));
    if (error) { record(`direct ${model} relevance`, false, error.message, ms); continue; }
    record(`direct ${model} HTTP ${value.status}`, value.status === 200, '', ms);
    if (value.status === 200) assertRanked(`direct ${model} ranks Paris first and bananas last`, value.json, RELEVANCE_DOCS);
  }

  const overlong = 'filler text about nothing in particular. '.repeat(3000);
  const accepted = await timed(() => directRerank('nvidia/nemotron-3.5-rerank-8b', { model: 'nvidia/nemotron-3.5-rerank-8b', query: { text: RELEVANCE_QUERY }, passages: [{ text: overlong }], truncate: 'NONE' }, key));
  record('direct NVIDIA accepts a pair above 10,240 tokens with truncate=NONE (gateway enforces the window)', accepted.value?.status === 200 && accepted.value.json?.usage?.total_tokens > 10240, `HTTP ${accepted.value?.status}, prompt tokens ${accepted.value?.json?.usage?.total_tokens}`, accepted.ms);
  const trimmed = await timed(() => directRerank('nvidia/nemotron-3.5-rerank-8b', { model: 'nvidia/nemotron-3.5-rerank-8b', query: { text: RELEVANCE_QUERY }, passages: [{ text: overlong }, { text: RELEVANCE_DOCS[1] }], truncate: 'END' }, key));
  record('direct overlong pair trimmed with truncate=END', trimmed.value?.status === 200, `HTTP ${trimmed.value?.status}`, trimmed.ms);

  const page = await timed(() => fetch(PAGE_SAMPLE, { signal: AbortSignal.timeout(60000) }).then((r) => r.arrayBuffer()));
  if (page.error) record('direct fetch parse sample page', false, page.error.message, page.ms);
  else {
    const bytes = new Uint8Array(page.value);
    record('direct sample page is a JPEG', isJpeg(bytes), `${bytes.length} bytes`);
    const parsed = await timed(() => parseDirect(bytes, 'image/jpeg', key));
    if (parsed.error) record('direct parse sample page', false, parsed.error.message, parsed.ms);
    else {
      record(`direct parse sample page HTTP ${parsed.value.status}`, parsed.value.status === 200, '', parsed.ms);
      if (parsed.value.status === 200) {
        const content = parsed.value.json?.content ?? '';
        record('direct parse returns the page text (CUDA heading and Compute Capability section)', /CUDA/.test(content) && /Compute Capability/.test(content) && parsed.value.json?.finish_reason === 'stop', `${content.length} chars, finish ${parsed.value.json?.finish_reason}, output ${parsed.value.json?.usage?.output_tokens}`);
      }
    }
  }

  const png = pngPage();
  const blank = await timed(() => parseDirect(png, 'image/png', key, 64));
  record(`direct parse PNG page HTTP ${blank.value?.status}`, blank.value?.status === 200 && blank.value.json?.finish_reason !== undefined, '', blank.ms);

  const bolt = await timed(() => postJson(CHAT, key, { model: 'nvidia/nemotron-3.5-bolt-e4b', messages: [{ role: 'user', content: 'Reply with the single word: ready' }], max_tokens: 256, stream: false, chat_template_kwargs: { enable_thinking: false } }));
  if (bolt.error) record('direct Bolt chat', false, bolt.error.message, bolt.ms);
  else {
    const content = bolt.value.json?.choices?.[0]?.message?.content ?? '';
    record(`direct Bolt chat HTTP ${bolt.value.status}`, bolt.value.status === 200 && content.trim().length > 0, `finish ${bolt.value.json?.choices?.[0]?.finish_reason}, content "${content.slice(0, 40)}"`, bolt.ms);
  }
  const boltStream = await timed(() => fetch(CHAT, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ model: 'nvidia/nemotron-3.5-bolt-e4b', messages: [{ role: 'user', content: 'Reply with the single word: ready' }], max_tokens: 256, stream: true, chat_template_kwargs: { enable_thinking: false } }), signal: AbortSignal.timeout(timeout) }).then(async (r) => ({ status: r.status, text: await r.text() })));
  if (boltStream.error) record('direct Bolt chat stream', false, boltStream.error.message, boltStream.ms);
  else {
    const deltas = boltStream.value.text.split('\n').filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]').map((line) => { try { return JSON.parse(line.slice(6)); } catch { return undefined; } }).filter(Boolean);
    const text = deltas.map((d) => d.choices?.[0]?.delta?.content ?? '').join('');
    const finished = deltas.some((d) => d.choices?.[0]?.finish_reason === 'stop');
    record(`direct Bolt chat stream HTTP ${boltStream.value.status}`, boltStream.value.status === 200 && text.trim().length > 0 && finished, `${deltas.length} chunks, "${text.trim().slice(0, 40)}"`, boltStream.ms);
  }
  const bad = await timed(() => directRerank('nvidia/nemotron-3.5-rerank-8b', { model: 'nvidia/nemotron-3.5-rerank-8b', query: { text: 'x' }, passages: [{ text: 'y' }], truncate: 'NONE' }, 'nvapi-invalid-key-for-test'));
  record('direct invalid key is rejected (NVIDIA answers 403)', bad.value?.status === 403, `HTTP ${bad.value?.status}`, bad.ms);
}

async function parseDirect(bytes, mime, key, maxOutputTokens = 1024) {
  const form = new FormData();
  form.append('document', new File([bytes], mime === 'image/png' ? 'page.png' : 'page.jpg', { type: mime }));
  form.append('options', new File([JSON.stringify({ decoding: { max_output_tokens: maxOutputTokens } })], 'options.json', { type: 'application/json' }));
  const response = await fetch(`${RETRIEVAL}/nvidia/nemotron-3.5-parse/parse`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
    body: form,
    signal: AbortSignal.timeout(timeout),
  });
  return { status: response.status, json: await response.json().catch(() => undefined) };
}

async function gatewayChecks() {
  const auth = { authorization: `Bearer ${gatewayKey}` };
  const models = await timed(() => fetch(gatewayUrl('/v1/models?type=rerank'), { headers: auth }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => undefined) })));
  record(`gateway GET /v1/models?type=rerank HTTP ${models.value?.status}`, models.value?.status === 200, '', models.ms);
  const rerankIds = (models.value?.json?.data ?? []).map((m) => m.id);
  record('gateway lists both rerank models', rerankIds.includes('nvidia/nvidia/nemotron-3.5-rerank-8b') && rerankIds.includes('nvidia/nvidia/nemotron-3.5-rerank-1b'), rerankIds.join(', '));

  const docs = await timed(() => fetch(gatewayUrl('/v1/models?type=document'), { headers: auth }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => undefined) })));
  record(`gateway GET /v1/models?type=document HTTP ${docs.value?.status}`, docs.value?.status === 200 && (docs.value.json?.data ?? []).some((m) => m.id === 'nvidia/nvidia/nemotron-3.5-parse'), '', docs.ms);

  for (const model of ['nvidia/nvidia/nemotron-3.5-rerank-8b', 'nvidia/nvidia/nemotron-3.5-rerank-1b']) {
    const r = await timed(() => postJson(gatewayUrl('/v1/rerank'), gatewayKey, { model, query: RELEVANCE_QUERY, documents: RELEVANCE_DOCS, return_documents: true }));
    if (r.error) { record(`gateway rerank ${model}`, false, r.error.message, r.ms); continue; }
    const results = r.value.json?.results ?? [];
    const topScore = results[0]?.relevance_score ?? 0;
    const ordered = results.every((row, i) => i === 0 || results[i - 1].relevance_score >= row.relevance_score);
    const order = results.map((row) => row.index);
    record(`gateway rerank ${model} HTTP ${r.value.status}`, r.value.status === 200 && order[0] === 1 && order[order.length - 1] === 0 && ordered && topScore > 0 && topScore <= 1, `order ${order.join('>')}, top score ${topScore.toFixed?.(3)}`, r.ms);
    record(`gateway rerank ${model} returns document text when requested`, results[0]?.document?.text === RELEVANCE_DOCS[1], '', 0);
  }

  const topN = await timed(() => postJson(gatewayUrl('/v1/rerank'), gatewayKey, { model: 'nvidia/nvidia/nemotron-3.5-rerank-8b', query: RELEVANCE_QUERY, documents: RELEVANCE_DOCS, top_n: 2 }));
  record('gateway rerank top_n=2 returns two results', topN.value?.status === 200 && topN.value.json?.results?.length === 2, `HTTP ${topN.value?.status}`, topN.ms);

  const overflow = 'filler text about nothing in particular. '.repeat(3000);
  const overflowReject = await timed(() => postJson(gatewayUrl('/v1/rerank'), gatewayKey, { model: 'nvidia/nvidia/nemotron-3.5-rerank-8b', query: RELEVANCE_QUERY, documents: [overflow] }));
  record('gateway overlong passage rejected 400 by default', overflowReject.value?.status === 400 && overflowReject.value?.json?.error?.code === 'input_too_large', `HTTP ${overflowReject.value?.status} ${overflowReject.value?.json?.error?.code ?? ''}`, overflowReject.ms);
  const overflowTrim = await timed(() => postJson(gatewayUrl('/v1/rerank'), gatewayKey, { model: 'nvidia/nvidia/nemotron-3.5-rerank-8b', query: RELEVANCE_QUERY, documents: [overflow, RELEVANCE_DOCS[1]], truncate: 'END', return_documents: true }));
  record('gateway overlong passage trimmed with truncate=END', overflowTrim.value?.status === 200 && overflowTrim.value.json?.results?.length === 2, `HTTP ${overflowTrim.value?.status}`, overflowTrim.ms);
  const alias = await timed(() => postJson(gatewayUrl('/v1/rerank'), gatewayKey, { model: 'fr-auto', query: 'x', documents: ['y'] }));
  record('gateway rerank rejects an alias with 404', alias.value?.status === 404, `HTTP ${alias.value?.status}`, alias.ms);

  const page = await timed(() => fetch(PAGE_SAMPLE, { signal: AbortSignal.timeout(60000) }).then((r) => r.arrayBuffer()));
  if (!page.error) {
    const bytes = new Uint8Array(page.value);
    const form = new FormData();
    form.append('model', 'nvidia/nvidia/nemotron-3.5-parse');
    form.append('max_output_tokens', '2048');
    form.append('file', new File([bytes], 'page.jpg', { type: 'image/jpeg' }));
    const parsed = await timed(() => fetch(gatewayUrl('/v1/documents/parse'), { method: 'POST', headers: auth, body: form, signal: AbortSignal.timeout(timeout) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => undefined) })));
    if (parsed.error) record('gateway parse sample page', false, parsed.error.message, parsed.ms);
    else {
      const content = parsed.value.json?.content ?? '';
      record(`gateway parse sample page HTTP ${parsed.value.status}`, parsed.value.status === 200, '', parsed.ms);
      record('gateway parse returns the page text (CUDA heading and Compute Capability section) and usage', /CUDA/.test(content) && /Compute Capability/.test(content) && parsed.value.json?.usage?.output_tokens > 0, `${content.length} chars, finish ${parsed.value.json?.finish_reason}`, 0);
    }
  }

  const oversized = new FormData();
  oversized.append('model', 'nvidia/nvidia/nemotron-3.5-parse');
  oversized.append('file', new File([new Uint8Array(4.5 * 1024 * 1024).fill(0xff)], 'huge.jpg', { type: 'image/jpeg' }));
  const big = await timed(() => fetch(gatewayUrl('/v1/documents/parse'), { method: 'POST', headers: auth, body: oversized }).then((r) => r.status));
  record(`gateway oversized parse rejected 413 (HTTP ${big.value})`, big.value === 413, '', big.ms);

  const notImage = new FormData();
  notImage.append('model', 'nvidia/nvidia/nemotron-3.5-parse');
  notImage.append('file', new File([new TextEncoder().encode('%PDF-1.4 not an image')], 'doc.pdf', { type: 'image/png' }));
  const pdf = await timed(() => fetch(gatewayUrl('/v1/documents/parse'), { method: 'POST', headers: auth, body: notImage }).then((r) => r.status));
  record(`gateway non-image parse rejected 415 (HTTP ${pdf.value})`, pdf.value === 415, '', pdf.ms);

  const stream = await timed(() => fetch(gatewayUrl('/v1/chat/completions'), { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'nvidia/nvidia/nemotron-3.5-bolt-e4b', messages: [{ role: 'user', content: 'Reply with the single word: ready' }], max_completion_tokens: 256, stream: true }), signal: AbortSignal.timeout(timeout) }).then(async (r) => ({ status: r.status, text: await r.text() })));
  if (stream.error) record('gateway Bolt chat stream', false, stream.error.message, stream.ms);
  else {
    const deltas = stream.value.text.split('\n').filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]').map((line) => { try { return JSON.parse(line.slice(6)); } catch { return undefined; } }).filter(Boolean);
    const text = deltas.map((d) => d.choices?.[0]?.delta?.content ?? '').join('');
    const finished = deltas.some((d) => d.choices?.[0]?.finish_reason === 'stop');
    record(`gateway Bolt chat stream HTTP ${stream.value.status}`, stream.value.status === 200 && text.trim().length > 0 && finished, `"${text.slice(0, 40)}"`, stream.ms);
  }

  const json = await timed(() => postJson(gatewayUrl('/v1/chat/completions'), gatewayKey, { model: 'nvidia/nvidia/nemotron-3.5-bolt-e4b', messages: [{ role: 'user', content: 'Reply with the single word: ready' }], max_completion_tokens: 256, stream: false }));
  const content = json.value?.json?.choices?.[0]?.message?.content ?? '';
  record(`gateway Bolt chat JSON HTTP ${json.value?.status}`, json.value?.status === 200 && content.trim().length > 0, `"${content.slice(0, 40)}"`, json.ms);
}

const mode = gatewayBase && gatewayKey ? 'gateway' : 'direct';
console.log(`mode: ${mode}`);
if (mode === 'direct') await directChecks();
else await gatewayChecks();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
