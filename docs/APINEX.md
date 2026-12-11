# APInex provider evidence

APInex is an OpenAI-compatible gateway at `https://api.apinex.bond/v1`, authenticated with `Authorization: Bearer sk-apx-…`. It is a third-party reseller, and its own marketing describes its free tier as "free/" models with a daily allowance. Those claims were tested on 8 December 2026 with the six keys in `.env`.

## What was tested

- `GET /v1/models` returns 49 models on every valid key. 23 carry the `free/` prefix; one of them (`free/drex-v2.0`) is a Jev decision model that the chat endpoint rejects with 400.
- Each key is validated by the same model list, so a valid key returns HTTP 200.
- Every chat-capable `free/` model was called with a 16-token prompt. None returned an answer on any key without payment:
  - HTTP 402, "Top up at least $7 in total to unlock 25M free tokens daily", for `free/deepseek-*`, `free/glm-5.3*`, `free/gpt-6-luna`, `free/gemini-4-hydrogen`, `free/minimax-m3.1-flash`, `free/muse-spark-1.3`, `free/qwen-3.8-max` and others.
  - HTTP 402, "available only with a subscription", for `free/claude-*`, `free/gemini-3.1-pro`, `free/gemini-3.8-flash`, `free/hy4*`, `free/kimi-k2.8`, `free/kimi-k3`, `free/mimo-*` and `free/minimax-m3`.
  - HTTP 429 "Max 15 requests per minute for this account" when several calls were sent close together.
- The same `free/glm-5.3-flash` call on each of the six keys returned the same 402, so the keys are six separate accounts that each need the top-up.

## Re-test on 11 December 2026

The same checks on slots 1–6 gave the same result. Slots 7–9 are empty.

- `GET /v1/models` returned 200 with 49 models (23 `free/`) on all six keys. The list carries only `id`, `object`, `created` and `owned_by`, so it says nothing about tools, schema or vision.
- `free/glm-5.3-flash` returned 402 (top-up) on all six keys.
- Every `free/` model was then called once on slot 1, 4.5 s apart: 12 returned 402 "Top up at least $7…", 10 returned 402 "available only with a subscription", and `free/drex-v2.0` returned 400 (decision model, not callable on chat).

Because no call succeeds, text, tools, schema and vision cannot be tested, which is why every row showed `unknown`. On 11 December 2026 the owner chose to hide APInex from the dashboard rather than keep showing untestable rows; see Dashboard visibility in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Decision

The catalog lists the 22 chat-capable `free/` models with status `unavailable` and the 402 evidence as the reason. Nothing is routed until a live call succeeds. Only `free/` IDs are listed, so a row cannot bill the account.

## Limits to remember

- 15 requests per minute per account.
- The provider states no SLA. Its own third-party reviews report a model swap in independent tests, so do not send private data through it.
