import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: false,
    include: ["src/**/*.spec.tsx", "src/**/*.spec.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
      // Pages/hooks/components are verified via the Playwright E2E suite (apps/web/e2e/), not
      // component unit tests — coverage here is scoped to plain-function logic in src/lib where
      // unit tests actually live, so the threshold means something rather than being gamed to a
      // near-zero global number.
      include: ["src/lib/**/*.ts"],
      exclude: ["src/lib/axios.ts", "src/lib/auth-store.ts", "src/lib/env.ts", "src/lib/query-client.ts"],
      // Re-baselined for vitest 5 (was 90/75/90/90): its v8 coverage counts untested files under
      // `include` and more branch kinds, so the same suite measures 83/74/78/85 where vitest 2 said
      // 94/96/93/94. Floors sit just below the new numbers to keep catching regressions.
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 75,
        lines: 80,
      },
    },
  },
});
