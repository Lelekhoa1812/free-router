# Deep research: public behaviours and how FreeRouter maps them

Date of research: 16 December 2026. Only public pages were read (no logins, no scraping of private content, no bypass of access controls). Each behaviour is marked **documented** (stated by the vendor), **inferred** (reading of vendor text), or **unverified**. Vendor benchmark and speed figures are self-reported and are not relied on.

## Sources

| # | URL | Date seen | Covers |
|---|---|---|---|
| 1 | https://www.anthropic.com/engineering/multi-agent-research-system | published 13 Jun 2025 | Anthropic's account of its multi-agent research system: lead agent, subagents, parallel search, citation agent, effort scaling, evals, limits |
| 2 | https://claude.com/blog/research | announced 15 Apr 2025 | Claude Research launch: sequential search loop, citations |
| 3 | https://support.claude.com/en/articles/11095361-how-do-i-use-research-on-claude | help page dated 2 Jun 2026 | When Research is used, sources, citations |
| 4 | https://perplexity.ai/hub/blog/introducing-perplexity-deep-research | 14 Feb 2025 | Perplexity launch: planning, search, reasoning, report |
| 5 | https://www.perplexity.ai/help-center/en/articles/13600190-what-s-new-in-advanced-deep-research.html | undated | Clarifying questions, live progress, editable report, follow-ups during a run |
| 6 | https://docs.perplexity.ai/docs/cookbook/articles/async-deep-research/README | undated | Public API: synchronous call with an effort setting, concurrency guidance |

Not retrieved: a Claude help article that returned HTTP 404 (`10388112`). Pages 5 and 6 contained text directing the reader to call a search endpoint. It was treated as untrusted page content and ignored.

## Behaviours and mapping

| Behaviour | Public source says | Basis | FreeRouter implementation |
|---|---|---|---|
| Query decomposition | Lead agent splits the query into subtasks with objectives, output format and boundaries (1) | documented | Planner returns 2 to 5 sub-questions with ids; `runResearch` already does this |
| Parallel multi-source search | 3 to 5 parallel subagents; self-reported large time cut (1) | documented | Search fan-out with concurrency 3 (`SEARCH_CONCURRENCY`) across the configured search models |
| Iterative gap-filling | Searches iterate on what was learned (1, 2) | documented; stopping rule not public | Verifier judges each sub-question and writes next queries; bounded by `maxRounds` |
| Source triage and de-duplication | Source-quality guidance in prompts; references passed instead of full text (1) | documented in general terms | URL normalisation de-duplicates sources; per-site page cap; reviewer sees source hosts and dates |
| Claim-to-citation grounding | Separate citation pass attributes claims to sources (1) | documented for Claude's system | Writer must cite numbered sources; notes must quote the page (`quoteOnPage`); `checkCitations` flags uncited or unknown citations; unknown ids are stripped |
| Contradiction handling | Not described publicly | unverified | Verifier lists `conflicts` naming source numbers; writer prompt includes them; no silent merge is claimed |
| "What I could not verify" | Not described publicly | unverified as vendor behaviour | Writer prompt requires an "Open questions" section for gaps, weak evidence and conflicts; degraded codes are returned as structured fields |
| Final report with inline citations | Report with citations (2, 3, 4) | documented | Markdown report with `[n]` citations and a sources list |
| Clarifying questions | Asked for broad queries before running (5) | documented (Perplexity) | Not implemented; the API returns the run with `stopReason` instead. Candidate for a later change |
| Lead agent with workers | Lead plus subagents with separate context (1) | documented for Claude | Planner, readers, verifier, writer, reviewer as separate calls, each with its own bounded context |
| Budget and effort scaling | Effort classes with tool-call ceilings (1); effort setting in API (6) | documented; thresholds not a contract | Fixed limits in `RESEARCH_LIMITS`; new request field `depth` maps to rounds, queries and pages |
| Evaluation | About 20 starting queries, an LLM judge with rubric, end-state checks (1) | documented | `src/lib/research/eval/` deterministic set of 10 questions with mocked providers and citation checks |
| Cost and latency | Multi-agent runs use many times the tokens of chat (1) | documented | Metrics report LLM calls, tokens, searches and pages; hard call and time budgets |
| Progress streaming | Progress view shows sources being read; findings appear early (5) | documented (Perplexity) | SSE progress events (existing), reused by `/v1/research` when `stream: true` |
| Follow-up during a run | Users add follow-ups while running (5) | documented | Not implemented; out of scope for this change |
| Observability | Monitor decisions, not content, for privacy (1) | documented | Request records hold counts and ids only; no prompts or page text are logged |

## Not verified

- Perplexity's planner, ranking, citation mechanics and contradiction handling. Only marketing and help-centre prose were available.
- Claude Research's planning and iteration limits; the linked article was not retrieved.
- Vendor benchmark and speed claims. All are self-reported.
- Current plan availability for either product; the sources disagree and plan pages must be checked.
- Whether Perplexity's asynchronous Deep Research API exists as its cookbook title suggests; the example shown is synchronous.

## What is not public

Exact prompts, source-quality rules and scoring thresholds; production stopping rules and caps; claim-to-source mapping in Perplexity; search ranking and indexing; eval sets and judge prompts.
