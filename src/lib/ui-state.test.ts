import { describe, expect, it } from "vitest";
import { DASHBOARD_TABS, STORAGE_KEYS, parseStringArray, parseTab, readStored, writeStored } from "@/lib/ui-state";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), data };
}
const blocked = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } };

describe("dashboard tab persistence", () => {
  it("accepts every sidebar tab and rejects anything else", () => {
    for (const tab of DASHBOARD_TABS) expect(parseTab(tab)).toBe(tab);
    for (const bad of [null, undefined, "", "overview", "Admin", 3, "Models "]) expect(parseTab(bad)).toBeNull();
  });

  it("round-trips the last tab through storage", () => {
    const storage = memory();
    expect(readStored(storage, STORAGE_KEYS.tab, parseTab)).toBeNull();
    expect(writeStored(storage, STORAGE_KEYS.tab, "Playground")).toBe(true);
    expect(readStored(storage, STORAGE_KEYS.tab, parseTab)).toBe("Playground");
  });

  it("falls back when the stored tab is stale", () => {
    expect(readStored(memory({ [STORAGE_KEYS.tab]: "Retired tab" }), STORAGE_KEYS.tab, parseTab)).toBeNull();
  });
});

describe("collapsed provider persistence", () => {
  it("parses only a JSON array of strings", () => {
    expect(parseStringArray('["apinex","google"]')).toEqual(["apinex", "google"]);
    expect(parseStringArray("[]")).toEqual([]);
    for (const bad of [null, "", "not json", "{}", "[1]", '["a",2]', '"a"']) expect(parseStringArray(bad)).toBeNull();
  });

  it("keeps an empty list distinct from nothing stored, so expanding every group is remembered", () => {
    const storage = memory();
    writeStored(storage, STORAGE_KEYS.collapsedProviders, JSON.stringify(["apinex"]));
    expect(readStored(storage, STORAGE_KEYS.collapsedProviders, parseStringArray)).toEqual(["apinex"]);
    writeStored(storage, STORAGE_KEYS.collapsedProviders, JSON.stringify([]));
    expect(readStored(storage, STORAGE_KEYS.collapsedProviders, parseStringArray)).toEqual([]);
  });
});

describe("storage failures", () => {
  it("never throw when storage is blocked, missing or full", () => {
    expect(readStored(blocked, STORAGE_KEYS.tab, parseTab)).toBeNull();
    expect(writeStored(blocked, STORAGE_KEYS.tab, "Models")).toBe(false);
    expect(readStored(null, STORAGE_KEYS.tab, parseTab)).toBeNull();
    expect(writeStored(undefined, STORAGE_KEYS.tab, "Models")).toBe(false);
  });
});
