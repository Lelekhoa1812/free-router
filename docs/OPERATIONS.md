# FreeRouter operations guide

Last reviewed: 28 December 2026. Provider catalogs, access, free quotas, and deployed behavior change. Re-run the documented checks before enabling a model or claiming compatibility.

## Service layout

FreeRouter is a Node.js 24 Next.js 16 application deployed to Vercel with Fluid Compute. `/v1` routes authenticate generated `sk-fr-` client keys and implement OpenAI-shaped model, Chat Completions, Responses, Embeddings, and Decisions contracts. LLM calls use Google AI Studio, NVIDIA NIM, OpenRouter, Mistral AI, Matilda (Maincode), Groq, OrcaRouter and TokenHarbor credentials encrypted at rest in the MongoDB `provider_credentials` collection. The dashboard manages slots, probes credentials before saving, and reads the current secret from MongoDB for each new request; provider secrets are decrypted on the server for routing and are returned to a signed-in dashboard only when an administrator explicitly reveals a slot. TypeSafe Jev is available separately through its native System One endpoint and an OpenAI Decisions adapter. The optional Jev classifier runs only for `fr-auto` after an administrator enables it and acknowledges that a bounded request excerpt is sent to TypeSafe and uses existing account credits.

MongoDB is the only durable database. It stores client-key hashes, provider health and binding observations, request metadata, configuration, and encrypted Responses state. Its `coordination` collection (every document expires through a TTL index) holds request admission, in-flight leases, login throttling, daily Jev request budgets, short-lived classifier affinity, and the local quota ledger. Upstash Redis was used for this until 12 December 2026, when its free plan (500,000 commands a month) ran out in under a day. MongoDB failure should be treated as an operational outage, not as a reason to skip authentication or quota checks.

## Environment setup

Use `.env.example` as the variable-name reference. Keep `.env` out of Git and configure only infrastructure and Jev secrets in server-only Vercel variables. Provider keys are added, replaced, paused, retested, and removed on the Providers page; each provider has nine numbered MongoDB slots. All slots share the provider's `default` quota group unless `QUOTA_CONFIG_JSON` assigns them to separate groups, which it should when each slot is a separate account (see [model-key.md](../model-key.md)). The API tests each submitted key and stores it with AES-256-GCM encryption using `STATE_ENCRYPTION_KEY`. Missing slots are skipped. A stored provider key is returned to the dashboard only on an explicit Reveal request, and each reveal is recorded in `audit_events` (action `provider_credential_revealed`). Key values are never written to operational logs and no admin request re-authenticates before a reveal, so any active dashboard session can reveal a stored key.

Required server settings are `MONGO_DB_CONNECTION_STRING`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `ADMIN_SESSION_SECRET`, `STATE_ENCRYPTION_KEY`, `PREVIOUS_STATE_ENCRYPTION_KEY`, `CLIENT_KEY_HASH_SECRET`, and `CRON_SECRET`. `IMAP_HOST` and `IMAP_PORT` are optional and currently unused because FreeRouter sends mail but does not read the mailbox. `JEV_TYPESAFE_API_KEY` is needed for Jev endpoints and optional classification. `QUOTA_MODE` is optional and defaults to `observe`; `QUOTA_CONFIG_JSON` is optional and uses safe defaults when empty. Set `MONGODB_DB=freerouter` unless a different database name is intended. See [quota routing](QUOTA_ROUTING.md) before enabling enforcement. Use independent random values for the session, encryption, client-key hash, and cron secrets. During encryption-key rotation, configure the previous state key until records encrypted by it expire. Remove the obsolete `ADMIN_PASSWORD` Vercel variable after migrating to email-code access.

The dashboard login uses a shared random six-digit password and a signed 30-day cookie (`SameSite=Lax`, refreshed daily while active) bound to the current authentication epoch. While fewer than two recipient emails are registered, the login additionally requires a matching email; from two recipients onward, the login UI hides the email field and the password alone authenticates. In password-only mode, session identity is recorded as the shared operator rather than an email, so removing a recipient stops notifications but does not revoke that person's access to the shared password. Rotating the password invalidates all prior sessions. This is deliberately shared access: anyone who knows the code can manage recipients and all dashboard controls. Passwords are AES-GCM encrypted in MongoDB and remain valid until rotated. If no access users exist, only a request from `SMTP_USER` can seed the first address; the app creates a code and emails it to that sender mailbox. The **Users** page adds/removes notification recipients and rotates the code. Adding an address sends it the current code. A rotation invalidates all active sessions, refreshes the initiating administrator's session, and emails the new code to all recipients. Keep the code within the trusted group: it is shared, displayed in the Users dashboard, and has only one million possible values. Each sign-in atomically claims an attempt against both a per-IP window and a shared deployment-wide ceiling (five per IP and fifty total per fifteen minutes); email-plus-password mode also keeps a per-recipient limit. Email requests are throttled by IP and recipient. The request-code endpoint returns the same response for listed and unknown addresses. `SMTP_PASSWORD` should be a Gmail app password (spaces are stripped by the SMTP transport); never expose it in UI, logs, Git, or screenshots. Generated client keys are shown once; the database stores an HMAC hash and a display prefix. Revoke a key before deleting it. Provider API secrets are encrypted in MongoDB and are managed on the Providers page; environment variables are not used as a runtime fallback.

## Local development and checks

Use Node.js 24.x and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck
pnpm test
pnpm build
```

The `.nvmrc` and GitHub Actions workflow pin CI to Node 24. The local workspace used Node 26 during the initial implementation, which prints an engine warning; production and CI should use Node 24.

The UI is available at `http://localhost:3000`. Sign in, confirm MongoDB connectivity under Setup, inspect configured provider slots, then create a client API key. Provider-key retests check authentication/catalog access; they do not certify every model capability.

## Live model streaming smoke test

`pnpm smoke:models` makes one bounded streamed generation request for each model currently designated ready in `scripts/live-model-smoke.mjs`. It loads local `.env`, skips providers with no configured key, chooses the first configured key per provider, sends a tiny prompt with a 128-token ceiling, and checks for visible answer text plus a finish marker. It prints model IDs, credential slot numbers, status, latency, byte counts, and event field names; it never prints credentials or generated answer text. Set `SMOKE_MODEL_TIMEOUT_MS` to change the 120-second per-model deadline, or `SMOKE_MODEL_FILTER` to run a subset by model ID.

`pnpm smoke:matilda` checks the Matilda credential in encrypted MongoDB storage using the official OpenAI TypeScript SDK. It tests model discovery, Chat streaming, JSON mode, strict `json_schema`, native streamed function calling, and a complete tool continuation; it prints only pass/fail and response-shape metadata. The script never reads provider keys from `.env` or prints credentials/generated text. Vision is intentionally excluded because direct `image_url` requests returned HTTP 400; native Matilda file uploads use a different API contract and are not bridged.

`pnpm smoke:mistral` checks Mistral credentials with the OpenAI SDK against the gateway. Set `MISTRAL_SMOKE_MODEL=mistral/ministral-8b-2512` (or `ministral-14b-2512`) and optionally `MISTRAL_SMOKE_IMAGE` to a PNG path for the vision check. It tests discovery, streaming, streamed tools and continuation, strict schema, developer-only instructions, Responses streaming and stored retrieval/deletion, then revokes and deletes the temporary key.

`pnpm smoke:tokenharbor` probes TokenHarbor upstream directly (discovery, streamed Chat, developer role, tool continuation, strict JSON Schema). The seed model is experimental; promote only after this passes, then run against the gateway with `--gateway` flag.

After building a preview deployment, run `FREEROUTER_BASE_URL=https://<preview-host> SMOKE_MATILDA=true SMOKE_JEV=false pnpm smoke:deployment` to verify Matilda through FreeRouter with the OpenAI SDK. This covers discovery, streamed and non-streamed Chat, native tools and continuation, strict schema, JSON mode, the expected vision rejection, and Responses streaming plus stored-state retrieval/deletion.

Matilda was called directly and through the local gateway on 4 November 2026. The direct provider calls confirmed native OpenAI SDK compatibility for Chat, tools and structured output. The local gateway smoke passed all supported paths above. Deployed Matilda certification and Cursor testing remain pending.

On 2 November 2026, an initial streaming check covered a subset of catalog-ready bindings. Six Google models passed, five of six tested NVIDIA models passed, and all five tested OpenRouter models passed. NVIDIA `nvidia/nemotron-3.5-lightning-30b-a3b` returned reasoning-only output without visible assistant content and was removed from the ready/public list. The tested alias order now skips it and continues to Laguna XS. This is a point-in-time check using the first configured credential for each provider; it is not a quota or all-credential certification.

The current catalog-ready concrete-model seed set is below. This inventory reflects catalog admission state and does not establish a fresh live streaming check for later additions. See [implementation status](IMPLEMENTATION_STATUS.md) for dated probe evidence and remaining verification gates.

| Provider | Catalog-ready concrete models |
|---|---|
| Google AI Studio | `gemini-3.1-flash-lite-preview`, `gemini-3.1-flash-lite`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.6-flash` |
| NVIDIA NIM | `nvidia/nemotron-3.5-super-vl-120b-a12b`, `qwen/qwen4-35b-a3b`, `thinkingmachines/inkling-2-mini`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, `poolside/laguna-xs-2.1` |
| OpenRouter | `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` |
| Mistral AI | `mistral/ministral-8b-2512`, `mistral/ministral-14b-2512` |
| Matilda (Maincode) | `matilda/matilda` |
| Groq | `groq/openai/gpt-oss-120b`, `groq/openai/gpt-oss-20b` |

Models billed from a prepaid account balance or a one-time credit (Inference.net, Hyperbolic, Novita AI, Azure OpenAI and ZenMux) are catalogued as `unavailable` and are excluded from every alias and from public discovery. Groq's Llama 3.3 70B and Llama 3.1 8B were shut down for free users on 16 August 2026 and are `unavailable` too. Groq's gpt-oss models are `ready` after live probes with six keys on 10 December 2026.

On 3 November 2026, the obsolete/unavailable entries `google/gemini-2.5-flash`, `google/gemini-2.5-flash-lite`, `google/gemini-2.5-pro`, `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b`, `nvidia/moonshotai/kimi-k2.6`, `nvidia/nvidia/nemotron-nano-3-30b-a3b`, `nvidia/nvidia/nemotron-3-super-120b-a12b`, and both `openrouter/thinkingmachines/inkling*:free` variants were removed from the registry; the NIM Lightning entry was also removed from `fr-fast`. A regression test ensures none return to the registry or aliases accidentally.

The authenticated Google AI Studio `GET /v1beta/models?pageSize=1000` catalog returned both `gemini-flash-latest` and `gemini-flash-lite-latest`, with `generateContent` support. A complete OpenAI-compatible SSE generation probe for `gemini-flash-lite-latest` returned HTTP 200, five visible text characters, and a finish marker in 5.3 seconds; it remains experimental pending full capability certification. `gemini-flash-latest` returned HTTP 503 on its first generation probe and timed out before response headers on a second bounded attempt. Despite catalog discovery, generation was not accessible in these probes, so it was removed from the model registry. The checks used configured credentials without logging them.

On 3 November 2026, production commit `12ed896` passed the SMTP-backed sign-in flow, password-only login with two registered recipients, Users API access, dependency readiness, and model-list checks. Its initial alias probe did not receive NIM GLM-5.3-Flash response headers within 60–90 seconds, although the same model streamed successfully in a direct provider probe. Commit `22421f9` therefore keeps GLM-5.3-Flash in the administrative inventory as experimental and removes it from public discovery and automatic aliases until a production-gateway stream succeeds. This is a gateway-path certification failure, not evidence that the provider model itself is unavailable.

The final targeted smoke against production commit `22421f9` passed password-only login with no email, authenticated Users data, readiness, and public model discovery. Twenty chat models were listed; every explicitly removed ID and GLM-5.3-Flash were absent. Chat Completions and Responses both streamed visible text and terminal events through `fr-auto` in 9.8 and 4.5 seconds, respectively. The earlier SMTP delivery smoke recorded a successful production email delivery. Full Cursor acceptance remains open.

The production smoke for commit `4b2977f` completed on 3 November 2026: health/readiness/provider checks, 20-model discovery, both aliases, 19/20 concrete Chat SSE routes, nonstreaming Chat, required function call and continuation, vision, strict JSON Schema, Responses `store:false`, stored Responses retrieval/deletion, Jev model discovery, Decisions, and native System One passed. `google/gemini-3-flash-preview` returned `upstream_unavailable` on the full run and a separate targeted streamed retest. It is therefore marked unavailable in the registry and removed from `/v1/models`; it can return only after a successful gateway retest. The other 19 concrete streams passed. The temporary client key created for this smoke was revoked and deleted by the runner. This suite used a real provider quota and existing Jev credits.

After that exclusion, production commit `1324cb8` passed the complete 30-check deployed suite on 3 November 2026. The API listed 19 models (five aliases and 14 concrete bindings); every listed concrete route streamed text and a terminal finish marker. Health/readiness, provider status, both aliases, Chat nonstreaming, a required function call plus continuation, vision, strict JSON Schema, Responses streaming with `store:false`, stored Responses retrieval/deletion, Jev model discovery, OpenAI Decisions, and native System One all passed. A separate auth check confirmed `emailRequired:false`, password-only login returned HTTP 200, and the public email-code endpoint returned HTTP 410 with `email_password_delivery_disabled`. This final suite created and then revoked/deleted its temporary client key. The tested Gemini Preview route remains in the administrative inventory as unavailable with its failure evidence, but is absent from public model discovery.

The full discovered inventory, including experimental, restricted, and failed entries with per-capability observations, is maintained in [`src/lib/models/catalog.ts`](../src/lib/models/catalog.ts). Only `ready` entries with passed text status are candidates for publication, and live credential/model health can remove a candidate from `/v1/models` until it recovers or is retested.

## Provider credential migration and management

Provider API keys are runtime data in MongoDB, not Vercel environment variables. The `provider_credentials` collection has one unique record per provider and slot. Each record contains a SHA-256 fingerprint for health joins, a nonsecret label, and an AES-256-GCM encrypted secret bound to its provider and slot with authenticated associated data. The app decrypts on the server when routing a request and when an administrator reveals a slot. `STATE_ENCRYPTION_KEY` must remain available and must be backed up securely; preserve the current key as `PREVIOUS_STATE_ENCRYPTION_KEY` during a planned rotation until all records have been re-encrypted.

The one-time migration utility `scripts/migrate-provider-keys.mjs` reads numbered variables from local `.env` for OpenRouter, Google, NVIDIA, Matilda, and Mistral, makes an authenticated catalog/key probe, and writes only HTTP 2xx credentials. Set `MIGRATE_PROVIDER=mistral` to process only `MISTRAL_API_KEY_1..9`. Occupied slots containing a different fingerprint are skipped, including when a slot changes during migration. For Mistral, a 401 is counted but never deletes an existing credential. For the other providers, a 401 credential is removed only if the slot still contains that same fingerprint. Missing slots and inconclusive provider results are skipped. It prints only aggregate counts. Provider API variables are not used as a runtime fallback; remove them from Vercel environments after migration. Do not remove the encryption key.

On the Providers page, an administrator may add a key to an empty slot, replace an occupied slot, pause/resume it, retest authentication, or remove it. Saving checks the provider API before encryption and returns only health and HTTP status. Replacing a different key clears health and model-binding evidence associated with the old fingerprint. Removal deletes the encrypted record and related health/binding records immediately, so requests beginning after removal cannot select it. A key can be stored with `invalid`, `rate_limited`, or `unknown` health for administrative inspection, but routing skips invalid keys; retest after correcting access.

## OpenAI-compatible API

Set the OpenAI-compatible base URL to `https://free-router-mauve.vercel.app/v1` and supply the generated FreeRouter key as the Bearer token. `GET /v1/models` lists enabled LLM IDs and aliases. `GET /v1/models?type=rerank` and `?type=document` list NVIDIA retrieval model IDs for keys with the `rerank` or `documents` scope. Namespaced concrete IDs include `google/<model>`, `nvidia/<model>`, `openrouter/<model>`, `mistral/<model>`, `matilda/<model>`, `groq/<model>`, and, once probed, `orcarouter/<model>` and `tokenharbor/<model>`; aliases include `fr-fast`, `fr-code`, `fr-quality`, `fr-vision`, and `fr-auto`.

`POST /v1/chat/completions` accepts one choice and explicitly supported fields. Chat and Playground requests also pass through the local quota ledger; an enforced local rejection is HTTP 429 with code `quota_exhausted` and `Retry-After`, which is distinct from an upstream provider 429. The gateway always requests upstream LLM output with `stream: true`, including when a caller requests a normal JSON response. For caller streaming, FreeRouter opens SSE immediately and sends heartbeat comments while waiting for upstream headers and first content; it then normalizes and forwards answer/tool deltas. Provider reasoning-only fields are filtered from the public Chat stream. Alias fallback can happen before semantic output is sent, but responses are never spliced after visible answer/tool output. Strict JSON/schema/tool output is buffered and validated before release, with an 8 MiB cap. For a nonstreaming caller, the gateway assembles the streamed answer before returning JSON. Vercel's maximum function duration remains a hard limit. NVIDIA GLM may have a long time to first content; it remains an available candidate only while actual response text and completion events are produced.

`POST /v1/responses` maps supported input, function tools, text formatting, and reasoning controls through the Chat adapter. With `stream:true`, the adapter requests upstream streaming and emits Responses text/tool deltas as they arrive. By default, it stores an encrypted, client-key-scoped continuation snapshot for 24 hours; it writes stored state before a successful terminal event. `store:false` does not create a new stored response. Stored responses support retrieve, delete, and input-item listing. Full SDK event parity, provider reasoning envelopes, and broad live-provider certification remain release gates.

Responses tool calls are returned for the client to execute. FreeRouter never invokes caller-defined tools. Chat resource storage, hosted tools, audio/video, background responses, and unsupported schema/provider options return explicit errors.

`POST /v1/embeddings` requires the `embeddings` scope and an explicit model ID from `GET /v1/models?type=embedding`. No alias or fallback. Credential rotation stays within the selected model binding. Non-streaming, float/base64 output, dimensions, retrieval modes (`query`/`passage`).

`POST /v1/decisions` and `POST /v1/systemone` for Jev. `GET /v1/models?type=decision` and `GET /v1/systemone/models` for discovery.

Cursor should use the deployment `/v1` URL, a generated key, and a custom model such as `fr-auto` or `fr-code`. Cursor's built-in Auto selection is separate from the FreeRouter alias. Verify a real agent/tool workflow on the deployed Cursor version before relying on it; SDK compatibility alone does not certify Cursor support.

## Jev APIs and credit policy

`POST /v1/systemone` proxies the TypeSafe native request and response shape. `GET /v1/systemone/models` and `GET /v1/models?type=decision` expose Jev model discovery. `POST /v1/decisions` translates OpenAI Decisions predicate, choice, and score questions to native System One and maps typed answers back. Jev does not stream; requests with `stream:true` are rejected. Jev calls use the supplied account and existing credits only. FreeRouter has no balance endpoint, does not add funds, and does not enable top-ups. An insufficient-credit result should be treated as a stop condition until an administrator explicitly retests.

The optional classifier is disabled by default. It consumes one Jev request when called, has a short deadline and daily local request budgets, and falls back to deterministic routing on low confidence or failure. It chooses a routing category, never the coding answer.

## Quota routing operations

The **Quota** dashboard shows operator-declared limits, assigned provider slots, live request/token counters, remaining headroom, resets, and configuration warnings. It is read-only; policy changes are environment operations.

Start in `QUOTA_MODE=observe` and let normal traffic populate at least one daily reset. Map each provider group to the real account or project boundary; Google keys from different projects must not share a group. Compare the dashboard with the provider console, enter current limits in `QUOTA_CONFIG_JSON`, then switch to `enforce`. Keep provider consoles as the final source of truth. A coordination-store outage allows observation traffic but fails closed in enforce mode. The ledger sees only gateway traffic, does not poll provider quota APIs, and has no durable reservation journal yet; see [quota routing](QUOTA_ROUTING.md) for the full contract and limitations.

The Quota page also shows the published free condition for Groq, Novita, Hyperbolic, Inference.net, and Azure OpenAI. Those notes were reviewed on 11 November 2026, and the Groq, Novita and Azure notes were re-checked on 9 December 2026, and distinguish a refilled rate window from a credit balance that stops when it reaches zero. They are not a live balance check.

## Health and model removal

The seed registry in `src/lib/models/catalog.ts` contains dated research and a `status` used to gate public model exposure. Models marked unavailable, restricted, or experimental are excluded from the concrete public model list and from aliases. Real upstream requests update credential and model-binding health. A 401 quarantines that credential; 404/retirement disables the affected binding; 429 and server errors create cooldowns. A failure in one account should not be treated as proof that the same model is unavailable in all independent accounts. An HTTP 503 also opens a provider/model-wide temporary overload breaker: first cooldown 30 seconds, then exponential backoff to a 5-minute cap for repeat failures within 10 minutes. The breaker is shared across all configured credentials for that exact model, and an active breaker removes the model from `/v1/models` and `/v1/models/{model}` without changing its permanent catalog status. Successful traffic after cooldown clears prior state unless a newer concurrent 503 has arrived. State expires after 15 minutes; no content or credential secret is stored in it.

NVIDIA GLM-5.3-Flash always spends part of its output budget on reasoning. NVIDIA documents maximum reasoning effort as the default and warns that a small `max_tokens` allowance may end with no answer text. FreeRouter therefore sends `reasoning_effort: "low"` for this model when the caller leaves effort unspecified; explicit caller settings are preserved. Smoke calls should allow at least 1,024 output tokens and check for answer content plus a finish marker. See [NVIDIA's GLM-5.3-Flash guide](https://docs.nvidia.com/nim/large-language-models/2.1.4/get-started/advanced/get-started-glm-5.3-flash.html).

After a repeatable live smoke failure, verify the exact provider model ID and rerun on another configured key before classifying the model as globally unavailable. Set its catalog status to `unavailable`, record the dated reason, and remove it from routing aliases. Do not treat a shared rate limit or provider outage as permanent model failure. Re-run type-check, tests, build, and model-list tests after catalog edits.

### Production verification (3 November 2026)

The production alias `https://free-router-olive.vercel.app` is serving commit `22421f9` as a Ready Vercel deployment. The final targeted smoke used a temporary client key and confirmed it was revoked and deleted afterward. A broader SDK/provider run was performed on the preceding release and is recorded below; the current release's focused tests are listed above.

- `/api/health/live`, `/api/health/ready`, and admin provider health returned HTTP 200. The OpenAI TypeScript SDK listed 21 models.
- Both `fr-code` and `fr-auto` completed streamed Chat requests. Fourteen of sixteen concrete model routes completed streamed Chat requests; the only failures were `google/gemini-3.1-flash-lite-preview` and `google/gemini-3.1-flash-lite`.
- Chat nonstreaming, required tool call plus continuation, vision streaming, strict JSON Schema, Responses streaming with `store:false`, and stored Responses retrieve/delete passed through the deployed API. Jev discovery, System One discovery, the OpenAI Decisions adapter, and native System One generation also passed.
- Both failing Gemini routes returned HTTP 503 across three credential attempts. Direct Google AI Studio probes returned `UNAVAILABLE` with an explicit temporary high-demand message. Production request history also contains successful calls for both models. Treat this as a temporary shared-capacity incident and allow the model cooldown to expire before retesting; do not mark either model permanently unavailable on this evidence alone.

The deployed smoke suite exited nonzero because of those two upstream 503s. These checks do not replace Cursor acceptance, multi-key quota/concurrency testing, the full provider capability matrix, or the remaining release gates below.

## Cloudflare Tunnel on this Mac

Workers Free cannot host this Next.js app: the free plan allows 10 ms of CPU per request, and FreeRouter needs Node.js, MongoDB, SMTP, and long streaming responses. The supported Cloudflare path is the same pattern Codoptic uses: a named tunnel, a loopback gateway, and a forwarding Worker at a fixed `workers.dev` address.

The public address is reachable only while this Mac is awake, online, and running `pnpm remote:start`. Dashboard login and `/v1` client keys still apply. The gateway listens on `127.0.0.1:3300` and accepts a request only when `x-forwarded-host` matches the workers.dev host. Next.js itself listens on `127.0.0.1:3301`. Vercel production can stay in place; the tunnel is a second public address for the local process.

```sh
pnpm build
pnpm remote:setup
pnpm remote:start
```

`remote:setup` reads `FREEROUTER_CLOUDFLARE_API_TOKEN` and `FREEROUTER_CLOUDFLARE_ACCOUNT_ID`. If those are unset, it reuses `CODOPTIC_CLOUDFLARE_API_TOKEN` and `CODOPTIC_CLOUDFLARE_ACCOUNT_ID` from the local Codoptic env file. It stores the tunnel record in `~/.freerouter/remote/secrets.json` and never prints the token. `cloudflared` must be installed (`brew install cloudflared`). Stop the local address with `pnpm remote:stop`.

`remote:start` loads `.env`, then overlays `.env.production.local`, so the tunnel process uses the same MongoDB database and client-key hash secret as a production `next start`. Loading only `.env` points the tunnel at `freerouter_local`, which has no client keys.

Workers Free still applies to the forwarding Worker: 100,000 requests a day, 10 ms CPU, and 50 subrequests. Waiting on the Mac does not count as CPU time, and HTTP duration has no hard cap while the client stays connected. Daily maintenance still needs a caller with `CRON_SECRET`; the Vercel cron does not run against the tunnel address.

## Vercel deployment and rollback

Link the repository with the authenticated Vercel CLI or Vercel dashboard, select the `free-router` project, and use the Node.js 24 runtime. Configure Fluid Compute and the 300-second maximum duration where the Vercel plan permits it. Set production variables only in the Vercel project; isolate Preview from production credentials and data. The Vercel deployment should have MongoDB network access and the required provider API egress.

The current Vercel Hobby deployment uses changing outbound IPs. The Atlas project therefore has a `0.0.0.0/0` IP access entry labelled `Vercel Hobby outbound IPs (FreeRouter)`. This admits connections from any IPv4 source; TLS and database authentication still apply. Remove this broad rule when moving to a deployment with stable egress, and replace it with the exact Vercel egress addresses. The current Atlas application user has the built-in `atlasAdmin` role across all resources, which is broader than FreeRouter needs. The app database is `freerouter`; reduce that user to `readWrite` on only `freerouter` (or create a dedicated least-privilege user and update the server-only connection string) before using this open network rule for sensitive production data.

`vercel.json` configures one daily maintenance cron. Protect `/api/cron/maintenance` with `Authorization: Bearer <CRON_SECRET>`. Cron cleans expired operational documents; the full storage pressure accounting and recovery controls described in the implementation plan are not complete yet.

Before production traffic, run CI and live model smoke tests, then run the deployed endpoint checks with an administrator-generated temporary key. Confirm the deployment URL, Node runtime, dependency readiness, model list, Chat streaming, Responses create/stream/retrieve/delete, Jev model discovery, native Jev and Decisions calls where credits permit, error/auth behavior, and Cursor acceptance. Revoke and delete temporary client keys after testing. Record request IDs and sanitized outcomes; never record secrets or prompt content.

For rollback, redeploy the prior known-good Vercel deployment and restore the matching application/catalog revision. Keep state encryption keys compatible with any stored response documents. Recheck health and `/v1/models` after rollback.

## Current operational limits

The first implementation still needs durable quota reconciliation, provider quota discovery, MongoDB byte reservations and pressure cleanup, temporary debug capture, complete admin audit/CSRF coverage, real integration and fault suites, Python SDK tests, accessibility/browser tests, and comprehensive Responses SDK/provider certification. The current dashboard is an operational starting point and does not yet provide the full charting, quota policy editing, and certification workflows in the product plan. These are explicit release gaps, not implied by the successful basic model smoke results.

### Provider credential migration (3 November 2026)

The production migration authenticated and encrypted 14 credentials in MongoDB: OpenRouter slots 1–4, Google slots 1, 3, 4, and 6, NVIDIA slots 1–5, and Matilda slot 1. Google slots 2 and 5 returned HTTP 401 and were excluded. All other slots are empty and skipped. Matilda slots 2–9 remain available for later keys. The matching provider API variables have been removed from Vercel Production; the deployed app now resolves provider credentials only from MongoDB.

### Mongo-backed key cutover and deployed verification (3 November 2026)

Commit `06fcfd4` is pushed to `origin/main` and its Vercel Production deployment is Ready. The configured OpenRouter, Google, and NVIDIA provider variables have been removed from Vercel Production; the deployment now lists only infrastructure, SMTP, and Jev secrets. The authenticated Providers page reports 4/9 OpenRouter, 4/9 Google, 5/9 NVIDIA, and 1/9 Matilda slots. A production add/probe/remove check saved a temporary OpenRouter credential, verified the response did not echo the secret, and removed the test slot afterward.

The deployed OpenAI TypeScript SDK smoke passed health/readiness, 20-model discovery, both aliases, 18 of 20 concrete streamed Chat routes, Matilda streaming, Chat nonstreaming, tool call and continuation, vision, strict JSON Schema, Responses streaming and stored-state retrieval/deletion, Jev model discovery, Decisions, and native System One. Two Gemini 3.1 Flash-Lite routes returned HTTP 503 during this run. MongoDB contains earlier successful production requests for both exact routes. A focused production retest repeated HTTP 503 for both, and the shared `model_overload_breakers` now suppresses them from discovery for the cooldown window. This is recorded as provider model overload, not a 401 or model retirement; keep them out of routing while the breaker is active and retest with `SMOKE_MODEL_IDS=google/gemini-3.1-flash-lite-preview,google/gemini-3.1-flash-lite` after capacity recovers. The smoke runner revoked and deleted its temporary client key; the provider-key test slot was also removed.
