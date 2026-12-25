// Live capability and latency probe for NVIDIA NIM chat models, against the same host the gateway uses.
// Usage: node --env-file=.env scripts/nvidia-nim-probe.mjs [--out report.json] [--only id,id] [--suite basic,vision,code,context]
// Prints no keys. Generated code is run in a `node --permission` child with an empty environment: it cannot read or
// write files or start processes, but it can still use the network.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
// Defaults to NVIDIA NIM; --base and --prefix point the same probe at another OpenAI-compatible provider.
const BASE = arg("--base", "https://integrate.api.nvidia.com/v1");
const PREFIX = arg("--prefix", "NVIDIA_NIM_API_KEY_");
// --slot pins one key slot, for providers where only some accounts are admitted.
const SLOT = Number(arg("--slot", 0));
const KEYS = Array.from({ length: 9 }, (_, i) => (SLOT && SLOT !== i + 1 ? "" : process.env[`${PREFIX}${i + 1}`])).filter(Boolean);
if (!KEYS.length) throw new Error(`No ${PREFIX}n set`);
const OUT = arg("--out", "nvidia-probe.json");
const SUITES = arg("--suite", "basic,code,context").split(",");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Models that only embed, classify or translate have no chat route here.
const NOT_CHAT = /embed|nvclip|arctic|gliner|detector|nemoguard|safety-guard|riva|starcoder/i;

async function chat(key, body, timeoutMs = 120_000) {
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    try {
      const response = await fetch(`${BASE}/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(timeoutMs),
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }),
      });
      if (!response.ok) {
        const error = (await response.text()).slice(0, 600);
        if ((response.status === 429 || response.status >= 500) && attempt < 2) { await sleep(15_000 * (attempt + 1)); continue; }
        return { ok: false, status: response.status, error, ms: Date.now() - started };
      }
      let content = "", reasoning = "", ttft = null, usage = null, finish = null, streamError = null, buffer = "";
      const calls = [];
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n"); buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let event; try { event = JSON.parse(data); } catch { continue; }
          if (event.error) streamError = JSON.stringify(event.error).slice(0, 300);
          if (event.usage) usage = event.usage;
          const choice = event.choices?.[0]; if (!choice) continue;
          if (choice.finish_reason) finish = choice.finish_reason;
          const delta = choice.delta ?? {};
          const thought = delta.reasoning_content ?? delta.reasoning ?? "";
          if ((delta.content || thought || delta.tool_calls) && ttft === null) ttft = Date.now() - started;
          content += delta.content ?? ""; reasoning += thought;
          for (const call of delta.tool_calls ?? []) {
            const slot = (calls[call.index ?? 0] ??= { id: "", name: "", arguments: "" });
            slot.id ||= call.id ?? ""; slot.name += call.function?.name ?? ""; slot.arguments += call.function?.arguments ?? "";
          }
        }
      }
      return { ok: !streamError, status: 200, error: streamError, content, reasoningChars: reasoning.length, calls: calls.filter(Boolean), usage, finish, ttft, ms: Date.now() - started };
    } catch (error) {
      return { ok: false, status: 0, error: error.name === "TimeoutError" ? "timeout" : String(error.message), ms: Date.now() - started };
    }
  }
}

const brief = (r) => ({ ok: r.ok, status: r.status, ms: r.ms, ttft: r.ttft, finish: r.finish, out: r.usage?.completion_tokens, reasoningChars: r.reasoningChars, ...(r.error ? { error: r.error.slice(0, 300) } : {}) });
const parseJson = (text) => { try { return JSON.parse(text.trim()); } catch { return undefined; } };

// --- vision fixture: a white PNG with large black digits, so a pass needs real image reading ---
function digitsPng(text) {
  const font = { 0: "111101101101111", 1: "010110010010111", 2: "111001111100111", 3: "111001111001111", 4: "101101111001001", 5: "111100111001111", 6: "111100111101111", 7: "111001001001001", 8: "111101111101111", 9: "111101111001111" };
  const s = 24, width = text.length * 4 * s + s, height = 7 * s, raw = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0;
  [...text].forEach((d, n) => [...font[d]].forEach((bit, i) => {
    if (bit !== "1") return;
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      const x = s + n * 4 * s + (i % 3) * s + dx, y = s + Math.floor(i / 3) * s + dy, o = y * (width * 3 + 1) + 1 + x * 3;
      raw.fill(0, o, o + 3);
    }
  }));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

const TOOL = { type: "function", function: { name: "get_weather", description: "Get the weather for a city.", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"], additionalProperties: false } } };
const SCHEMA = { type: "json_schema", json_schema: { name: "order", strict: true, schema: { type: "object", additionalProperties: false, required: ["customer", "items", "urgent"], properties: { customer: { type: "string" }, urgent: { type: "boolean" }, items: { type: "array", items: { type: "object", additionalProperties: false, required: ["sku", "qty"], properties: { sku: { type: "string" }, qty: { type: "integer" } } } } } } } };

async function vision(model, key) {
  const digits = "7319";
  const r = await chat(key, { model, max_tokens: 2048, messages: [{ role: "user", content: [{ type: "text", text: "What number is written in this image? Reply with the digits only." }, { type: "image_url", image_url: { url: `data:image/png;base64,${digitsPng(digits)}` } }] }] }, 180_000);
  return { pass: r.ok && r.content.includes(digits), ...brief(r), sample: r.content?.slice(0, 120) };
}

async function basic(model, key) {
  const result = {};
  const text = await chat(key, { model, messages: [{ role: "user", content: "Reply with exactly: FR_TEXT_OK" }], max_tokens: 2048 });
  result.text = { pass: text.ok && /FR_TEXT_OK/.test(text.content), ...brief(text) };
  // A model that is gone, refuses the key or never answers would fail every later check the same way.
  if (!text.ok && [0, 404, 410, 401, 403].includes(text.status)) return result;

  const ask = [{ role: "system", content: "Use tools when they help." }, { role: "user", content: "What is the weather in Hanoi right now?" }];
  const auto = await chat(key, { model, messages: ask, tools: [TOOL], tool_choice: "auto", max_tokens: 2048 });
  const call = auto.calls?.[0];
  const autoPass = auto.ok && call?.name === "get_weather" && /hanoi/i.test(parseJson(call.arguments)?.city ?? "");
  const forced = await chat(key, { model, messages: ask, tools: [TOOL], tool_choice: "required", max_tokens: 2048 });
  const forcedCall = forced.calls?.[0];
  result.tools = { pass: false, auto: { pass: autoPass, ...brief(auto) }, forced: { pass: forced.ok && forcedCall?.name === "get_weather" && !!parseJson(forcedCall.arguments)?.city, ...brief(forced) } };
  if (autoPass) {
    const next = await chat(key, { model, tools: [TOOL], max_tokens: 2048, messages: [...ask,
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: call.name, arguments: call.arguments } }] },
      { role: "tool", tool_call_id: "call_1", content: JSON.stringify({ temp_c: 31, sky: "thunderstorms" }) }] });
    result.tools.continuation = { pass: next.ok && /31|thunder/i.test(next.content), ...brief(next) };
    result.tools.pass = result.tools.continuation.pass;
  }

  const schemaRuns = [];
  for (const prompt of ["Acme Pty Ltd needs 3 of SKU A-100 and 12 of SKU B-7, as soon as possible.", "Order from Bluegum Cafe: one SKU MUG-1. No rush. Also tell me a joke about it."]) {
    const r = await chat(key, { model, messages: [{ role: "user", content: prompt }], response_format: SCHEMA, max_tokens: 3000 });
    const value = r.ok ? parseJson(r.content) : undefined;
    const valid = !!value && typeof value.customer === "string" && typeof value.urgent === "boolean" && Array.isArray(value.items) && value.items.length > 0
      && value.items.every((i) => typeof i.sku === "string" && Number.isInteger(i.qty) && Object.keys(i).length === 2) && Object.keys(value).length === 3;
    schemaRuns.push({ pass: valid, ...brief(r), ...(valid ? {} : { sample: r.content?.slice(0, 160) }) });
  }
  result.schema = { pass: schemaRuns.every((r) => r.pass), runs: schemaRuns };

  result.vision = await vision(model, key);

  const speed = await chat(key, { model, messages: [{ role: "user", content: "Write about 300 words explaining how a hash map works." }], max_tokens: 2048 });
  const generating = speed.ms - (speed.ttft ?? 0);
  result.speed = { ...brief(speed), tps: speed.usage?.completion_tokens && generating > 0 ? Math.round(speed.usage.completion_tokens / (generating / 1000)) : null };
  return result;
}

// --- coding benchmark: each answer is executed against hidden assertions ---
const TASKS = [
  { id: "intervals", prompt: "Write a JavaScript function mergeIntervals(list) that merges overlapping or touching [start,end] intervals and returns them sorted by start. Do not mutate the input.",
    test: `const i=[[5,7],[1,3],[3,4],[10,12],[11,11]];const s=JSON.stringify(i);assert.deepStrictEqual(mergeIntervals(i),[[1,4],[5,7],[10,12]]);assert.strictEqual(JSON.stringify(i),s);assert.deepStrictEqual(mergeIntervals([]),[]);` },
  { id: "lru", prompt: "Write a JavaScript class LRUCache with constructor(capacity), get(key) returning -1 when absent, and put(key,value), both O(1). get and put both refresh recency.",
    test: `const c=new LRUCache(2);c.put(1,1);c.put(2,2);assert.strictEqual(c.get(1),1);c.put(3,3);assert.strictEqual(c.get(2),-1);c.put(1,10);c.put(4,4);assert.strictEqual(c.get(3),-1);assert.strictEqual(c.get(1),10);const z=new LRUCache(1);z.put("a",0);assert.strictEqual(z.get("a"),0);` },
  { id: "csv", prompt: "Write a JavaScript function parseCSV(text) following RFC 4180: returns an array of rows of string fields; handle quoted fields with commas, doubled quotes and embedded newlines; accept \\n or \\r\\n; ignore one trailing newline.",
    test: `assert.deepStrictEqual(parseCSV('a,b,c\\r\\n1,"x, y","say ""hi"""\\n"multi\\nline",,z\\n'),[["a","b","c"],["1","x, y",'say "hi"'],["multi\\nline","","z"]]);assert.deepStrictEqual(parseCSV('""'),[[""]]);` },
  { id: "topo", prompt: "Write a JavaScript function buildOrder(tasks, deps) where deps is a list of [before, after] pairs. Return a valid order containing every task, choosing the lexicographically smallest available task each step. Throw an Error whose message contains 'cycle' when the dependencies are cyclic.",
    test: `assert.deepStrictEqual(buildOrder(["d","c","b","a"],[["c","a"],["d","b"]]),["c","a","d","b"]);assert.throws(()=>buildOrder(["a","b"],[["a","b"],["b","a"]]),/cycle/i);` },
  { id: "expr", prompt: "Write a JavaScript function evaluate(expression) for + - * / with parentheses, unary minus, decimals and spaces, with normal precedence. Do not use eval or Function.",
    test: `assert.strictEqual(evaluate("2+3*4"),14);assert.strictEqual(evaluate("-(3+2)*-2"),10);assert.strictEqual(evaluate(" 10 / 4 - 1.5 "),1);assert.strictEqual(evaluate("2*(3+(4-1))*2"),24);assert.strictEqual(evaluate("8/2/2"),2);` },
  { id: "async", prompt: "Write a JavaScript async function mapLimit(items, limit, fn) that maps items with at most `limit` calls of fn(item, index) running at once, keeps result order, and rejects with the first error without starting further calls.",
    test: `(async()=>{let a=0,m=0;const r=await mapLimit([30,5,20,1,10],2,async(x,i)=>{a++;m=Math.max(m,a);await new Promise(s=>setTimeout(s,x));a--;return i*10});assert.deepStrictEqual(r,[0,10,20,30,40]);assert.strictEqual(m,2);let n=0;await assert.rejects(mapLimit([1,2,3,4,5,6],2,async(x)=>{n++;await new Promise(s=>setTimeout(s,x*5));if(x===2)throw new Error("boom")}),/boom/);await new Promise(s=>setTimeout(s,80));assert.ok(n<=3);})().catch(e=>{console.error(e.message);process.exit(1)});` },
];

function runCode(answer, test) {
  const block = [...answer.matchAll(/```(?:javascript|js)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]).sort((a, b) => b.length - a.length)[0] ?? answer;
  const source = `const assert=require("node:assert");\n${block.replace(/^\s*export\s+(default\s+)?/gm, "").replace(/^\s*module\.exports.*$/gm, "")}\n;${test}`;
  const run = spawnSync(process.execPath, ["--permission", "-"], { input: source, env: {}, timeout: 8_000, encoding: "utf8" });
  return run.status === 0;
}

async function code(model, key) {
  const tasks = [];
  for (const task of TASKS) {
    const r = await chat(key, { model, messages: [{ role: "user", content: `${task.prompt}\nReply with one JavaScript code block only.` }], max_tokens: 8000 }, 180_000);
    tasks.push({ id: task.id, pass: r.ok && runCode(r.content, task.test), ...brief(r) });
  }
  const ms = tasks.map((t) => t.ms).sort((a, b) => a - b);
  return { passed: tasks.filter((t) => t.pass).length, total: tasks.length, medianMs: ms[Math.floor(ms.length / 2)], tasks };
}

// --- context window: first the server's own stated limit, then a needle at growing sizes ---
async function context(model, key) {
  const limitProbe = await chat(key, { model, messages: [{ role: "user", content: "hi" }], max_tokens: 100_000_000 }, 30_000);
  const result = { statedError: limitProbe.ok ? null : limitProbe.error?.slice(0, 400), needles: [] };
  for (const tokens of [32_000, 128_000, 200_000, 256_000, 512_000, 1_000_000]) {
    const words = "alpha bravo delta echo golf hotel india kilo lima mike ".repeat(Math.floor(tokens * 0.93 / 10));
    const half = Math.floor(words.length / 2);
    const r = await chat(key, { model, messages: [{ role: "user", content: `${words.slice(0, 200)} The vault code is Q7-PLUM-58. ${words.slice(200, half)}${words.slice(half)}\nWhat is the vault code? Reply with the code only.` }], max_tokens: 8000 }, 240_000);
    const step = { tokens, pass: r.ok && /Q7-PLUM-58/.test(r.content), promptTokens: r.usage?.prompt_tokens, ...brief(r) };
    result.needles.push(step);
    if (!step.pass) break;
  }
  return result;
}

const only = arg("--only", "");
const listing = await fetch(`${BASE}/models`, { headers: { authorization: `Bearer ${KEYS[0]}` } }).then((r) => r.json()).catch(() => ({}));
const listed = (listing.data ?? []).map((m) => m.id.replace(/^models\//, "")).sort();
const targets = only ? only.split(",") : listed.filter((id) => !NOT_CHAT.test(id));
const report = { at: new Date().toISOString(), host: BASE, listed, models: {} };
let next = 0;
await Promise.all(Array.from({ length: Math.min(KEYS.length, targets.length) }, async (_, worker) => {
  const key = KEYS[worker];
  while (next < targets.length) {
    const model = targets[next++];
    const entry = (report.models[model] = {});
    if (SUITES.includes("basic")) entry.basic = await basic(model, key);
    if (SUITES.includes("vision")) entry.vision = await vision(model, key);
    const alive = !SUITES.includes("basic") || entry.basic.text.pass || entry.basic.text.ok;
    if (alive && SUITES.includes("code")) entry.code = await code(model, key);
    if (alive && SUITES.includes("context")) entry.context = await context(model, key);
    writeFileSync(OUT, JSON.stringify(report, null, 2));
    const b = entry.basic;
    console.log(model, entry.vision ? `vision=${entry.vision.pass ? 1 : 0}(${entry.vision.status}) ${entry.vision.error ?? entry.vision.sample}` : "", b ? `text=${b.text.pass ? 1 : 0}(${b.text.status}) tools=${b.tools?.pass ? 1 : 0} schema=${b.schema?.pass ? 1 : 0} vision=${b.vision?.pass ? 1 : 0} ttft=${b.speed?.ttft} tps=${b.speed?.tps}` : "", entry.code ? `code=${entry.code.passed}/${entry.code.total}@${entry.code.medianMs}ms` : "", entry.context ? `ctx=${entry.context.needles.filter((n) => n.pass).at(-1)?.tokens ?? 0}` : "");
  }
}));
console.log("done", OUT);
