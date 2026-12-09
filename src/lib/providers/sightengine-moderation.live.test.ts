import { describe, expect, it } from "vitest";
import { checkSightengineText, probeSightengineCredential } from "@/lib/providers/sightengine-moderation";

/**
 * Calls the real Sightengine text API with the first .env slot. Run with
 * FREEROUTER_LIVE_SIGHTENGINE=1 node --env-file=.env ./node_modules/.bin/vitest run <this file>.
 * Each moderation call spends one operation of the free plan's 2,000 a month.
 */
const USER = process.env.SIGHTENGINE_API_USER_1;
const SECRET = process.env.SIGHTENGINE_API_KEY_1;
const enabled = process.env.FREEROUTER_LIVE_SIGHTENGINE === "1" && Boolean(USER && SECRET);

describe.skipIf(!enabled)("Sightengine live rule-based text moderation", () => {
  it("accepts the stored API user and secret through the empty-text probe", async () => {
    await expect(probeSightengineCredential(USER!, SECRET!)).resolves.toMatchObject({ ok: true, status: 200 });
  }, 30_000);

  it("flags profanity with its category, intensity and character positions", async () => {
    const result = await checkSightengineText({ text: "You are a stupid idiot.", lang: "en", apiUser: USER!, apiSecret: SECRET!, signal: AbortSignal.timeout(30_000) });
    expect(result.matches.profanity.length).toBeGreaterThan(0);
    expect(result.matches.profanity[0]).toMatchObject({ type: expect.any(String), start: expect.any(Number), end: expect.any(Number) });
    expect(result.operations).toBe(1);
  }, 40_000);

  it("leaves an ordinary sentence unflagged", async () => {
    const result = await checkSightengineText({ text: "The train leaves the station at nine.", lang: "en", apiUser: USER!, apiSecret: SECRET!, signal: AbortSignal.timeout(30_000) });
    const hits = Object.values(result.matches).flat();
    expect(hits).toEqual([]);
  }, 40_000);

  it("rejects a wrong secret as a credentials error without counting an operation", async () => {
    await expect(checkSightengineText({ text: "hello", lang: "en", apiUser: USER!, apiSecret: "not-the-secret", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ status: 401, code: "invalid_credentials" });
  }, 40_000);
});
