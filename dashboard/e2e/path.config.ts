import { defineConfig } from "@playwright/test";

// The whole path of remote access in Chromium: the page at the machine, the real service, the real
// relay as a process, and a second browser with a virtual passkey. Needs both builds first:
//
//   npm run build && npm --prefix dashboard run build
//   cd dashboard && npx playwright test -c e2e/path.config.ts
//
// Everything is on loopback with free ports, in a practice workspace of its own for each test.
export default defineConfig({
  testDir: ".",
  testMatch: ["path.live.ts", "path-designs.live.ts"],
  outputDir: "../../ignored/ar11/browser-path",
  forbidOnly: true,
  timeout: 120_000,
  // Each test runs two programs and has to be in time for what they wait for.
  workers: 2,
  fullyParallel: true,
  reporter: "list",
  // See e2e/support/config.ts about the GPU process.
  use: { viewport: { width: 1280, height: 800 }, timezoneId: "UTC", locale: "en-GB", launchOptions: { args: ["--in-process-gpu"] } }
});
