import { describe, expect, it } from "vitest";
import { MODEL_BY_ID, MODEL_CATALOG } from "./catalog";

const apinex = MODEL_CATALOG.filter((model) => model.provider === "apinex");

describe("APInex catalog", () => {
  it("lists only free/ chat models, so no row can bill the account", () => {
    expect(apinex.length).toBeGreaterThan(0);
    for (const model of apinex) expect(model.upstream).toMatch(/^free\//);
  });

  it("leaves out the Jev decision model, which is not a chat model", () => {
    expect(apinex.some((model) => model.upstream.includes("drex"))).toBe(false);
  });

  it("keeps every row unavailable until a live call succeeds", () => {
    for (const model of apinex) {
      expect(model.status).toBe("unavailable");
      expect(model.reason).toMatch(/402/);
    }
  });

  it("uses provider-qualified public IDs that resolve in the registry", () => {
    expect(MODEL_BY_ID.get("apinex/free/glm-5.3-flash")).toMatchObject({ provider: "apinex", upstream: "free/glm-5.3-flash", status: "unavailable" });
  });
});
