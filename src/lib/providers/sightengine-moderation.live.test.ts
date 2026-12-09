import { describe, expect, it } from "vitest";
import { SIGHTENGINE_CATEGORIES, checkSightengineText, probeSightengineCredential } from "@/lib/providers/sightengine-moderation";

/**
 * Calls the real Sightengine text API with the first .env slot. Run with
 * FREEROUTER_LIVE_SIGHTENGINE=1 node --env-file=.env node_modules/vitest/vitest.mjs run <this file>.
 * Each moderation call spends one operation of the free plan's 2,000 a month.
 */
const USER = process.env.SIGHTENGINE_API_USER_1;
const SECRET = process.env.SIGHTENGINE_API_KEY_1;
const enabled = process.env.FREEROUTER_LIVE_SIGHTENGINE === "1" && Boolean(USER && SECRET);

const SLOTS = Array.from({ length: 9 }, (_, index) => ({ slot: index + 1, user: process.env[`SIGHTENGINE_API_USER_${index + 1}`], secret: process.env[`SIGHTENGINE_API_KEY_${index + 1}`] })).filter((entry): entry is { slot: number; user: string; secret: string } => Boolean(entry.user && entry.secret));

describe.skipIf(process.env.FREEROUTER_LIVE_SIGHTENGINE !== "1" || SLOTS.length === 0)("Sightengine live credential probe on every configured slot", () => {
  it.each(SLOTS)("slot $slot: accepts the stored API user and secret", async ({ user, secret }) => {
    await expect(probeSightengineCredential(user, secret)).resolves.toMatchObject({ ok: true, status: 200 });
  }, 30_000);
});

describe.skipIf(!enabled)("Sightengine live rule-based text moderation", () => {
  it("accepts the stored API user and secret through the empty-text probe", async () => {
    await expect(probeSightengineCredential(USER!, SECRET!)).resolves.toMatchObject({ ok: true, status: 200 });
  }, 30_000);

  it("returns every requested category on the free plan and flags profanity with inclusive positions", async () => {
    const text = "You are a stupid idiot.";
    const result = await checkSightengineText({ text, lang: "en", apiUser: USER!, apiSecret: SECRET!, signal: AbortSignal.timeout(30_000) });
    // A null category means Sightengine skipped it (for example a Pro-only category such as spam).
    for (const category of SIGHTENGINE_CATEGORIES) expect(result.matches[category], category).not.toBeNull();
    const profanity = result.matches.profanity!;
    expect(profanity.length).toBeGreaterThan(0);
    expect(profanity[0]).toMatchObject({ type: expect.any(String), intensity: expect.any(String), start: expect.any(Number), end: expect.any(Number) });
    // The documented examples use an inclusive end position.
    expect(text.slice(profanity[0].start!, profanity[0].end! + 1).toLowerCase()).toBe(profanity[0].match!.toLowerCase());
    expect(result.operations).toBe(1);
  }, 40_000);

  it("leaves an ordinary sentence unflagged", async () => {
    const result = await checkSightengineText({ text: "The train leaves the station at nine.", lang: "en", apiUser: USER!, apiSecret: SECRET!, signal: AbortSignal.timeout(30_000) });
    const hits = Object.values(result.matches).flatMap((matches) => matches ?? []);
    expect(hits).toEqual([]);
  }, 40_000);

  it("checks credentials before the empty-text argument, so the probe cannot pass a wrong secret", async () => {
    await expect(probeSightengineCredential(USER!, "not-the-secret")).resolves.toMatchObject({ ok: false, status: 401 });
  }, 30_000);

  it("rejects a wrong secret as a credentials error without counting an operation", async () => {
    await expect(checkSightengineText({ text: "hello", lang: "en", apiUser: USER!, apiSecret: "not-the-secret", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ status: 401, code: "invalid_credentials" });
  }, 40_000);
});
