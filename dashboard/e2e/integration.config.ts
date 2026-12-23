import { defineConfig } from "@playwright/test";

// The live page on the composed service. Separate from npm run e2e, because it
// needs the root build and the dashboard build first:
//
//   npm run build && npm --prefix dashboard run build
//   cd dashboard && npx playwright test -c e2e/integration.config.ts
//
// Every test starts its own service on one loopback port, so one at a time.
export default defineConfig({
  testDir: ".",
  testMatch: "integration.live.ts",
  outputDir: "../../ignored/ar4/browser-live",
  workers: 1,
  // Some macOS shells do not let the browser start its GPU process, and then it
  // ends itself. Nothing here depends on drawing with one.
  use: { viewport: { width: 1280, height: 800 }, launchOptions: { args: ["--in-process-gpu"] } }
});
