// Run against a real MongoDB, since the aggregation pipelines use operators a fake collection cannot check:
//   MONGO_TEST_URI=mongodb://127.0.0.1:27017 npx vitest run --config vitest.integration.config.ts tests/integration/usage-mongo.test.ts
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseRequestFilters, readUsageSummary } from "@/lib/usage/summary";

const URI = process.env.MONGO_TEST_URI;
const HOUR = 3_600_000;
const now = Date.now();

describe.skipIf(!URI)("usage pipelines against MongoDB", () => {
  let client: MongoClient;
  const dbName = `freerouter_usage_${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    client = new MongoClient(URI!, { serverSelectionTimeoutMS: 5000 });
    await client.connect();
    await client.db(dbName).collection("requests").insertMany([
      { requestId: "a1", provider: "nvidia", model: "nvidia/a", status: "completed", createdAt: new Date(now - 1 * HOUR), tokens: { read: 10, write: 4, cacheRead: null, cacheWrite: null } },
      { requestId: "a2", provider: "nvidia", model: "nvidia/a", status: "completed", createdAt: new Date(now - 2 * HOUR), tokens: { read: 20, write: 6, cacheRead: 50, cacheWrite: 0 } },
      { requestId: "g1", provider: "google", model: "g", status: "completed", createdAt: new Date(now - 3 * HOUR), tokens: null },
      { requestId: "g2", provider: "google", model: "g", status: "completed", createdAt: new Date(now - 4 * HOUR) },
      { requestId: "old", provider: "openrouter", model: "o", status: "completed", createdAt: new Date(now - 10 * 86_400_000), tokens: { read: 100, write: 0, cacheRead: null, cacheWrite: null } },
      { requestId: "f1", status: "failed", createdAt: new Date(now - 30 * 60_000) },
    ]);
  });

  afterAll(async () => {
    await client?.db(dbName).dropDatabase();
    await client?.close();
  });

  it("shapes totals, models, options and series from the seeded records", async () => {
    const summary = await readUsageSummary(client.db(dbName), parseRequestFilters(new URLSearchParams("range=7d"), now), new Date(now));
    expect(summary.totals).toEqual({ requests: 5, reported: 2, read: 30, write: 10, cacheRead: 50, cacheWrite: 0, total: 90 });
    expect(summary.models.map((model) => model.model)).toEqual(["nvidia/a", "g"]);
    expect(summary.models[0]).toMatchObject({ provider: "nvidia", requests: 2, reported: 2, read: 30, write: 10, cacheRead: 50, cacheWrite: 0, total: 90 });
    expect(summary.models[1]).toMatchObject({ provider: "google", requests: 2, reported: 0, read: null, write: null, cacheRead: null, cacheWrite: null, total: null });
    expect(summary.options).toEqual({ providers: ["google", "nvidia"], models: [{ provider: "google", model: "g" }, { provider: "nvidia", model: "nvidia/a" }] });
    expect(summary.series.reduce((sum, point) => sum + point.read + point.write + point.cacheRead + point.cacheWrite, 0)).toBe(90);
  });

  it("applies provider and model filters to totals", async () => {
    const byProvider = await readUsageSummary(client.db(dbName), parseRequestFilters(new URLSearchParams("range=24h&provider=google"), now), new Date(now));
    expect(byProvider.totals).toMatchObject({ requests: 2, reported: 0, total: null });
    const byModel = await readUsageSummary(client.db(dbName), parseRequestFilters(new URLSearchParams("range=24h&model=nvidia%2Fa"), now), new Date(now));
    expect(byModel.totals).toMatchObject({ requests: 2, reported: 2, total: 90 });
  });
});
