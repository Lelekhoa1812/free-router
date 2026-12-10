import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny hook runner: enough of useState, useRef and useEffect to run the real hook through mount, reload and updates.
const rt = vi.hoisted(() => {
  const state = { slots: [] as any[], effects: [] as Array<{ run: () => void; deps: any[]; prev?: any[] }>, cursor: 0, effectCursor: 0, dirty: false };
  return state;
});
vi.mock("react", () => ({
  useState: (initial: any) => {
    const i = rt.cursor++;
    if (!(i in rt.slots)) rt.slots[i] = { value: initial };
    const slot = rt.slots[i];
    return [slot.value, (next: any) => { const v = typeof next === "function" ? next(slot.value) : next; if (v !== slot.value) { slot.value = v; rt.dirty = true; } }];
  },
  useRef: (initial: any) => { const i = rt.cursor++; if (!(i in rt.slots)) rt.slots[i] = { current: initial }; return rt.slots[i]; },
  useEffect: (run: () => void, deps: any[]) => { rt.effects[rt.effectCursor++] = { run, deps, prev: rt.effects[rt.effectCursor - 1]?.deps }; },
}));

import { usePersistentState } from "@/lib/use-persistent-state";
import { STORAGE_KEYS, parseTab } from "@/lib/ui-state";

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  (globalThis as any).window = { localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } };
  return data;
}

/** Mounts the hook, then re-renders until settled, running effects whose dependencies changed (all of them on mount). */
function mount() {
  rt.slots = []; rt.effects = [];
  let seen: any[][] = [];
  let result: any;
  const render = () => {
    rt.cursor = 0; rt.effectCursor = 0; rt.effects = [];
    result = usePersistentState(STORAGE_KEYS.tab, "Overview", parseTab, (v) => v);
    return result;
  };
  const flush = (first: boolean) => {
    for (let pass = 0; pass < 5; pass++) {
      rt.dirty = false;
      render();
      rt.effects.forEach((effect, i) => {
        if (first && pass === 0 || JSON.stringify(effect.deps) !== JSON.stringify(seen[i])) effect.run();
        seen[i] = effect.deps;
      });
      if (!rt.dirty) break;
    }
    return render();
  };
  return { first: flush(true), flush: () => flush(false), set: (v: string) => { result[1](v); } };
}

beforeEach(() => { rt.slots = []; });

describe("usePersistentState", () => {
  it("starts from the fallback, then restores the stored tab after mount", () => {
    store({ [STORAGE_KEYS.tab]: "Playground" });
    const hook = mount();
    expect(hook.first[0]).toBe("Playground");
  });

  it("does not overwrite the stored tab with the fallback on mount", () => {
    const data = store({ [STORAGE_KEYS.tab]: "Models" });
    mount();
    expect(data.get(STORAGE_KEYS.tab)).toBe("Models");
  });

  it("saves a change and a later mount (a reload) restores it", () => {
    const data = store();
    const hook = mount();
    expect(hook.first[0]).toBe("Overview");
    hook.set("Requests");
    hook.flush();
    expect(data.get(STORAGE_KEYS.tab)).toBe("Requests");
    expect(mount().first[0]).toBe("Requests");
  });

  it("ignores a stale or corrupt stored value and works with storage blocked", () => {
    store({ [STORAGE_KEYS.tab]: "Gone" });
    expect(mount().first[0]).toBe("Overview");
    (globalThis as any).window = { get localStorage() { throw new Error("denied"); } };
    expect(mount().first[0]).toBe("Overview");
  });
});
