import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));

import { admissionLimits, rateWindowKeys } from "./coordination";

// Behaviour against a real MongoDB (atomic leases, windows, pacing, locks,
// sign-in windows) is covered by tests/integration/coordination-mongo.test.ts.
describe("admission limits", () => {
  const scopes = ["global", "client:k1", "provider:jina:account:keyless", "binding:jina/reader:keyless"];

  it("keeps the defaults: 60/30/5/5 a minute, and 8, 3 and 1 in flight", () => {
    expect(admissionLimits(scopes)).toEqual({ rate: [60, 30, 5, 5], concurrency: [8, 3, 1] });
  });

  it("applies per-provider overrides to provider and binding scopes only", () => {
    expect(admissionLimits(scopes, { providerPerMinute: 20, bindingPerMinute: 20, providerConcurrency: 4 })).toEqual({ rate: [60, 30, 20, 20], concurrency: [8, 3, 4] });
  });

  it("limits a provider lease to one in flight even without a client scope", () => {
    expect(admissionLimits(["global", "admin:playground", "provider:x:account:1"])).toEqual({ rate: [60, 5, 5], concurrency: [8, 1] });
  });

  it("holds no global lease when the scopes leave out global", () => {
    expect(admissionLimits(["provider:sightengine:account:2", "binding:m:2"], { providerPerMinute: 60, bindingPerMinute: 60 })).toEqual({ rate: [60, 60], concurrency: [1] });
  });

  it("names one rate window per scope and minute", () => {
    const now = Date.UTC(2026, 11, 12, 1, 0, 45);
    const minute = Math.floor(now / 60_000);
    expect(rateWindowKeys(["global", "client:k1"], now)).toEqual([`fr:v1:rate:global:${minute}`, `fr:v1:rate:client:k1:${minute}`]);
    expect(rateWindowKeys(["global"], now + 15_000)).toEqual([`fr:v1:rate:global:${minute + 1}`]);
  });
});
