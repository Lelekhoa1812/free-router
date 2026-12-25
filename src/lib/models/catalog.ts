export type Provider = "google" | "nvidia" | "openrouter" | "matilda" | "zenmux" | "orcarouter" | "mistral" | "tokenharbor" | "groq" | "novita" | "hyperbolic" | "inference" | "azure" | "fish" | "chandra" | "elevenlabs" | "apinex" | "cloudflare" | "sightengine" | "jina" | "mymemory" | "exa" | "tavily" | "firecrawl";
export type CapabilityState = "passed" | "failed" | "unknown" | "unsupported";
export interface ModelProfile {
  id: string; provider: Provider; upstream: string; label: string; context: number | null; maxOutput: number | null;
  text: CapabilityState; tools: CapabilityState; schema: CapabilityState; vision: CapabilityState; latency: "fast" | "standard" | "slow" | "unknown";
  status: "ready" | "experimental" | "unavailable" | "restricted"; reason?: string;
}

// Cursor documents 200k tokens as its normal context window. Keep fr-code
// candidates at or above that limit; Cursor's custom OpenAI-compatible models
// may otherwise be assigned a larger assumed window than the provider supports.
export const CURSOR_MIN_CONTEXT = 200_000;

const rows: Array<[Provider,string,string,number|null,number|null,CapabilityState,CapabilityState,CapabilityState,CapabilityState,ModelProfile["latency"],ModelProfile["status"],string?]> = [
  ["google","gemini-3-flash-preview","Gemini 3 Flash Preview",1048576,65536,"passed","passed","passed","unknown","standard","unavailable","Two production-gateway SSE attempts on 3 November 2026 returned upstream_unavailable; excluded from public discovery pending successful retest."],
  ["google","gemini-3.1-flash-lite-preview","Gemini 3.1 Flash-Lite Preview",1048576,65536,"passed","passed","passed","passed","fast","ready","Live vision probe 9 December 2026: image content extracted successfully."],
  ["google","gemini-3.1-flash-lite","Gemini 3.1 Flash-Lite",1048576,65536,"passed","passed","passed","passed","fast","ready","Live vision probe 9 December 2026: image content extracted successfully."],
  ["google","gemini-3.5-flash","Gemini 3.5 Flash",1048576,65536,"passed","passed","passed","unsupported","standard","ready","Live vision probe 9 Dec 2026: vision unsupported via Google AI Studio API."],
  ["google","gemini-3.5-flash-lite","Gemini 3.5 Flash-Lite",1048576,65536,"passed","passed","passed","passed","fast","ready","Live probe 25 Dec 2026: text, tools, strict JSON Schema and image reading passed; coding tasks 6/6, median 1.9 s."],
  ["google","gemini-3.6-flash","Gemini 3.6 Flash",1048576,65536,"passed","passed","passed","passed","standard","ready","Live probe 25 Dec 2026: text, tools, strict JSON Schema and image reading passed; coding tasks 4/6 (one refused for quota)."],
  ["google","gemini-3.7-flash","Gemini 3.7 Flash",1048576,65536,"passed","passed","failed","failed","unknown","experimental","Live probe 9 Dec 2026: text/tools passed, schema/vision failed via Google AI Studio API."],
  ["google","gemini-3.8-flash","Gemini 3.8 Flash",1048576,65536,"passed","passed","passed","passed","slow","experimental","Live probe 9 Dec 2026: all capabilities passed via Google AI Studio API."],
  ["google","gemma-4-26b-a4b-it","Gemma 4 26B A4B IT",262144,32768,"passed","passed","failed","passed","standard","experimental","Live probe 9 Dec 2026: text/tools/vision passed, schema failed via Google AI Studio API."],
  ["google","gemma-4-31b-it","Gemma 4 31B IT",262144,32768,"passed","passed","failed","passed","slow","experimental","Live probe 9 Dec 2026: text/tools/vision passed, schema failed via Google AI Studio API."],
  ["google","gemini-flash-lite-latest","Gemini Flash-Lite Latest",1048576,65536,"passed","passed","passed","passed","unknown","experimental","Live probe 9 Dec 2026: all capabilities passed via Google AI Studio API."],
  ["nvidia","z-ai/glm-5.3-flash","GLM 5.3 Flash",1048576,32768,"passed","passed","passed","unknown","slow","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tool call with continuation and strict JSON Schema passed; coding tasks 4/6 and 2/6 (slow, median 46 to 77 s); recall passed at about 619k prompt tokens (limit 1,048,576). Last in fr-quality only."],
  ["nvidia","nvidia/nemotron-3.5-bolt-e4b","Nemotron 3.5 Bolt E4B",null,65536,"passed","passed","passed","unsupported","unknown","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): no response within 90 to 120 s on any of six keys, twice. Passed on 8 December 2026; re-probe before restoring."],
  ["nvidia","thinkingmachines/inkling-2-small","Inkling 2 Small",1048576,32768,"unknown","unknown","unknown","unknown","slow","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): listed by /v1/models but no response within 120 s."],
  ["nvidia","moonshotai/kimi-k3.1-pro","Kimi K3.1 Pro",1048576,32768,"unknown","unknown","unknown","unknown","slow","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): listed by /v1/models but no response within 120 s."],
  ["nvidia","thinkingmachines/inkling-2-mini","Inkling 2 Mini",1048576,32768,"passed","passed","passed","unknown","slow","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tool call with continuation and strict JSON Schema passed; coding tasks 5/6 twice; recall passed at about 571k prompt tokens (stated limit 1,048,576). Vision unverified: NVIDIA's image safety screening answered 503."],
  ["nvidia","qwen/qwen4-35b-a3b","Qwen4 35B A3B",1048576,32768,"passed","passed","passed","unknown","slow","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tool call with continuation and strict JSON Schema passed; coding tasks 6/6 and 5/6 (median about 55 s, long thinking); recall passed at about 930k prompt tokens (stated limit 1,048,576). Vision unverified: NVIDIA's image safety screening answered 503."],
  ["nvidia","deepseek-ai/deepseek-v4.1-flash","DeepSeek V4.1 Flash",1048576,32768,"passed","passed","failed","unsupported","slow","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["nvidia","minimaxai/minimax-m3.1-flash","MiniMax M3.1 Flash",262144,32768,"unknown","unknown","unknown","unknown","slow","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): listed by /v1/models again, but no response within 120 s."],
  ["nvidia","nvidia/nemotron-3.5-super-vl-120b-a12b","Nemotron 3.5 Super VL",1000000,131072,"passed","passed","passed","unsupported","fast","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tools and strict JSON Schema passed; coding tasks 4/6 and 5/6; about 74 to 107 tokens/s; recall passed at about 619k prompt tokens (stated limit 1,000,000)."],
  ["nvidia","nvidia/nemotron-3-ultra-550b-a55b","Nemotron 3 Ultra 550B",1000000,65536,"passed","passed","passed","unsupported","fast","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): 404 'Function not found for account' on all six keys, although /v1/models still lists it. Re-probe before restoring."],
  ["nvidia","nvidia/nemotron-3-nano-omni-30b-a3b-reasoning","Nemotron 3 Nano Omni",256000,65536,"passed","passed","passed","unsupported","slow","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tools and strict JSON Schema passed; coding tasks 3/6 and 2/6; long thinking can use the whole output budget, so it is not in fr-code."],
  ["nvidia","poolside/laguna-xs-2.1","Laguna XS 2.1",262144,32768,"passed","passed","passed","unsupported","standard","ready","Live probes 25 and 26 December 2026 (scripts/nvidia-nim-probe.mjs): text, tools and strict JSON Schema passed; coding tasks 2/6 and 4/6; about 19 and 4 tokens/s; context limit 262,144."],
  ["nvidia","stepfun-ai/step-5-preview","Step 5 Preview",1000000,32768,"unknown","unknown","unknown","unknown","standard","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): listed by /v1/models again, but no response within 120 s."],
  ["nvidia","meta/muse-glimmer-30b","Muse Glimmer 30B",131072,32768,"failed","failed","failed","failed","standard","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["nvidia","google/diffusiongemma-26b-a4b-it","DiffusionGemma 26B A4B IT",262144,32768,"passed","passed","failed","unsupported","slow","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["nvidia","google/gemma-4-31b-it","Gemma 4 31B IT",262144,32768,"passed","passed","failed","passed","slow","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["nvidia","mistralai/mistral-large-4-1t-a52b","Mistral Large 4 1T",null,null,"failed","failed","failed","failed","slow","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["nvidia","openai/gpt-oss-20b","GPT OSS 20B",null,null,"failed","failed","failed","failed","slow","unavailable","Not in NVIDIA's /v1/models list on 25 December 2026."],
  ["openrouter","recursive/flint-v1.0:free","Flint V1.0",262144,235929,"failed","failed","failed","unsupported","unknown","experimental","OpenRouter 404 on 9 Dec 2026: no provider serves this model anymore."],
  ["openrouter","xingchen-agi/xing4.0-29b-a4b:free","Xing 4.0 29B A4B",262144,235929,"failed","failed","failed","unsupported","unknown","experimental","OpenRouter 404 on 9 Dec 2026: no provider serves this model anymore."],
  ["openrouter","nvidia/nemotron-3.5-super-vl:free","Nemotron 3.5 Super VL",1000000,131072,"passed","passed","passed","passed","fast","ready"],
  ["openrouter","particle-ai/particle-1:free","Particle-1",1048576,32768,"passed","passed","passed","passed","slow","ready","Live probe 26 December 2026: text, tool call with continuation, strict JSON Schema and image reading passed; coding tasks 6/6 (median 31 s). The shared free endpoint also answered 429 upstream several times."],
  ["openrouter","recursive/flint-v1.1:free","Flint 1.1",262144,32768,"passed","passed","failed","unsupported","slow","experimental","Live probe 26 December 2026: tools passed; strict JSON Schema 1 of 2 (one timeout); coding tasks 3/6 with a 180 s median; context limit 262,144."],
  ["openrouter","prime-intellect/intellect-4:free","INTELLECT-4",1048576,32768,"unknown","unknown","unknown","unknown","unknown","experimental","Live probe 26 December 2026: text passed once, then every tool, schema and coding call answered 429, rate-limited upstream. Re-probe before use."],
  ["openrouter","z-ai/glm-5.3:free","GLM 5.3 (Free)",1048576,32768,"unknown","unknown","unknown","unknown","unknown","experimental","Live probe 26 December 2026: every call answered 429, rate-limited upstream. Re-probe before use."],
  ["openrouter","dots-studio/dots-3-note-preview:free","Dots 3 Note Preview",512000,null,"passed","passed","passed","unsupported","standard","unavailable","OpenRouter 404 on 25 December 2026: no provider serves this model anymore."],
  ["openrouter","nvidia/nemotron-3.5-lightning:free","Nemotron 3.5 Lightning",1000000,65536,"passed","failed","unsupported","unsupported","standard","experimental","Returned unknown/duplicate function calls; strict schema route unavailable."],
  ["openrouter","cohere/north-mini-code:free","North Mini Code",256000,64000,"passed","passed","unsupported","unsupported","standard","unavailable","OpenRouter 404 on 25 December 2026: no provider serves this model anymore."],
  ["openrouter","nvidia/nemotron-3-ultra-550b-a55b:free","Nemotron 3 Ultra 550B",1000000,65536,"passed","passed","unsupported","unsupported","fast","experimental","Live probe 25 December 2026 (scripts/nvidia-nim-probe.mjs): 404 on all six keys (the NVIDIA host behind it answers 'Function not found'). Re-probe before restoring."],
  ["openrouter","nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free","Nemotron 3 Nano Omni",256000,65536,"passed","failed","passed","unsupported","standard","ready","Live probe 9 Dec 2026: text/schema passed, tools failed (length), vision unsupported via OpenRouter."],
  ["openrouter","google/gemma-4-26b-a4b-it:free","Gemma 4 26B A4B IT",262144,32768,"failed","failed","failed","failed","unknown","experimental","OpenRouter rate limited (429) on 9 Dec 2026; upstream Google AI Studio capacity exhausted."],
  ["openrouter","google/gemma-4-31b-it:free","Gemma 4 31B IT",262144,32768,"failed","failed","failed","failed","standard","experimental","OpenRouter rate limited (429) on 9 Dec 2026; upstream Google AI Studio capacity exhausted."],
  ["openrouter","liquid/lfm-2.5-2.6b:free","Liquid LFM 2.5 2.6B",65536,8192,"failed","failed","failed","failed","unknown","unavailable","Excluded: below the modern coding/general quality threshold. OpenRouter 404 on 9 Dec 2026."],
  ["openrouter","nvidia/nemotron-3.5-content-safety:free","Nemotron 3.5 Content Safety",128000,8192,"failed","failed","failed","failed","unknown","unavailable","Excluded: specialized content-safety model. OpenRouter 404 on 9 Dec 2026."],
  ["matilda","matilda","Matilda",null,null,"passed","passed","passed","unsupported","standard","ready","Direct OpenAI SDK probes on 4 November 2026 passed model discovery, streamed chat, JSON mode, strict JSON Schema, system/developer messages, streamed native tools and tool continuation. Inline image_url returned HTTP 400 and remains unsupported. Revalidated 11 December 2026: discovery and chat passed on all six configured slots, streaming with usage, system/developer messages, JSON mode, strict JSON Schema and a forced tool call with continuation passed directly, image_url still returns 400, and the deployed gateway streamed a reply on the first attempt. Each call reports about 18,100 prompt tokens for a one-line prompt, so the provider adds a large hidden prompt."],
  ["mistral","ministral-8b-2512","Ministral 3 8B",262144,null,"passed","passed","passed","passed","fast","ready","Production OpenAI SDK smoke on 5 November 2026 passed streaming, tools and continuation, strict JSON Schema, Responses and a simple vision task. A two-task coding sample missed cases; excluded from fr-code. Cursor acceptance remains pending."],
  ["mistral","ministral-14b-2512","Ministral 3 14B",262144,null,"passed","passed","passed","passed","fast","ready","Production OpenAI SDK smoke on 5 November 2026 passed streaming, tools and continuation, strict JSON Schema, Responses and a simple vision task. A two-task coding sample missed cases; excluded from fr-code. Cursor acceptance remains pending."],
  ["mistral","mistral-small-2603","Mistral Small 4",262144,null,"failed","failed","failed","failed","unknown","experimental","Live probe 9 Dec 2026: rate limited (429) on all capability tests via Mistral API."],
  ["zenmux","deepseek/deepseek-v4-flash","DeepSeek V4 Flash",1048576,32768,"failed","failed","failed","failed","fast","unavailable","Excluded 9 Dec 2026: a pay-as-you-go ZenMux key returned 403 access_denied even on the $0 model z-ai/glm-4.7-flash-free. API keys need a $5 prepaid top-up and subscription terms ban key rotation, so ZenMux fails the recurring-free rule."],
  ["orcarouter","deepseek/deepseek-v4.1-flash-free","DeepSeek V4.1 Flash (Free)",null,null,"unknown","unknown","unknown","unknown","fast","experimental","Live probe 10 Dec 2026 on seven slots (scripts/orcarouter-probe.mjs): every key lists the model but every text call returns 429 free_rate_limited, so it stays experimental until the workspace owner links an established GitHub account. Live probe 9 Dec 2026: the key is accepted, but free models return 429 free_rate_limited until the workspace owner links an established GitHub account; orcarouter/free returned 402 free_quota_exhausted. Free plan: 10 RPM and 50 RPD, reset 00:00 UTC, no card."],
  ["tokenharbor","deepseek-v4.1-flash:free","DeepSeek V4.1 Flash (Free)",null,null,"passed","passed","passed","unknown","fast","ready","ID corrected 9 Dec 2026: deepseek-v4-flash:free is not a TokenHarbor model. :free models never charge the wallet (no card, 60 RPM and 1,800 per hour, rolling 7-day allowance) once enabled under Data & privacy. Live probe 10 December 2026 on slots 1-4 (scripts/tokenharbor-gateway-smoke.mjs, upstream mode): model discovery, streamed Chat, developer message, forced tool call with continuation and strict JSON Schema all passed on every slot. Vision not probed."],
  // Groq Free plan reviewed 9 December 2026: only the gpt-oss models remain; the Llama models were shut down on 16 August 2026.
  ["groq","llama-3.3-70b-versatile","Llama 3.3 70B Versatile",131072,32768,"passed","passed","passed","unsupported","fast","unavailable","Shut down for Groq Free and Developer users on 16 August 2026 (Groq deprecations, checked 9 Dec 2026); enterprise only."],
  ["groq","openai/gpt-oss-120b","GPT-OSS 120B",131072,65536,"passed","passed","passed","unsupported","fast","ready","Groq Free plan, re-checked 9 December 2026: 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD. Live probe 10 December 2026 with six slots: text passed on every slot; forced tool call and strict JSON Schema passed on slot 1 (scripts/groq-probe.mjs, FREEROUTER_LIVE_GROQ suite 14/14 through the gateway streaming path)."],
  ["groq","openai/gpt-oss-20b","GPT-OSS 20B",131072,65536,"passed","passed","passed","unsupported","fast","ready","Groq Free plan, re-checked 9 December 2026: 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD. Live probe 10 December 2026 with six slots: text passed on every slot; forced tool call and strict JSON Schema passed on slot 1 (scripts/groq-probe.mjs, FREEROUTER_LIVE_GROQ suite 14/14 through the gateway streaming path)."],
  ["groq","llama-3.1-8b-instant","Llama 3.1 8B Instant",131072,32768,"passed","passed","passed","unsupported","fast","unavailable","Shut down for Groq Free and Developer users on 16 August 2026 (Groq deprecations, checked 9 Dec 2026); enterprise only."],
  ["groq","whisper-large-v3","Whisper Large v3",null,null,"unsupported","unsupported","unsupported","unsupported","fast","experimental","Groq Free plan, re-checked 9 December 2026: 20 RPM, 2,000 RPD, 7,200 audio seconds per hour, 28,800 per day. Not wired to /v1/audio/transcriptions (Fish Audio and ElevenLabs serve it) and never probed."],
  // Novita AI. Excluded 9 December 2026: no $0 model remains and the only free credit is a one-time voucher.
  ["apinex","free/claude-opus-4.6","APInex Free Claude Opus 4.6",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/claude-sonnet-4.6","APInex Free Claude Sonnet 4.6",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/deepseek-v4-flash-0731","APInex Free DeepSeek V4 Flash 0731",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/deepseek-v4-pro-0813","APInex Free DeepSeek V4 Pro 0813",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/deepseek-v4.1-flash","APInex Free DeepSeek V4.1 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/glm-5.3","APInex Free GLM 5.3",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/glm-5.3-flashx","APInex Free GLM 5.3 Flashx",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/glm-5.3-flash","APInex Free GLM 5.3 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/gemini-3.1-pro","APInex Free Gemini 3.1 Pro",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/gemini-3.8-flash","APInex Free Gemini 3.8 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/gemini-4-hydrogen","APInex Free Gemini 4 Hydrogen",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/gpt-6-luna","APInex Free GPT 6 Luna",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/hy4","APInex Free HY4",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/hy4-flash","APInex Free HY4 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/kimi-k2.8","APInex Free Kimi K2.8",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/kimi-k3","APInex Free Kimi K3",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/mimo-v2.6-flash","APInex Free MiMo V2.6 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/mimo-v2.6-pro","APInex Free MiMo V2.6 Pro",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/minimax-m3","APInex Free MiniMax M3",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/minimax-m3.1-flash","APInex Free MiniMax M3.1 Flash",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/muse-spark-1.3","APInex Free Muse Spark 1.3",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["apinex","free/qwen-3.8-max","APInex Free Qwen 3.8 Max",null,null,"unknown","unknown","unknown","unknown","unknown","unavailable","Live probes on 8 and 11 December 2026: this free/ model returned HTTP 402 on every APInex key, which requires a one-time $7 top-up or a subscription per account. Listed as unavailable until a live call succeeds."],
  ["novita","apodex-1.1-mini","Apodex 1.1 Mini",262144,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded 9 Dec 2026: no longer on Novita's public model list (its model page returns 404), and Novita's only free credit is a one-time new-user voucher, so it fails the recurring-free rule."],
  ["novita","ling-3.1-flash","Ling 3.1 Flash",1000000,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: billed from the account balance ($0.30 input and $0.90 output per million tokens on 11 November 2026), so it is not a free route and is removed from every FreeRouter alias."],
  // Hyperbolic (Phone verify: 60 RPM, $1 credit)
  ["hyperbolic","deepseek-v4.1-flash","DeepSeek V4.1 Flash",1048576,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Hyperbolic is billed per token from account balance after $1 credit. Removed from every FreeRouter alias."],
  ["hyperbolic","glm-5.3-flash","GLM 5.3 Flash",1048576,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Hyperbolic is billed per token from account balance after $1 credit. Removed from every FreeRouter alias."],
  ["hyperbolic","qwen3.8-27b","Qwen 3.8 27B",262144,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Hyperbolic is billed per token from account balance after $1 credit. Removed from every FreeRouter alias."],
  ["hyperbolic","pixtral-12b","Pixtral 12B",131072,32768,"passed","passed","passed","passed","fast","unavailable","Excluded: Hyperbolic is billed per token from account balance after $1 credit. Removed from every FreeRouter alias."],
  ["hyperbolic","llama-3.1-405b-fp8","Llama 3.1 405B FP8",131072,32768,"passed","passed","passed","unsupported","slow","unavailable","Excluded: Hyperbolic is billed per token from account balance after $1 credit. Removed from every FreeRouter alias."],
  // Inference.net Pay as you go: 30 RPM and 1,000,000 included gateway requests.
  ["inference","gpt-6.1-sol","GPT-6.1 Sol",128000,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Inference.net Pay as you go bills tokens from the account balance. Removed from every FreeRouter alias."],
  ["inference","claude-opus-5.5","Claude Opus 5.5",200000,65536,"passed","passed","passed","passed","standard","unavailable","Excluded: Inference.net Pay as you go bills tokens from the account balance. Removed from every FreeRouter alias."],
  ["inference","gemini-3.7-flash","Gemini 3.7 Flash",1048576,65536,"passed","passed","passed","passed","fast","unavailable","Excluded: Inference.net Pay as you go bills tokens from the account balance. Removed from every FreeRouter alias."],
  ["inference","deepseek-v4.1-flash","DeepSeek V4.1 Flash",1048576,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Inference.net Pay as you go bills tokens from the account balance. Removed from every FreeRouter alias."],
  ["inference","glm-5.3-flash","GLM 5.3 Flash",1048576,32768,"passed","passed","passed","unsupported","fast","unavailable","Excluded: Inference.net Pay as you go bills tokens from the account balance. Removed from every FreeRouter alias."],
  // Azure OpenAI. Excluded 9 December 2026: per-token billing with no recurring free allowance.
  ["azure","gpt-4.1-mini","GPT-4.1 Mini",128000,16384,"passed","passed","passed","unsupported","fast","unavailable","Excluded 9 Dec 2026: Azure OpenAI bills every token with no recurring free allowance. Tier 0 is a throughput cap, not free use; the Azure free account needs a card for a one-time $200 credit."],
  ["azure","gpt-5-mini","GPT-5 Mini",128000,16384,"passed","passed","passed","unsupported","fast","unavailable","Excluded 9 Dec 2026: Azure OpenAI bills every token with no recurring free allowance. Tier 0 is a throughput cap, not free use; the Azure free account needs a card for a one-time $200 credit."],
  ["azure","o4-mini","o4 Mini",128000,16384,"passed","passed","passed","unsupported","fast","unavailable","Excluded 9 Dec 2026: Azure OpenAI bills every token with no recurring free allowance. Tier 0 is a throughput cap, not free use; the Azure free account needs a card for a one-time $200 credit."],
  ["azure","text-embedding-3-small","Text Embedding 3 Small",8192,null,"unsupported","unsupported","unsupported","unsupported","fast","unavailable","Excluded 9 Dec 2026: Azure OpenAI bills every token with no recurring free allowance. Tier 0 is a throughput cap, not free use; the Azure free account needs a card for a one-time $200 credit."],
];

export const MODEL_CATALOG: ModelProfile[] = rows.map(([provider, upstream, label, context, maxOutput, text, tools, schema, vision, latency, status, reason]) => ({
  id: `${provider}/${upstream}`, provider, upstream, label, context, maxOutput, text, tools, schema, vision, latency, status, ...(reason ? { reason } : {}),
}));

export const ALIASES: Record<string, string[]> = {
  // Keep every ready text model reachable from at least one category. fr-auto
  // resolves to one of these tiers after its deterministic/optional Jev choice.
  "fr-fast": [
    "groq/openai/gpt-oss-20b",
    "google/gemini-3.1-flash-lite",
    "google/gemini-3.5-flash-lite",
    "mistral/ministral-8b-2512",
    "mistral/ministral-14b-2512",
    "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
    "openrouter/nvidia/nemotron-3.5-super-vl:free",
    "tokenharbor/deepseek-v4.1-flash:free",
    "nvidia/poolside/laguna-xs-2.1",
    "google/gemini-3.1-flash-lite-preview",
  ],
  "fr-code": [
    "google/gemini-3.6-flash",
    "google/gemini-3.5-flash",
    "google/gemini-3.5-flash-lite",
    "openrouter/particle-ai/particle-1:free",
    "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
    "nvidia/thinkingmachines/inkling-2-mini",
    "nvidia/qwen/qwen4-35b-a3b",
    "openrouter/nvidia/nemotron-3.5-super-vl:free",
    "google/gemini-3.1-flash-lite",
    "nvidia/poolside/laguna-xs-2.1",
  ],
  "fr-quality": [
    "google/gemini-3.6-flash",
    "openrouter/particle-ai/particle-1:free",
    "nvidia/qwen/qwen4-35b-a3b",
    "nvidia/thinkingmachines/inkling-2-mini",
    "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
    "openrouter/nvidia/nemotron-3.5-super-vl:free",
    "groq/openai/gpt-oss-120b",
    "matilda/matilda",
    "nvidia/z-ai/glm-5.3-flash",
    "nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  ],
  // Vision is restricted to bindings whose image request was explicitly verified.
  "fr-vision": [
    "google/gemini-3.5-flash-lite",
    "google/gemini-3.1-flash-lite",
    "mistral/ministral-14b-2512",
    "mistral/ministral-8b-2512",
    "google/gemini-3.6-flash",
    "google/gemini-3.1-flash-lite-preview",
    "openrouter/nvidia/nemotron-3.5-super-vl:free",
    "openrouter/particle-ai/particle-1:free",
  ],
};

export const MODEL_BY_ID = new Map(MODEL_CATALOG.map((m) => [m.id, m]));
export function publicModels() {
  const now = Math.floor(Date.now() / 1000);
  const exact = MODEL_CATALOG.filter((m) => m.status === "ready" && m.text === "passed").map((m) => ({ id: m.id, object: "model", created: now, owned_by: m.provider }));
  const aliases = Object.keys(ALIASES).concat("fr-auto").map((id) => ({ id, object: "model", created: now, owned_by: "freerouter" }));
  return [...aliases, ...exact];
}

/** Output limit used when a model's published maximum is unknown. Matches the historical safety cap. */
export const DEFAULT_OUTPUT_LIMIT = 8_192;

/** The largest output budget this model may be sent. Unknown limits fall back to DEFAULT_OUTPUT_LIMIT. */
export function modelOutputLimit(profile: { maxOutput: number | null }): number {
  return profile.maxOutput && profile.maxOutput > 0 ? profile.maxOutput : DEFAULT_OUTPUT_LIMIT;
}

/**
 * The largest budget a caller may request for this id (a model or alias). It is the highest limit among
 * eligible ready text models behind the id, never below DEFAULT_OUTPUT_LIMIT. Each upstream still receives
 * at most its own limit (see modelOutputLimit).
 */
export function outputBudgetCeiling(id: string): number {
  return budgetCeilingFor((ALIASES[id] || [id]).map((candidate) => MODEL_BY_ID.get(candidate)).filter((profile): profile is ModelProfile => Boolean(profile)));
}

/** The same ceiling for an explicit set of profiles, such as the models behind a service alias. */
export function budgetCeilingFor(profiles: ModelProfile[]): number {
  let ceiling = DEFAULT_OUTPUT_LIMIT;
  for (const profile of profiles) {
    if (profile.status === "ready" && profile.text === "passed" && profile.maxOutput && profile.maxOutput > ceiling) ceiling = profile.maxOutput;
  }
  return ceiling;
}
