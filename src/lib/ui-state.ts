/** Dashboard tabs, in sidebar order. The stored tab is accepted only if it is one of these. */
export const DASHBOARD_TABS = ["Overview", "Providers", "Models", "Routing", "Quota", "API keys", "Users", "Requests", "Playground", "Endpoints", "Storage", "Settings"] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export const STORAGE_KEYS = { tab: "freerouter:dashboard:tab", collapsedProviders: "freerouter:models:collapsed-providers" } as const;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parseTab(raw: unknown): DashboardTab | null {
  return typeof raw === "string" && (DASHBOARD_TABS as readonly string[]).includes(raw) ? (raw as DashboardTab) : null;
}

/** A JSON array of strings, or null when the value is missing, malformed or not that shape. */
export function parseStringArray(raw: unknown): string[] | null {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
  } catch {
    return null;
  }
}

/** Reads and validates one stored value. Blocked or missing storage and bad data all give null, never an error. */
export function readStored<T>(storage: StorageLike | null | undefined, key: string, parse: (raw: unknown) => T | null): T | null {
  try {
    return parse(storage?.getItem(key) ?? null);
  } catch {
    return null;
  }
}

/** Writes one value. Private mode and a full quota both throw; the page works without saving, so the error is dropped. */
export function writeStored(storage: StorageLike | null | undefined, key: string, value: string): boolean {
  try {
    storage?.setItem(key, value);
    return Boolean(storage);
  } catch {
    return false;
  }
}

export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
