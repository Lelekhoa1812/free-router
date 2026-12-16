import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({ 
  resolve: { alias: { "@": path.resolve(__dirname,"src") } }, 
  test: { 
    environment: "node", 
    include: ["src/**/*.test.ts"], 
    exclude: ["src/**/*.live.test.ts", "src/**/*.disabled.ts"],
  },
  // Suppress the Vite config warning about ESM in CommonJS
  define: {
    VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true'
  }
});
