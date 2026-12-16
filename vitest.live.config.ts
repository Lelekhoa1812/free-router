import { defineConfig } from "vitest/config";
import path from "node:path";

/** Opt-in live tests (src/**\/*.live.test.ts). Each file checks its own FREEROUTER_LIVE_* flag and skips otherwise. */
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["src/**/*.live.test.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 30_000,
  },
});
