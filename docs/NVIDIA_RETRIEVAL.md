# NVIDIA retrieval and Bolt evidence

This records the dated live probes behind FreeRouter's rerank, document parsing and Bolt E4B routes. Probes ran on **8 December 2026** with NVIDIA keys held in the local environment (no key values, prompts or response bodies are recorded here). Availability, entitlement and limits may change; the dashboard's per-binding health is the operational signal.

## Enabled routes

| FreeRouter route | Model ID | Upstream | Evidence |
|---|---|---|---|
| `POST /v1/rerank` | `nvidia/nvidia/nemotron-3.5-rerank-8b` | `ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking` | Direct and route-level live calls ranked the Paris passage first and the banana passage last; `top_n`, `return_documents` and END trimming verified |
| `POST /v1/rerank` | `nvidia/nvidia/nemotron-3.5-rerank-1b` | `ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-1b/reranking` | Same ordering check passed |
| `POST /v1/documents/parse` | `nvidia/nvidia/nemotron-3.5-parse` | `ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-parse/parse` | Sample JPEG returned 3,258 characters including the CUDA heading and Compute Capability section, `finish_reason: stop`, 677 output tokens. A blank PNG returned 200 |
| Chat (`fr-fast` candidate) | `nvidia/nvidia/nemotron-3.5-bolt-e4b` | `integrate.api.nvidia.com/v1/chat/completions` | Non-streaming and streaming direct calls returned `ready`. Default thinking answered "9.8 is larger than 9.11" with zero reasoning tokens billed |

## Probe results

| Probe | Result |
|---|---|
| Rerank 8B, four passages | HTTP 200; ranking order 1>2>3>0; logits returned per passage with usage |
| Rerank 1B, same passages | HTTP 200; order 1>2>3>0 |
| Rerank 8B, pair of 21,013 prompt tokens, `truncate=NONE` | HTTP 200 (NVIDIA did not enforce its documented 10,240-token window) |
| Rerank 8B, same pair, `truncate=END` | HTTP 200 |
| Rerank 8B, short sequences of 1,613 / 6,413 / 16,013 / 32,013 prompt tokens, `truncate=NONE` | HTTP 200 each |
| Parse, sample JPEG (274 KB) | HTTP 200, 3.1 s, Markdown with layout tokens |
| Parse, 64×64 blank PNG | HTTP 200 |
| Bolt chat, non-streaming and streaming | HTTP 200, `finish_reason: stop`, visible content |
| Bolt chat, default settings | HTTP 200 with a correct answer and zero reasoning tokens billed |
| Invalid NVIDIA key on the retrieval host | HTTP 403 (not 401) |
| `GET integrate.api.nvidia.com/v1/models` | Listed `nvidia/nemotron-3.5-content-safety` and `fastino/gliner2-pii` among others |
| Content-safety chat call | HTTP 404 `Function ... Not found for account`: listing is not proof of entitlement |
| FLUX.3 Image Klein at `ai.api.nvidia.com/v1/genai/black-forest-labs/flux.3-image-klein` | HTTP 404 on the documented path; not enabled |

## Decisions these results drove

- **Pair window is enforced by FreeRouter.** NVIDIA accepted pairs far above the documented 10,240 tokens, so `truncate=NONE` would not protect callers. FreeRouter rejects non-fitting passages with HTTP 400 and trims them only for `truncate=END`. The estimate uses 3.2 characters per token, which overestimates tokens for ordinary English text.
- **Relevance is the sigmoid of NVIDIA's logit.** It preserves order, and every observed logit maps into (0, 1).
- **Invalid keys and unentitled models both return 403 on NVIDIA.** The routing layer treats 401, 402, 403, 404 and 410 as binding-level unavailability for that model, and marks the credential invalid only on 401.
- **The parse upload limit is 4 MiB.** Vercel caps function request bodies near 4.5 MB, below NVIDIA's 100 MiB multipart limit.
- **Update 25 December 2026:** Bolt stopped answering on all six keys and is now `experimental`, out of `fr-fast`. The next point records the 8 December decision.
- **Bolt is ready in `fr-fast`.** Every ready text model must belong to an auto-routing alias, and the operator chose `fr-fast`. It is the last candidate so existing candidates are preferred. The production gateway checks for this model are in the run recorded below.

## Not enabled in this release

Image generation (FLUX.3 returned 404 on its documented path), speech recognition and synthesis (Parakeet, Nemotron Transcribe, Chatterbox TTS; hosted paths not yet confirmed), content safety (not entitled on this account), GLiNER PII and NV-CLIP.

## Reproducing the checks

`node scripts/nvidia-retrieval-smoke.mjs` runs direct NVIDIA checks with the `NVIDIA_NIM_API_KEY_*` values in `.env`. Set `FREEROUTER_BASE_URL` and `FREEROUTER_API_KEY` to run the same checks through a deployed gateway; that mode also covers `/v1/models` discovery, `top_n`, rejection of oversized and non-image uploads, aliases, and the Bolt stream. Route-level live tests run with `FREEROUTER_LIVE_NVIDIA_KEY=<key> pnpm vitest run src/app/v1/rerank src/app/v1/documents`.

## Six-key direct run (8 December 2026)

`NVIDIA_SMOKE_SLOT=1` through `6` ran `scripts/nvidia-retrieval-smoke.mjs` in direct mode against each `.env` key. Every slot passed 13 of 13: both rerank models ranked Paris first and bananas last, parse returned the CUDA and Compute Capability text, and Bolt returned visible content in stream and non-stream modes.

## Production gateway run (8 December 2026)

`FREEROUTER_BASE_URL=https://free-router-mauve.vercel.app node scripts/nvidia-retrieval-smoke.mjs` with a client key that holds the `chat`, `rerank` and `documents` scopes returned **17 of 17**. It covered `/v1/models?type=rerank` and `?type=document`, rerank for both models with the order 1>2>3>0 and returned document text, `top_n=2`, the default 400 `input_too_large` for an overlong passage, `truncate=END` trimming, a 404 for an alias, a sample-page parse with CUDA and Compute Capability text, the 413 oversize and 415 non-image rejections, and Bolt in stream and JSON modes.
