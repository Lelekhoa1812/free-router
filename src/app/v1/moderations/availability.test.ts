import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authenticateClient: vi.fn() }));
vi.mock("@/lib/auth/client", () => ({ authenticateClient: mocks.authenticateClient }));

import { POST } from "./route";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";

describe("moderation model gate", () => {
  it("does not expose the model while it is not ready", async () => {
    const model = MODERATION_MODEL_BY_ID.get("sightengine/text-rules")!;
    expect(model.status).toBe("ready");
    model.status = "unavailable";
    try {
    mocks.authenticateClient.mockResolvedValue({ key: { _id: { toString: () => "client-1" } } });
    const response = await POST(new Request("https://freerouter.test/v1/moderations", { method: "POST", headers: { authorization: "Bearer sk-fr-test", "content-type": "application/json" }, body: JSON.stringify({ input: "x" }) }));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "model_not_found" } });
    } finally {
      model.status = "ready";
    }
  });
});
