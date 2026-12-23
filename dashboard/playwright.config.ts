import { defineConfig } from "@playwright/test";

// Another port keeps a preview that is already running untouched.
const port = Number(process.env.DASHBOARD_E2E_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw Error("DASHBOARD_E2E_PORT must be a port from 1024 to 65535.");
// Set to 1, a run also writes the files under docs/ar4/evidence.
const evidence = process.env.DASHBOARD_EVIDENCE === "1";
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "e2e",
  outputDir: "../ignored/ar4/browser",
  fullyParallel: true,
  forbidOnly: true,
  timeout: 120_000,
  reporter: evidence ? [["list"], ["./e2e/support/reporter.ts"]] : "list",
  use: {
    baseURL: url, viewport: { width: 1280, height: 800 },
    // Fixed, so the same revision gives the same pictures everywhere.
    timezoneId: "UTC", locale: "en-GB",
    // On some Macs the separate GPU process of headless Chromium crashes again and again. This only moves it.
    launchOptions: { args: ["--in-process-gpu"] }
  },
  projects: [
    { name: "checks", testIgnore: "evidence.spec.ts" },
    // Needs the pictures of the checks. Left out otherwise, so an ordinary run changes no tracked file and skips nothing.
    ...evidence ? [{ name: "evidence", testMatch: "evidence.spec.ts", dependencies: ["checks"] }] : []
  ],
  // The same server as "npm run preview", on the chosen port.
  webServer: { command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`, url, reuseExistingServer: false }
});
