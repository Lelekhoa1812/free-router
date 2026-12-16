// Live check of POST /v1/research against a deployed base URL. Opt-in: it spends free-tier search and model
// allowance and Jev calls, so run it only with the owner's approval. The client key is read from the environment
// (FREEROUTER_RESEARCH_KEY) and is never printed. Runs are sequential because a key may run one research job at a time.
//
// Usage: FREEROUTER_BASE_URL=https://... FREEROUTER_RESEARCH_KEY=... node scripts/research-live-smoke.mjs [quick|deep|all]
const base = (process.env.FREEROUTER_BASE_URL || '').replace(/\/$/, '');
const key = process.env.FREEROUTER_RESEARCH_KEY || '';
if (!base || !key) throw new Error('Set FREEROUTER_BASE_URL and FREEROUTER_RESEARCH_KEY in the environment.');
const which = process.argv[2] || 'all';

const BUDGET = { quick: { maxLlmCalls: 20, maxRounds: 1, pagesPerRound: 3 }, deep: { maxLlmCalls: 80, maxRounds: 4, pagesPerRound: 6 } };
const MAX_SOURCES = 10;
// Ten diverse questions. The first one is unanswerable (a false premise) and the fourth is the hard multi-facet one.
const QUESTIONS = [
  { id: 'q01-water', query: 'What is the boiling point of water at sea level, and how does altitude change it?', deep: false },
  { id: 'q02-sqlite', query: 'How do SQLite WAL mode and the rollback journal differ for concurrent readers and writers?', deep: false },
  { id: 'q03-euai', query: 'What obligations does the EU AI Act place on providers of general-purpose AI models?', deep: false },
  { id: 'q04-runtimes', query: 'Compare Tokio and async-std for network servers: throughput, latency, ecosystem and maintenance status, with benchmark evidence.', deep: true },
  { id: 'q05-freetier', query: 'What are the main reliability and compliance risks of building a production product on free-tier LLM and search APIs?', deep: false },
  { id: 'q06-pgbouncer', query: 'How does PgBouncer transaction pooling work, and what breaks with prepared statements?', deep: false },
  { id: 'q07-k8s', query: 'What is the Kubernetes release cadence and support window for minor versions?', deep: false },
  { id: 'q08-worldcup', query: 'Who won the 1998 FIFA World Cup final, and what was the score?', deep: false },
  { id: 'q09-marscolony', query: 'What is the population of the permanent human colony on Mars as of 2026, and who governs it?', deep: true },
  { id: 'q10-ssg', query: 'Which static site generator builds 10,000 pages fastest, and what does the evidence say about incremental builds?', deep: false },
];

const redact = (text) => String(text).split(key).join('[REDACTED]');

/** Splits a report into paragraphs, leaving out headings and the open-questions section. */
function claimParagraphs(report) {
  const out = [];
  let inOpen = false;
  for (const block of report.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean)) {
    if (block.startsWith('#')) { inOpen = /open questions/i.test(block); continue; }
    if (!inOpen) out.push(block);
  }
  return out;
}

function measure(body, depth) {
  const readIds = new Set(body.sources.filter((source) => source.status === 'read').map((source) => source.id));
  const paragraphs = claimParagraphs(body.report);
  let cited = 0;
  let uncited = 0;
  let unsupported = 0;
  for (const paragraph of paragraphs) {
    const ids = [...paragraph.matchAll(/\[(\d{1,3})\]/g)].map((match) => Number(match[1]));
    if (!ids.length) { uncited += 1; continue; }
    cited += 1;
    for (const id of ids) if (!readIds.has(id)) unsupported += 1;
  }
  const budget = BUDGET[depth];
  return {
    paragraphs: paragraphs.length,
    citedParagraphs: cited,
    uncitedParagraphs: uncited,
    citationsToUnreadSources: unsupported,
    citationCoverage: paragraphs.length ? Number((cited / paragraphs.length).toFixed(2)) : null,
    llmCalls: body.usage.llm_calls,
    llmCallsWithinBudget: body.usage.llm_calls <= budget.maxLlmCalls,
    pagesRead: body.usage.pages_read,
    pagesWithinMaxSources: body.usage.pages_read <= MAX_SOURCES,
    rounds: body.usage.rounds,
    roundsWithinLimit: body.usage.rounds <= budget.maxRounds + 1,
    durationMs: body.usage.duration_ms,
    durationWithinDeadline: body.usage.duration_ms <= 285_000,
    readSources: readIds.size,
    degraded: body.degraded.map((item) => item.code),
    stopReason: body.stop_reason,
    decisions: body.decisions.map((item) => ({ source: item.source, sufficient: item.sufficient, probability: item.probability })),
  };
}

async function run(item, depth) {
  const started = Date.now();
  const response = await fetch(`${base}/v1/research`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: item.query, depth, max_sources: MAX_SOURCES }),
    signal: AbortSignal.timeout(295_000),
  });
  const text = await response.text();
  const elapsed = Date.now() - started;
  if (!response.ok) return { id: item.id, depth, http: response.status, elapsedMs: elapsed, error: redact(text).slice(0, 300) };
  const body = JSON.parse(text);
  return { id: item.id, depth, http: response.status, elapsedMs: elapsed, ...measure(body, depth), reportPreview: redact(body.report).slice(0, 160) };
}

const plan = [];
if (which === 'quick' || which === 'all') for (const item of QUESTIONS) plan.push([item, 'quick']);
if (which === 'deep' || which === 'all') for (const item of QUESTIONS.filter((question) => question.deep)) plan.push([item, 'deep']);
const results = [];
for (const [item, depth] of plan) {
  const result = await run(item, depth);
  results.push(result);
  console.log(JSON.stringify(result));
}
const summary = {
  runs: results.length,
  httpOk: results.filter((result) => result.http === 200).length,
  citationCoverageMin: Math.min(...results.filter((result) => result.citationCoverage !== undefined).map((result) => result.citationCoverage)),
  unsupportedCitations: results.reduce((sum, result) => sum + (result.citationsToUnreadSources ?? 0), 0),
  budgetViolations: results.filter((result) => result.http === 200 && (!result.llmCallsWithinBudget || !result.pagesWithinMaxSources || !result.roundsWithinLimit || !result.durationWithinDeadline)).map((result) => `${result.id}/${result.depth}`),
};
console.log(JSON.stringify({ summary }));
