"use client";

import { useEffect, useRef, useState } from "react";
import { browserStorage, readStored, writeStored } from "@/lib/ui-state";

/**
 * State that survives a reload. The first render always uses `fallback`, so server and client markup match; the stored
 * value is applied in an effect right after mount, and nothing is written until it has been read, so the fallback can
 * never overwrite what the user chose.
 */
export function usePersistentState<T>(key: string, fallback: T, parse: (raw: unknown) => T | null, serialize: (value: T) => string): [T, (next: T | ((current: T) => T)) => void] {
  const [value, setValue] = useState<T>(fallback);
  const loaded = useRef(false);
  const latest = useRef({ parse, serialize });
  latest.current = { parse, serialize };

  useEffect(() => {
    const stored = readStored(browserStorage(), key, latest.current.parse);
    if (stored !== null) setValue(stored);
    loaded.current = true;
  }, [key]);

  useEffect(() => {
    if (loaded.current) writeStored(browserStorage(), key, latest.current.serialize(value));
  }, [key, value]);

  return [value, setValue];
}
