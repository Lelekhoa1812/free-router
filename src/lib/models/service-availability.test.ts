import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ credentials: [] as any[], health: [] as any[] }));

vi.mock("@/lib/providers/credentials", () => ({ getProviderCredentials: async (provider: string) => mocks.credentials.filter((credential) => credential.provider === provider) }));
vi.mock("@/lib/db", () => ({ getDb: async () => ({ collection: () => ({ find: () => ({ toArray: async () => mocks.health }) }) }) }));
vi.mock("@/lib/models/search-catalog", async () => {
  const actual = await vi.importActual<any>("@/lib/models/search-catalog");
  return { ...actual, SEARCH_MODELS: actual.SEARCH_MODELS.map((model: any) => ({ ...model, status: "ready" })) };
});

import { availablePublicSearchModels, availablePublicTranslationModels } from "@/lib/models/service-availability";

const slot = (n: number) => ({ provider: "exa", slot: n, fingerprint: `fp${n}`, secret: "k", fields: {} });

beforeEach(() => {
  mocks.credentials = [slot(1), slot(2)];
  mocks.health = [];
});

describe("service discovery", () => {
  it("lists the keyless translation model without any slot", () => {
    expect(availablePublicTranslationModels().map((model) => model.id)).toEqual(["mymemory/translate"]);
  });

  it("lists exa/search while one slot can serve, and hides it when every slot is rejected or out of monthly credit", async () => {
    expect((await availablePublicSearchModels()).map((model) => model.id)).toEqual(["exa/search"]);
    const later = new Date(Date.now() + 86_400_000);
    mocks.health = [{ fingerprint: "fp1", authStatus: "invalid" }, { fingerprint: "fp2", cooldownUntil: later, lastErrorCode: "upstream_quota_exhausted" }];
    expect(await availablePublicSearchModels()).toEqual([]);
    mocks.health = [{ fingerprint: "fp1", authStatus: "invalid" }, { fingerprint: "fp2", cooldownUntil: new Date(Date.now() + 10_000), lastErrorCode: "rate_limit_exceeded" }];
    expect(await availablePublicSearchModels()).toHaveLength(1);
    mocks.credentials = [];
    expect(await availablePublicSearchModels()).toEqual([]);
  });

  it("lists each search model only while its own provider has a slot that can serve", async () => {
    mocks.credentials = [slot(1), { ...slot(1), provider: "tavily", fingerprint: "t1" }, { ...slot(1), provider: "firecrawl", fingerprint: "f1" }];
    expect((await availablePublicSearchModels()).map((model) => model.id).sort()).toEqual(["exa/search", "firecrawl/search", "tavily/search"]);
    mocks.health = [{ fingerprint: "t1", authStatus: "invalid" }, { fingerprint: "f1", cooldownUntil: new Date(Date.now() + 86_400_000), lastErrorCode: "upstream_quota_exhausted" }];
    expect((await availablePublicSearchModels()).map((model) => model.id)).toEqual(["exa/search"]);
    mocks.credentials = [{ ...slot(1), provider: "tavily", fingerprint: "t2" }];
    expect((await availablePublicSearchModels()).map((model) => model.id)).toEqual(["tavily/search"]);
  });
});
