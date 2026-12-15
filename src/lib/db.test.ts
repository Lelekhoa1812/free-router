import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  createIndex: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: { mongoUri: "mongodb://localhost:27017", mongoDb: "freerouter" } }));
vi.mock("mongodb", () => ({
  MongoClient: class MockMongoClient {
    connect = mocks.connect;
  },
}));

import { getDb } from "./db";

describe("MongoDB connection caching", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis._freeRouterMongo = undefined;
    globalThis._freeRouterIndexes = undefined;
    globalThis._freeRouterIndexesStarted = undefined;
  });

  it("clears the cached connection on failure so subsequent calls recover", async () => {
    const fakeDb = { collection: () => ({ createIndex: mocks.createIndex }) };
    mocks.connect
      .mockRejectedValueOnce(new Error("transient timeout"))
      .mockResolvedValue({ db: () => fakeDb });
    mocks.createIndex.mockResolvedValue("ok");

    await expect(getDb()).rejects.toThrow("transient timeout");
    expect(globalThis._freeRouterMongo).toBeUndefined();

    // Second call should succeed (index creation is fire-and-forget)
    const recovered = await getDb();
    expect(recovered).toBe(fakeDb);
  });

  it("reuses the connection pool across multiple calls", async () => {
    const fakeDb = { collection: () => ({ createIndex: mocks.createIndex }) };
    mocks.connect.mockResolvedValue({ db: () => fakeDb });
    mocks.createIndex.mockResolvedValue("ok");

    const db1 = await getDb();
    const db2 = await getDb();
    expect(db1).toBe(db2);
    expect(mocks.connect).toHaveBeenCalledTimes(1);
  });
});
