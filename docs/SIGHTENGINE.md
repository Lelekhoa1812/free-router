# Sightengine text moderation: integration notes

_Last reviewed: 9 December 2026. Status: built, unit-tested and live-probed on 10 December 2026 with four free-plan accounts (FREEROUTER_LIVE_SIGHTENGINE suite, 9/9: the empty-text credential probe on every slot, all categories with inclusive match positions, an unflagged ordinary sentence, and a wrong secret refused as a credentials error). `sightengine/text-rules` is `ready`; the daily-cap, throttle and IP-block answers in the checklist have still not been observed live._

The owner decided on 9 December 2026 to finish the build and research the integration before adding live keys. This page records what the documentation settles, what only a live call can settle, and how the code handles each case.

## What the documentation settles

Sources: [rule-based text docs](https://sightengine.com/docs/text-moderation-rule-based), [API reference](https://sightengine.com/docs/reference), [error codes](https://sightengine.com/docs/api-error-codes-and-responses), [pricing](https://sightengine.com/pricing) and [FAQ](https://sightengine.com/faq/do-you-offer-a-free-trial), all read on 9 December 2026.

| Fact | Value | Where the code uses it |
| --- | --- | --- |
| Free plan | 2,000 operations a month, at most 500 a day, 1 request a second (averaged over 10 s); no card, no time limit; renews each cycle | `src/lib/quota/config.ts` (`rpm 60`, `rpd 500`, `tpd 500`); pacing in `moderation-routing.ts` |
| Free-plan licence | Text moderation is "Included, with hard limits, non-commercial use"; the FAQ says Free is "meant for testing and non-commercial use" | Stated in `docs/API_CONTRACTS.md` and on the Endpoints page |
| Endpoint | `POST https://api.sightengine.com/1.0/text/check.json`, form fields `text`, `lang`, `mode=rules`, `categories`, `api_user`, `api_secret` | `checkSightengineText` |
| `lang` | Required (error 602 without it); comma-separated allowed; 18 codes: en, zh, da, nl, fi, fr, de, it, ko, no, pl, pt, ro, ru, es, sv, tl, tr | `MODERATION_LANGUAGES` in `moderation-requests.ts` |
| Text length | Up to 10,000 characters (error 604 above) | `MODERATION_MAX_CHARS` |
| Cost | 1 operation per 1,000 characters, rounded up; failed requests cost 0 | `sightengineOperations`, quota estimate |
| Categories | profanity, personal, link, drug, weapon, violence, self-harm, medical, extremism, spam, content-trade, money-transaction. Without `categories`, examples return only profanity, personal and link, so the client always sends all twelve | `SIGHTENGINE_CATEGORIES` |
| Response | `status`, `request.{id,timestamp,operations}`, then `<category>.matches[]` with `type`, `match`, `start`, `end` (+ `intensity` for profanity). No `flagged` field and no score | `sanitizeMatches`; `flagged` is derived in `moderationResult` |
| Positions | `end` is inclusive in every documented example | Stated in the contract; asserted by the live test |
| Errors | `{status:"failure", error:{type, code, message}}`; branch on `type` and `code`, never the message. Quota codes 30 and 32 arrive as HTTP 400 | `classifySightengineError` (table in `docs/API_CONTRACTS.md`) |

## What only a live call can settle

Each item has a check in `src/lib/providers/sightengine-moderation.live.test.ts` or a note on how to observe it.

1. **Credential check order.** The Providers-page probe sends empty text and treats `argument_error` as "credentials accepted". That is only safe if Sightengine checks credentials before arguments. Live test: a wrong secret with empty text must still return `credentials_error`.
2. **Every category on Free.** The pricing page lists "Spam Detection" as a Pro feature. If `spam` (or any other category) needs Pro, Sightengine may omit it or reject the call with `plan_error` code 43. Live test: all twelve categories must come back. If `spam` is omitted, the response already reports it as `null` (not checked). If the whole call fails with code 43, drop `spam` from `SIGHTENGINE_CATEGORIES` and `SIGHTENGINE_FLAG_CATEGORIES`, and say so in the contract.
3. **Inclusive `end`.** Live test: `text.slice(start, end + 1)` must equal `match` for a plain profanity hit.
4. **Match shape for the other nine categories.** Only profanity and personal examples are documented. Record one live hit per category when the quota allows; `sanitizeMatches` keeps only `type`, `intensity`, `match`, `start` and `end`, so an extra field (for example a link `category`) is dropped until it is reviewed.
5. **Daily and monthly reset time.** Not documented. The code benches a slot that returns code 32 until midnight UTC and a slot that returns code 30 for 24 hours. If the live reset differs, change `secondsUntilUtcMidnight` or the bench.
6. **Empty-text error code.** Not documented. The probe accepts any `argument_error`.
7. **Throttling header.** Whether a code-33 response carries `Retry-After`. The code uses the header when present and 2 seconds otherwise.

## Go-live checklist

1. Create a free Sightengine account. Put `SIGHTENGINE_API_USER_1` and `SIGHTENGINE_API_KEY_1` in `.env`. Never paste the values into chat, commits or this file; check only the names: `grep -oE '^SIGHTENGINE[A-Z_0-9]*=' .env`.
2. Run the live suite (about 2 of the 2,000 monthly operations; the credential checks are free):
   `FREEROUTER_LIVE_SIGHTENGINE=1 node --env-file=.env node_modules/vitest/vitest.mjs run src/lib/providers/sightengine-moderation.live.test.ts`
   Every test must pass, and the summary must show no skipped tests.
3. Resolve anything item 2 or 4 above turned up, then set `status: "ready"` in `src/lib/models/moderation-catalog.ts` with the dated live result as evidence, and update `src/app/v1/moderations/availability.test.ts` to expect `ready` and a `401` for an unauthorised call.
4. Enter each slot on the Providers page (API user and secret), or run `PUSH_PROVIDER=sightengine node scripts/push-provider-keys.mjs`. Each slot must show Healthy.
5. If each slot is a separate Sightengine account, add per-slot quota groups in `QUOTA_CONFIG_JSON`; the default shares one 500-operation daily window across all slots.
6. Run `pnpm typecheck`, `pnpm test` and `pnpm build`, deploy, then call `POST /v1/moderations` on production with a throwaway key that has the `moderation` scope, and revoke it.
7. Confirm the use is non-commercial, or move the account to a paid plan before serving commercial traffic.
