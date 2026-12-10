# Provider keys to configure

This file lists every provider key FreeRouter can use, where to get each one, which models it unlocks, and how to test it once it is in place. Provider terms were checked on **9 December 2026** against the strict free-only rule: a recurring free tier with no card, no prepaid credit and no one-time trial. The sources behind each verdict are in `research_notes/Provider key setup requirements/`, which is git-ignored.

Never commit key values. `.env` is git-ignored, and this file names variables only.

## How keys reach FreeRouter

The gateway reads provider keys from MongoDB, not from `.env`. Each provider has nine numbered slots. A key reaches a slot in one of two ways:

1. **Providers page.** Open the dashboard, choose **Add** on a slot, paste the key and any extra fields, then choose **Verify and save**. FreeRouter calls the provider's authentication check before it stores the key, encrypted.
2. **From `.env`.** Fill `<PREFIX><n>` (and the provider's extra-field variables for the same slot) in `.env`, then run:

   ```bash
   PUSH_PROVIDER=<provider id> node scripts/push-provider-keys.mjs
   ```

   The script types each filled slot into the Providers page through the dashboard's own dialog. It skips empty slots and any slot that is missing a required extra field. It never prints a key.

`.env` already has an empty line for every unfilled slot, under the heading "Unfilled provider slots, added 2026-12-09". Fill the slots you have and leave the others empty.

## Quota groups: one account, one group

By default all nine slots of a provider share one quota group (`default`), so the gateway's daily caps apply to the provider as a whole, not to each key. That is safe when every key belongs to one account. When each slot is a **separate account** with its own allowance, as with Exa, Sightengine or several Google Cloud projects, give each account its own group in `QUOTA_CONFIG_JSON`, or the extra keys add no daily headroom. For example, three Exa accounts in slots 1 to 3:

```json
{
  "groups": [
    { "id": "exa-1", "provider": "exa", "slots": [1], "label": "Exa account 1" },
    { "id": "exa-2", "provider": "exa", "slots": [2], "label": "Exa account 2" },
    { "id": "exa-3", "provider": "exa", "slots": [3], "label": "Exa account 3" }
  ]
}
```

Slots not named in a group stay in that provider's `default` group. See [docs/QUOTA_ROUTING.md](docs/QUOTA_ROUTING.md) for the full format. `QUOTA_CONFIG_JSON` is a server setting: set it in Vercel's production environment, not only in `.env`.

## Providers to fill

Slot counts are as of 9 December 2026.

| Provider (`PUSH_PROVIDER`) | Variables per slot `n` = 1..9 | Where to get it | Filled | Unlocks |
| --- | --- | --- | --- | --- |
| Exa (`exa`) | `EXA_API_KEY_n` | dashboard.exa.ai, API keys | 6 of 9, live-tested 10 Dec; save to the Providers page after the redeploy | `exa/search` on `POST /v1/search` |
| Tavily (`tavily`) | `TAVILY_API_KEY_n` | app.tavily.com, API keys (starts `tvly-`) | 6 of 9, live-tested 10 Dec (16/16); save to the Providers page after the redeploy | `tavily/search` on `POST /v1/search` |
| Firecrawl (`firecrawl`) | `FIRECRAWL_API_KEY_n` | firecrawl.dev dashboard, API keys (starts `fc-`) | 6 of 9, live-tested 10 Dec (16/16); save to the Providers page after the redeploy | `firecrawl/search` on `POST /v1/search` |
| Sightengine (`sightengine`) | `SIGHTENGINE_API_USER_n` and `SIGHTENGINE_API_KEY_n` (the api_secret) | dashboard.sightengine.com, API keys page | 4 of 9, live-tested 10 Dec (9/9); save to the Providers page after the redeploy | `sightengine/text-rules` on `POST /v1/moderations` |
| Groq (`groq`) | `GROQ_API_KEY_n` | console.groq.com/keys | 6 of 9, live-tested and saved on the Providers page 10 Dec | `groq/openai/gpt-oss-120b` and `groq/openai/gpt-oss-20b` (`ready`) |
| TokenHarbor (`tokenharbor`) | `TOKENHARBOR_API_KEY_n` (`thk_live_…`) | tokenharbor.ai dashboard | 4 of 9, live-tested 10 Dec (all checks on every slot) | `tokenharbor/deepseek-v4.1-flash:free` (`ready`, in `fr-fast`) |
| OrcaRouter (`orcarouter`) | `ORCAROUTER_API_KEY_n` (`sk-orca-…`) | orcarouter.ai/console | 7 of 9; all keys accepted, but every call returns 429 `free_rate_limited` until the GitHub link (10 Dec) | `orcarouter/deepseek/deepseek-v4.1-flash-free` (experimental) |
| Google AI Studio (`google`) | `GEMINI_API_KEY_n` | aistudio.google.com/apikey, one key per Google Cloud project | 6 of 9 | Gemini chat, vision and embeddings |
| NVIDIA NIM (`nvidia`) | `NVIDIA_NIM_API_KEY_n` | build.nvidia.com, API keys | 6 of 9 | Nemotron chat, rerank and document parsing |
| OpenRouter (`openrouter`) | `OPEN_ROUTER_API_KEY_n` | openrouter.ai/settings/keys | 6 of 9 | `:free` chat models |
| Matilda (`matilda`) | `MATILDA_API_KEY_n` (`mc_live_…`) | Maincode Matilda console | 6 of 9 | `matilda/matilda` |
| Mistral AI (`mistral`) | `MISTRAL_API_KEY_n` | console.mistral.ai/api-keys (Experiment plan) | 6 of 9 | Ministral 8B and 14B |
| Chandra OCR (`chandra`) | `CHANDRA_OCR_API_n`, `CHANDRA_OCR_PIPELINE_n` (`pl_…`), `CHANDRA_OCR_VERSION_n` | datalab.to, API keys and a saved pipeline | 7 of 9 | `chandra/ocr` |
| Cloudflare Workers AI (`cloudflare`) | `CLOUDFLARE_API_KEY_n` (API token with Workers AI access), `CLOUDFLARE_ACCOUNT_ID_n` (32 hex characters) | dash.cloudflare.com, API tokens | 6 of 9 | FLUX image generation |
| Fish Audio (`fish`) | `FISH_AUDIO_API_KEY_n` | fish.audio, API keys | 6 of 9 | Fish speech and transcription |
| ElevenLabs (`elevenlabs`) | `ELEVENLABS_API_KEY_n` | elevenlabs.io, API keys (Free plan) | 6 of 9 | ElevenLabs speech and Scribe |
| APInex (`apinex`) | `APInex_API_KEY_n` | apinex.bond | 6 of 9 | none: every `free/` model failed its live probe on 8 December 2026 and is `unavailable` |

### Before you add a key: provider conditions

- **Exa.** The Starter plan gives $10 a month, resets on the 1st and needs no card. An `auto` search costs about $0.007, so one slot covers roughly 1,400 searches a month. FreeRouter caps Exa at 45 searches a day for each quota group, which matches one account's $10 spread over a month; with the default single group that is 45 a day in total, so put each Exa account in its own group (see Quota groups). When a slot runs out of credit it is benched until the 1st.
- **Tavily.** The Researcher (free) plan gives 1,000 credits a month with no card, and a basic search is one credit, so one account covers about 1,000 searches. The limit is 100 requests a minute per organisation, shared by every key, so extra keys from the same organisation add no rate headroom. When the credits are spent Tavily answers 432 or 433; the gateway benches the slot for 6 hours at a time because the reset date is not published. FreeRouter caps Tavily at 30 searches a day for each quota group; use one group per account (see Quota groups). Pay-as-you-go is an optional paid setting: leave it off.
- **Firecrawl.** On Firecrawl's 2026 pricing and billing pages the Free plan is 1,000 credits a month, renewed monthly, no card, no pay-as-you-go (spent credits stop with 402). A search costs 2 credits per 10 results, so one account covers about 500 searches; the limit is 10 searches a minute and 2 concurrent per team. FreeRouter caps Firecrawl at 15 searches a day for each quota group. **Check your dashboard first:** if it shows a one-time credit grant instead of a monthly one, Firecrawl fails the free-only rule and its model must be set to `unavailable`. Page text is not offered because every page read costs a credit.
- **Sightengine.** The Free plan is 2,000 operations a month, at most 500 a day and 1 request a second, with no card. It is for non-commercial use. Each moderation call is one operation.
- **Groq.** The Free plan refills each minute and each day: the gpt-oss models get 30 RPM, 1,000 RPD, 8,000 TPM and 200,000 TPD. A payment method is only needed to upgrade to the paid Developer tier. Llama 3.3 70B and Llama 3.1 8B were shut down for free users on 16 August 2026.
- **TokenHarbor.** Needs no card, and `:free` models never charge the wallet. Before calling them, turn on free models under **Data & privacy** in the TokenHarbor dashboard. TokenHarbor staff may read prompts sent to free routes. The limits are 60 RPM and 1,800 an hour, and the allowance is rolling over 7 days.
- **OrcaRouter.** The Free plan is 10 RPM and 50 a day with no spend, resets at 00:00 UTC and needs no card. **Owner step:** free models return 429 `free_rate_limited` until the workspace owner links an established GitHub account in the OrcaRouter profile. The configured key hit exactly that on 9 December 2026.

## Excluded providers: no slots added

These providers fail the free-only rule. Their models are catalogued as `unavailable` and are out of every alias. They have no `.env` slots, so do not add keys for them.

| Provider | Why it is excluded |
| --- | --- |
| ZenMux | API keys need a $5 prepaid top-up, and the Free plan does not support API calls. On 9 December 2026 a pay-as-you-go key got 403 `access_denied` on the $0 model `z-ai/glm-4.7-flash-free`. The subscription terms also ban rotating keys. One key already in `ZENMUX_API_KEY_1` is unused. |
| Novita AI | No $0 model is left (Apodex 1.1 Mini is gone), and the only free credit is a one-time new-user voucher. |
| Azure OpenAI | Every token is billed. "Tier 0" is a throughput cap, not free use, and the Azure free account needs a card for a one-time $200 credit. |
| Hyperbolic | Inference is billed per token from a balance; phone verification adds a one-time $1. |
| Inference.net | Pay as you go draws the account balance. |

## Keyless providers: nothing to configure

- **Jina Reader** (`jina/reader`, `POST /v1/extract`) is called without a key.
- **MyMemory** (`mymemory/translate`, `POST /v1/translations`) is called without a key and has 5,000 characters a day. `MYMEMORY_CONTACT_EMAIL` stays unset by owner decision.

## Live tests once keys are in place

Each suite skips itself until its flag and the first slot are set. Run each command from the repository root.

| Provider | Command | What it costs |
| --- | --- | --- |
| Exa | `FREEROUTER_LIVE_EXA=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/exa-search.live.test.ts` | about $0.014 of slot 1's monthly $10 |
| Tavily | `FREEROUTER_LIVE_TAVILY=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/tavily-search.live.test.ts` | keyless shape checks cost nothing; each configured slot spends 1 credit on the search and 0 on the usage check |
| Firecrawl | `FREEROUTER_LIVE_FIRECRAWL=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/firecrawl-search.live.test.ts` | keyless shape checks draw on a per-IP daily allowance; each configured slot spends 2 credits |
| Sightengine | `FREEROUTER_LIVE_SIGHTENGINE=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/sightengine-moderation.live.test.ts` | a few of the 2,000 monthly operations |
| MyMemory | `FREEROUTER_LIVE_MYMEMORY=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/mymemory-translate.live.test.ts` | under 1,100 of the 5,000 daily characters |
| TokenHarbor | `pnpm smoke:tokenharbor` (or `node scripts/test-tokenharbor.mjs`) | free route |
| OrcaRouter | `node --env-file=.env scripts/orcarouter-probe.mjs` (every slot; also `node scripts/test-orcrouter.mjs`), after linking GitHub | free route, counts toward 50 a day |
| Groq (through the gateway code) | `FREEROUTER_LIVE_GROQ=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/groq-chat.live.test.ts` | two of each slot's 1,000 free requests a day |
| Groq (direct provider) | `node --env-file=.env scripts/groq-probe.mjs` (text, tools and strict JSON on both models) | six of the 1,000 free requests a day |
| Gemini, NVIDIA and OpenRouter | `pnpm smoke:models` | free routes |

After a provider's live test passes, its model can move from `unavailable` or `experimental` to `ready` in the catalog, with the dated evidence in the row's reason. Exa's `exa/search` and Sightengine's `sightengine/text-rules` wait on exactly that step.
