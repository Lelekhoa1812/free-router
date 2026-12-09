import { describe, expect, it } from "vitest";
import { parseRequestFilters, readUsageSummary, requestMatch, usagePipelines } from "./summary";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

function fakeDb(rows: { totals?: unknown[]; models?: unknown[]; series?: unknown[]; options?: unknown[] }) {
  const pick = (pipeline: any[]) => {
    if (pipeline.some((stage) => stage.$group?._id?.$dateTrunc)) return rows.series ?? [];
    if (pipeline.some((stage) => stage.$addFields)) return rows.models ?? [];
    if (pipeline.some((stage) => stage.$sort?.["_id.provider"] !== undefined)) return rows.options ?? [];
    return rows.totals ?? [];
  };
  return {
    collection: () => ({
      aggregate: (pipeline: any[]) => ({ toArray: async () => pick(pipeline) }),
    }),
  } as any;
}

describe("parseRequestFilters", () => {
  it("defaults to the 7 day window and ignores unknown ranges", () => {
    const filters = parseRequestFilters(new URLSearchParams("range=bogus"), NOW);
    expect(filters.range).toBe("7d");
    expect(filters.since.getTime()).toBe(NOW - 7 * 86_400_000);
    expect(filters.provider).toBeUndefined();
    expect(filters.model).toBeUndefined();
  });

  it("trims provider and model and drops empty or oversized values", () => {
    const filters = parseRequestFilters(new URLSearchParams(`range=24h&provider=%20nvidia%20&model=${"x".repeat(201)}`), NOW);
    expect(filters.range).toBe("24h");
    expect(filters.provider).toBe("nvidia");
    expect(filters.model).toBeUndefined();
  });
});

describe("requestMatch", () => {
  it("applies only the filters that were supplied", () => {
    const base = parseRequestFilters(new URLSearchParams(), NOW);
    expect(requestMatch(base)).toEqual({ createdAt: { $gte: base.since } });
    expect(requestMatch({ ...base, provider: "nvidia", model: "nvidia/x" })).toEqual({
      createdAt: { $gte: base.since }, provider: "nvidia", model: "nvidia/x",
    });
  });
});

describe("usagePipelines", () => {
  it("buckets the series by the range's hour size", () => {
    const hourly = usagePipelines(parseRequestFilters(new URLSearchParams("range=24h"), NOW));
    const sixHourly = usagePipelines(parseRequestFilters(new URLSearchParams("range=7d"), NOW));
    expect(JSON.stringify(hourly.series)).toContain('"binSize":1');
    expect(JSON.stringify(sixHourly.series)).toContain('"binSize":6');
  });

  it("sums only reported fields and counts how many were reported", () => {
    const totals = JSON.stringify(usagePipelines(parseRequestFilters(new URLSearchParams(), NOW)).totals);
    expect(totals).toContain("$tokens.cacheRead");
    expect(totals).toContain("cacheReadKnown");
  });
});

describe("readUsageSummary", () => {
  it("shapes totals so unreported fields stay null and totals reflect reported sums", async () => {
    const filters = parseRequestFilters(new URLSearchParams("provider=nvidia"), NOW);
    const summary = await readUsageSummary(
      fakeDb({
        totals: [{ requests: 5, reported: 3, read: 120, readKnown: 3, write: 40, writeKnown: 3, cacheRead: 0, cacheReadKnown: 0, cacheWrite: 0, cacheWriteKnown: 0 }],
      }),
      filters,
      new Date(NOW),
    );
    expect(summary.totals).toEqual({
      requests: 5, reported: 3, read: 120, write: 40, cacheRead: null, cacheWrite: null, total: 160,
    });
    expect(summary.filters).toEqual({ provider: "nvidia", model: null });
  });

  it("returns a null total when no request reported tokens", async () => {
    const summary = await readUsageSummary(
      fakeDb({ totals: [{ requests: 2, reported: 0, read: 0, readKnown: 0, write: 0, writeKnown: 0, cacheRead: 0, cacheReadKnown: 0, cacheWrite: 0, cacheWriteKnown: 0 }] }),
      parseRequestFilters(new URLSearchParams(), NOW),
      new Date(NOW),
    );
    expect(summary.totals.total).toBeNull();
    expect(summary.totals.read).toBeNull();
  });

  it("returns per-model rows, series points, and filter options", async () => {
    const summary = await readUsageSummary(
      fakeDb({
        models: [{ _id: { provider: "nvidia", model: "nvidia/a" }, requests: 2, reported: 2, read: 10, readKnown: 2, write: 4, writeKnown: 2, cacheRead: 0, cacheReadKnown: 0, cacheWrite: 0, cacheWriteKnown: 0 }],
        series: [{ _id: new Date("2026-12-09T06:00:00.000Z"), requests: 1, reported: 1, read: 10, readKnown: 1, write: 4, writeKnown: 1, cacheRead: 0, cacheReadKnown: 0, cacheWrite: 0, cacheWriteKnown: 0 }],
        options: [{ _id: { provider: "nvidia", model: "nvidia/a" } }, { _id: { provider: "google", model: "gemini" } }],
      }),
      parseRequestFilters(new URLSearchParams("range=24h"), NOW),
      new Date(NOW),
    );
    expect(summary.models[0]).toMatchObject({ provider: "nvidia", model: "nvidia/a", read: 10, write: 4, cacheRead: null, total: 14 });
    expect(summary.series).toEqual([{ at: "2026-12-09T06:00:00.000Z", read: 10, write: 4, cacheRead: 0, cacheWrite: 0 }]);
    expect(summary.options.providers).toEqual(["google", "nvidia"]);
    expect(summary.options.models).toHaveLength(2);
  });
});
