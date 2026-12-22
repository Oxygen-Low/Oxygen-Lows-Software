import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import os from "node:os";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./client"),
      "@shared": path.resolve(import.meta.dirname, "./shared"),
    },
  },
  test: {
    testTimeout: 15000,
    css: false,
    pool: "threads",
    isolate: true,
    setupFiles: ["./vitest.setup.ts"],
    env: {
      // Keep crawler/webmaster tests away from the real Data/ directory.
      OXYLOW_CRAWLER_DATA_DIR: path.join(
        os.tmpdir(),
        "oxylow-crawler-tests",
        String(process.pid),
      ),
    },
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.agents/**",
      "**/.git/**",
      "**/Android/**",
      "**/uploads/**",
      "**/OS/**",
    ],
  },
});
