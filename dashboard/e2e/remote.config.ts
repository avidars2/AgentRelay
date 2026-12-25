import { defineConfig } from "@playwright/test";

// The built page as a relay serves it, against a double of relay and service on loopback.
// Separate from npm run e2e, because it needs the dashboard build first:
//
//   npm --prefix dashboard run build
//   cd dashboard && npx playwright test -c e2e/remote.config.ts
//
// Every test has a server of its own on a free port. No other program is started.
export default defineConfig({
  testDir: ".",
  testMatch: "remote.live.ts",
  outputDir: "../../ignored/ar11/browser-remote",
  forbidOnly: true,
  reporter: "list",
  // See e2e/support/config.ts about the GPU process.
  use: { viewport: { width: 1280, height: 800 }, timezoneId: "UTC", locale: "en-GB", launchOptions: { args: ["--in-process-gpu"] } }
});
