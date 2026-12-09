import { describe, expect, it } from "vitest";
import { translateMyMemory } from "@/lib/providers/mymemory-translate";

/**
 * Calls the real MyMemory API without a key or contact email. Set FREEROUTER_LIVE_MYMEMORY=1 to run it;
 * the default suite skips it. Each run spends about 560 of the caller IP's 5,000 free characters a day.
 */
describe.skipIf(process.env.FREEROUTER_LIVE_MYMEMORY !== "1")("MyMemory live keyless translation", () => {
  it("translates a short English sentence into French", async () => {
    const result = await translateMyMemory({ text: "Hello world", source: "en", target: "fr", signal: AbortSignal.timeout(30_000) });
    expect(result.text.toLowerCase()).toContain("bonjour");
    expect(result.match).not.toBeNull();
    expect(result.characters).toBe(11);
  }, 40_000);

  it("accepts regional codes and 500 code points of multi-byte text", async () => {
    expect((await translateMyMemory({ text: "Good morning", source: "en-GB", target: "pt-BR", signal: AbortSignal.timeout(30_000) })).text.toLowerCase()).toContain("bom dia");
    const emoji = await translateMyMemory({ text: "😀".repeat(500), source: "en", target: "fr", signal: AbortSignal.timeout(30_000) });
    expect(emoji.characters).toBe(500);
  }, 70_000);

  it("refuses an unknown language and text over 500 characters with 400", async () => {
    await expect(translateMyMemory({ text: "Hello", source: "en", target: "xx", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ status: 400, code: "invalid_language", options: { param: "target" } });
    await expect(translateMyMemory({ text: "a".repeat(501), source: "en", target: "fr", signal: AbortSignal.timeout(30_000) })).rejects.toMatchObject({ status: 400, code: "input_too_large" });
  }, 70_000);
});
