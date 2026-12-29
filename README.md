# FreeRouter

**One gateway, one key, every model surface.** FreeRouter is a self-hosted, OpenAI-compatible gateway that pools recurring free tiers from many providers behind a single `sk-fr-` key: chat and Responses, decisions, embeddings, reranking, search and deep research, web extraction, moderation, translation, OCR, document parsing, speech and images. It ships with a dashboard to manage provider keys, client keys, quotas and usage, and to try every endpoint.

![Agent research in the Playground: a plan, provider searches, page reads and a cited report](docs/screenshots/playground-research.png)

> Screenshots come from a local run against a scratch database. API keys, request history and users are [seeded demo data](scripts/seed-demo-data.mjs); Playground results are real provider responses captured on 29 December 2026. Free tiers change, so your results will differ.

- [What you get](#what-you-get)
- [Dashboard tour](#dashboard-tour)
- [Playground](#playground)
- [Quick start](#quick-start)
- [API](#api)
- [Routing and quotas](#routing-and-quotas)
- [Storage and privacy](#storage-and-privacy)
- [Development](#development)
- [Deployment](#deployment)
- [Documentation](#documentation)

## What you get

| Surface | Endpoint | Served by | Key scope |
|---|---|---|---|
| Chat Completions (streaming, tools, JSON Schema, vision) | `/v1/chat/completions` | Google AI Studio, NVIDIA NIM, OpenRouter, Mistral, Matilda, Groq and others | `chat` |
| Responses API with encrypted stored state | `/v1/responses` | Same chat routes | `responses` |
| Humanizer: rewrite or write without AI tells | `/v1/humanizer` | Eligible chat models (`fr-humanizer`) | `chat` |
| Decisions | `/v1/decisions`, `/v1/systemone` | TypeSafe Jev, OpenRouter decider models, chat deciders (`fr-decider`) | `decisions` |
| Embeddings | `/v1/embeddings` | Explicit model IDs only | `embeddings` |
| Reranking | `/v1/rerank` | NVIDIA retrieval models | `rerank` |
| Document parsing and OCR | `/v1/documents/parse`, `/v1/documents/ocr` | NVIDIA parse, Chandra OCR | `documents` |
| Web search | `/v1/search` | Exa, Tavily, Firecrawl | `search` |
| Deep research with citations | `/v1/research` | Search providers plus chat models | `search` and `chat` |
| Web page to Markdown | `/v1/extract` | Jina Reader (keyless) | `extract` |
| Text moderation | `/v1/moderations` | Sightengine rules | `moderation` |
| Translation | `/v1/translations` | MyMemory (keyless) | `translation` |
| Speech and transcription | `/v1/audio/speech`, `/v1/audio/transcriptions` | Fish Audio, ElevenLabs | `audio` |
| Image generation | `/v1/images/generations` | Cloudflare Workers AI (FLUX) | `images` |

Also built in:

- **Failover across key slots.** Each provider has nine numbered slots. Keys are encrypted in MongoDB, health-checked, and can be paused, renamed or retested from the dashboard.
- **Routing aliases** (`fr-auto`, `fr-fast`, `fr-code`, `fr-quality`, `fr-vision`) that only pick models which passed the probes they need.
- **Quota ledger** with per-minute and per-day request and token windows, in observe or enforce mode.
- **Scoped client keys** with revocation, and per-model allow-lists.
- **Token usage analytics** (read, write, cache read, cache write) without storing prompts.

A provider is kept only when its free tier recurs without a paid plan, card, prepaid credit or one-time trial. Providers that fail this rule stay in the code with their models marked `unavailable`. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for each verdict.

## Dashboard tour

### Overview

Connected providers with a meter for each provider's key slots, gateway readiness, and the latest requests.

![Overview](docs/screenshots/overview.png)

### Providers

Add, retest, pause, rename, replace or remove keys per slot. A stored key is revealed only when an administrator asks for it.

![Providers](docs/screenshots/providers.png)

### Models and routing

The registry lists every catalogued model with context, output limit and probed text, tools, schema and vision support. Routing shows what each alias tries, in order, and which entries are skipped for lack of a key.

| Models | Routing |
|---|---|
| ![Models](docs/screenshots/models.png) | ![Routing](docs/screenshots/routing.png) |

### API keys and requests

Create a scoped key, copy it once, edit its scopes or revoke it. Requests charts token usage over 24 hours or 7 days and filters by provider and model.

![Client keys](docs/screenshots/api-keys.png)

![Token usage](docs/screenshots/requests.png)

### Quota, users, storage, settings and API reference

| Quota | Users |
|---|---|
| ![Quota](docs/screenshots/quota.png) | ![Users](docs/screenshots/users.png) |
| **Storage** | **Settings** |
| ![Storage](docs/screenshots/storage.png) | ![Settings](docs/screenshots/settings.png) |

The **Endpoints** page documents every route with copyable cURL, TypeScript and Python examples.

![Endpoints](docs/screenshots/endpoints.png)

## Playground

Every endpoint can be run from the dashboard against live providers, with the resolved model, provider, timing and request ID alongside the result. These runs spend real free-tier quota.

### Chat with Markdown, code and diagrams

Streamed responses render tables, highlighted code and Mermaid diagrams.

![Chat: a failover design with a diagram, table and TypeScript](docs/screenshots/playground-chat.png)

### Search: read, compare, research

Run one provider and read the top pages, compare Exa, Tavily and Firecrawl on the same query, or let the research agent plan, search, read, verify and review a cited report.

![Three search providers compared on one query](docs/screenshots/playground-compare.png)

### Language tools

| Humanizer: before and after | Decisions with a probability |
|---|---|
| ![Humanizer](docs/screenshots/playground-humanizer.png) | ![Decisions](docs/screenshots/playground-decisions.png) |
| **Moderation with matched spans** | **Translation** |
| ![Moderation](docs/screenshots/playground-moderation.png) | ![Translation](docs/screenshots/playground-translation.png) |

### Retrieval, documents and media

| OCR of a sample invoice | Image generation |
|---|---|
| ![OCR](docs/screenshots/playground-ocr.png) | ![Images](docs/screenshots/playground-images.png) |
| **Embeddings** | **Web extract** |
| ![Embeddings](docs/screenshots/playground-embeddings.png) | ![Extract](docs/screenshots/playground-extract.png) |
| **Text to speech** | |
| ![Speech](docs/screenshots/playground-audio.png) | |

Reranking, document parsing and transcription have Playground tabs too.

## Quick start

Needs Node.js 24, pnpm, MongoDB (Atlas or compatible) and SMTP credentials for the sign-in email.

```sh
pnpm install --frozen-lockfile
cp .env.example .env    # fill in the values
pnpm dev
```

Open `http://localhost:3000`, then:

1. Request a sign-in email. The first recipient is bootstrapped from `SMTP_USER`.
2. Add provider keys under **Providers**.
3. Create a client key under **API keys**.
4. Point any OpenAI client at `http://localhost:3000/v1`.

```sh
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer $FREEROUTER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"fr-auto","messages":[{"role":"user","content":"Hello"}]}'
```

### Sign-in

The dashboard uses a shared six-digit password delivered over SMTP. With fewer than two recipient emails, sign-in needs the registered email and the password. With two or more, the password alone signs in and the addresses only receive mail. Recipients are managed and the password rotated under **Users**. Sessions last 30 days, or until the password rotates.

### Environment variables

| Variable | Purpose |
|---|---|
| `MONGO_DB_CONNECTION_STRING` | MongoDB connection string |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Email delivery of the sign-in password |
| `ADMIN_SESSION_SECRET` | Admin cookie signing (32+ random bytes) |
| `STATE_ENCRYPTION_KEY` | AES-256-GCM for provider keys and Responses state (32+ random bytes) |
| `PREVIOUS_STATE_ENCRYPTION_KEY` | Previous key, during rotation |
| `CLIENT_KEY_HASH_SECRET` | HMAC for client key hashes (32+ random bytes) |
| `CRON_SECRET` | Authorizes the daily maintenance cron |
| `JEV_TYPESAFE_API_KEY` | Optional TypeSafe Jev access |

See [`.env.example`](.env.example) for the full list. Provider API keys are **not** environment variables: add them on the **Providers** page, where they are tested and encrypted.

### Demo data

To fill a **local scratch database** with the sample keys and request history shown above:

```sh
APP_URL=http://localhost:3000 node scripts/seed-demo-data.mjs
```

The script refuses any database that is not local, and refuses the database name `freerouter`.

## API

All routes take `Authorization: Bearer sk-fr-…`. Full request and response shapes are in [API contracts](docs/API_CONTRACTS.md).

- `GET /v1/models`, `GET /v1/models/{id}`: chat models and aliases. `?type=` lists the models of one service, for example `decision`, `humanizer`, `rerank` or `search`.
- `POST /v1/chat/completions`: SSE or JSON, tool calls, `json_object` and `json_schema`, `reasoning_effort`, image input.
- `POST /v1/responses`, `GET|DELETE /v1/responses/{id}`, `GET /v1/responses/{id}/input_items`.
- `POST /v1/humanizer`
- `POST /v1/decisions`, `POST /v1/systemone`, `GET /v1/systemone/models`
- `POST /v1/embeddings`, `POST /v1/rerank`, `POST /v1/documents/parse`, `POST /v1/documents/ocr`
- `POST /v1/search`, `POST /v1/research`, `POST /v1/extract`
- `POST /v1/moderations`, `POST /v1/translations`
- `POST /v1/audio/speech`, `POST /v1/audio/transcriptions`, `POST /v1/images/generations`

Chat has the routing aliases below. Decisions and the humanizer have their own (`fr-decider`, `fr-humanizer`). Other services, such as embeddings, images or search, take an explicit model ID.

## Routing and quotas

| Alias | For | Picks from |
|---|---|---|
| `fr-fast` | Low latency | Fast models that passed the text probe |
| `fr-code` | General coding | Long-context models that passed text, tools and schema probes |
| `fr-quality` | Complex reasoning | Higher-capability models |
| `fr-vision` | Image input | Only models whose image request was verified |
| `fr-auto` | Automatic | Image input goes to `fr-vision`, high reasoning to `fr-quality`, low to `fr-fast`, everything else to `fr-code` |

A provider-qualified ID such as `google/gemini-3.5-flash` or `nvidia/qwen/qwen4-35b-a3b` never changes model. The catalogue in [`src/lib/models/catalog.ts`](src/lib/models/catalog.ts) is a dated probe snapshot.

Administrators can turn on Jev classification for `fr-auto` in **Settings**. It sends up to 8,192 characters of the latest user message to TypeSafe, spends Jev credits, and only chooses the routing category.

**Quotas** start in `QUOTA_MODE=observe`, which counts without rejecting. Map keys to real account groups in `QUOTA_CONFIG_JSON`, compare the **Quota** page with the provider console, then switch to `enforce`. An exhausted window then returns 429 `quota_exhausted` with `Retry-After`. This is local accounting, not provider quota discovery. See [quota routing](docs/QUOTA_ROUTING.md).

**Cursor:** set the OpenAI base URL to your deployment plus `/v1` and choose `fr-auto` or `fr-code`. Cursor's own Auto selector is separate from `fr-auto`, and some Cursor features do not support custom providers.

## Storage and privacy

- MongoDB holds hashed client keys, encrypted provider keys, sanitized request metadata, configuration and encrypted Responses state.
- Rate windows, leases, quota counters and login throttling live in an expiring `coordination` collection, with no prompt content or secrets in its keys.
- Ordinary request logs omit message content.
- Stored Responses are compressed, AES-256-GCM encrypted, owner-scoped and expire after 24 hours. `store:false` writes no record.

The temporary content-debugging workflow and the full retention and capacity budgets are not implemented. Treat that as a release blocker before using FreeRouter with sensitive production traffic.

## Development

```sh
pnpm typecheck
pnpm test
MONGO_TEST_URI=mongodb://127.0.0.1:27017 pnpm test:coordination   # needs a local MongoDB
pnpm build
```

Live smoke tests spend real quota and read local `.env` credentials: `pnpm smoke:models`, `smoke:retrieval`, `smoke:codex-agent`, `smoke:matilda`, `smoke:mistral`, `smoke:tokenharbor`, and `smoke:deployment` (set `FREEROUTER_BASE_URL`).

CI runs typecheck, tests, coordination tests and a build on every push to `main`.

## Deployment

Deploy as a Vercel Next.js app on Node.js 24 with Fluid Compute and a 300-second function duration. Set the server variables in the project, including `CRON_SECRET` for the daily job in `vercel.json`. Keep preview deployments away from production databases.

You can also publish a Mac through a Cloudflare Tunnel: see [operations](docs/OPERATIONS.md#cloudflare-tunnel-on-this-mac).

### Database access

The current Vercel Hobby deployment uses changing outbound IPs, so the Atlas project has a `0.0.0.0/0` access entry labelled `Vercel Hobby outbound IPs (FreeRouter)`. TLS and database authentication still apply. Replace it with exact egress addresses when the deployment has stable ones. The Atlas application user currently has the `atlasAdmin` role, which is broader than needed: reduce it to `readWrite` on the `freerouter` database before relying on the open network rule for sensitive data.

## Documentation

| Topic | Document |
|---|---|
| Wire contracts and routing | [API_CONTRACTS](docs/API_CONTRACTS.md) |
| Release status, evidence and blockers | [IMPLEMENTATION_STATUS](docs/IMPLEMENTATION_STATUS.md) |
| Running and operating | [OPERATIONS](docs/OPERATIONS.md) |
| Quotas | [QUOTA_ROUTING](docs/QUOTA_ROUTING.md) |
| Embeddings | [EMBEDDINGS](docs/EMBEDDINGS.md) |
| NVIDIA rerank and parsing | [NVIDIA_RETRIEVAL](docs/NVIDIA_RETRIEVAL.md) |
| Deep research design | [RESEARCH_BEHAVIOURS](docs/RESEARCH_BEHAVIOURS.md) |
| Moderation | [SIGHTENGINE](docs/SIGHTENGINE.md) |
| Provider notes | [MISTRAL](docs/MISTRAL.md), [APINEX](docs/APINEX.md) |
| Codex troubleshooting | [CODEX](docs/CODEX.md) |
| Logos and sources | [PROVIDER_ASSETS](docs/PROVIDER_ASSETS.md) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for branches, PR titles, labels, ownership, checks and disclosure. Repository rules are in [AGENTS.md](AGENTS.md).

## License

Proprietary. See the repository maintainers for terms.
