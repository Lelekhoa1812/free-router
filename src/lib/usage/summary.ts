import type { Db, Document } from "mongodb";

export const USAGE_RANGES = {
  "24h": { label: "24 hours", windowMs: 24 * 3_600_000, binHours: 1 },
  "7d": { label: "7 days", windowMs: 7 * 86_400_000, binHours: 6 },
} as const;

export type UsageRange = keyof typeof USAGE_RANGES;

export interface RequestFilters {
  range: UsageRange;
  provider?: string;
  model?: string;
  since: Date;
}

const TOKEN_FIELDS = ["read", "write", "cacheRead", "cacheWrite"] as const;
type TokenField = (typeof TOKEN_FIELDS)[number];
const MAX_FILTER_LENGTH = 200;
const MODEL_ROW_LIMIT = 50;
const OPTION_LIMIT = 500;

export interface UsageCounts {
  requests: number;
  reported: number;
  read: number | null;
  write: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  total: number | null;
}

export interface UsageModelRow extends UsageCounts {
  provider: string | null;
  model: string;
}

export interface UsageSeriesPoint {
  at: string;
  read: number;
  write: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface UsageSummary {
  range: UsageRange;
  since: string;
  generatedAt: string;
  filters: { provider: string | null; model: string | null };
  totals: UsageCounts;
  models: UsageModelRow[];
  series: UsageSeriesPoint[];
  options: { providers: string[]; models: { provider: string; model: string }[] };
}

function cleanFilter(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length <= MAX_FILTER_LENGTH ? trimmed : undefined;
}

export function parseRequestFilters(params: URLSearchParams, now = Date.now()): RequestFilters {
  const range: UsageRange = params.get("range") === "24h" ? "24h" : "7d";
  return {
    range,
    provider: cleanFilter(params.get("provider")),
    model: cleanFilter(params.get("model")),
    since: new Date(now - USAGE_RANGES[range].windowMs),
  };
}

export function requestMatch(filters: RequestFilters): Document {
  return {
    createdAt: { $gte: filters.since },
    ...(filters.provider ? { provider: filters.provider } : {}),
    ...(filters.model ? { model: filters.model } : {}),
  };
}

// Null token fields are excluded from sums, and a *Known counter records whether any
// request in the group reported that field, so an unreported field stays null.
function accumulators(): Document {
  const accumulated: Document = {
    requests: { $sum: 1 },
    reported: { $sum: { $cond: [{ $eq: [{ $type: "$tokens" }, "object"] }, 1, 0] } },
  };
  for (const field of TOKEN_FIELDS) {
    const path = `$tokens.${field}`;
    const numeric = { $eq: [{ $type: path }, "number"] };
    accumulated[field] = { $sum: { $cond: [numeric, path, 0] } };
    accumulated[`${field}Known`] = { $sum: { $cond: [numeric, 1, 0] } };
  }
  return accumulated;
}

export function usagePipelines(filters: RequestFilters) {
  const match = () => ({ $match: requestMatch(filters) });
  const binHours = USAGE_RANGES[filters.range].binHours;
  return {
    totals: [match(), { $group: { _id: null, ...accumulators() } }],
    models: [
      match(),
      { $match: { model: { $type: "string" } } },
      { $group: { _id: { provider: "$provider", model: "$model" }, ...accumulators() } },
      { $addFields: { tokenSum: { $add: TOKEN_FIELDS.map((field) => ({ $ifNull: [`$${field}`, 0] })) } } },
      { $sort: { tokenSum: -1, requests: -1 } },
      { $limit: MODEL_ROW_LIMIT },
    ],
    series: [
      match(),
      { $group: { _id: { $dateTrunc: { date: "$createdAt", unit: "hour", binSize: binHours } }, ...accumulators() } },
      { $sort: { _id: 1 } },
    ],
    options: [
      { $match: { createdAt: { $gte: filters.since }, model: { $type: "string" }, provider: { $type: "string" } } },
      { $group: { _id: { provider: "$provider", model: "$model" } } },
      { $sort: { "_id.provider": 1, "_id.model": 1 } },
      { $limit: OPTION_LIMIT },
    ],
  };
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function shapeCounts(row: Document | undefined): UsageCounts {
  const requests = numberOf(row?.requests);
  const reported = numberOf(row?.reported);
  const counts = {} as Record<TokenField, number | null>;
  for (const field of TOKEN_FIELDS) {
    counts[field] = numberOf(row?.[`${field}Known`]) > 0 ? numberOf(row?.[field]) : null;
  }
  const hasAny = TOKEN_FIELDS.some((field) => counts[field] !== null);
  const total = TOKEN_FIELDS.reduce((sum, field) => sum + (counts[field] ?? 0), 0);
  return { requests, reported, ...counts, total: hasAny ? total : null };
}

export async function readUsageSummary(db: Db, filters: RequestFilters, now = new Date()): Promise<UsageSummary> {
  const requests = db.collection("requests");
  const pipelines = usagePipelines(filters);
  const [totals, models, series, pairs] = await Promise.all([
    requests.aggregate(pipelines.totals).toArray(),
    requests.aggregate(pipelines.models).toArray(),
    requests.aggregate(pipelines.series).toArray(),
    requests.aggregate(pipelines.options).toArray(),
  ]);

  const optionPairs = pairs.map((pair) => ({ provider: String(pair._id.provider), model: String(pair._id.model) }));
  return {
    range: filters.range,
    since: filters.since.toISOString(),
    generatedAt: now.toISOString(),
    filters: { provider: filters.provider ?? null, model: filters.model ?? null },
    totals: shapeCounts(totals[0]),
    models: models.map((row) => ({
      provider: row._id.provider == null ? null : String(row._id.provider),
      model: String(row._id.model),
      ...shapeCounts(row),
    })),
    series: series.map((row) => {
      const counts = shapeCounts(row);
      return {
        at: new Date(row._id).toISOString(),
        read: counts.read ?? 0,
        write: counts.write ?? 0,
        cacheRead: counts.cacheRead ?? 0,
        cacheWrite: counts.cacheWrite ?? 0,
      };
    }),
    options: {
      providers: [...new Set(optionPairs.map((pair) => pair.provider))].sort(),
      models: optionPairs,
    },
  };
}
