import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

// Set to 1, a full run also writes the files under docs/ar4/evidence.
export const evidence = process.env.DASHBOARD_EVIDENCE === "1";

// What the smoke run and the full run share.
export function config(own: PlaywrightTestConfig) {
  // Another port keeps a preview that is already running untouched.
  const port = Number(process.env.DASHBOARD_E2E_PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) throw Error("DASHBOARD_E2E_PORT must be a port from 1024 to 65535.");
  const url = `http://127.0.0.1:${port}`;
  const from = (path: string) => fileURLToPath(new URL(path, import.meta.url));
  return defineConfig({
    testDir: from(".."),
    outputDir: from("../../../ignored/ar4/browser"),
    fullyParallel: true,
    forbidOnly: true,
    timeout: 120_000,
    reporter: "list",
    use: {
      baseURL: url, viewport: { width: 1280, height: 800 },
      // Fixed, so the same revision gives the same pictures everywhere.
      timezoneId: "UTC", locale: "en-GB",
      // On some Macs the separate GPU process of headless Chromium crashes again and again. This only moves it.
      launchOptions: { args: ["--in-process-gpu"] }
    },
    // The same server as "npm run preview", on the chosen port.
    webServer: { command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`, cwd: from("../.."), url, reuseExistingServer: false }
  }, own);
}
