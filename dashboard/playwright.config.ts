import { defineConfig } from "@playwright/test";

const url = "http://127.0.0.1:4173";
export default defineConfig({
  testDir: "e2e",
  outputDir: "../ignored/ar4/browser",
  use: { baseURL: url, viewport: { width: 1280, height: 800 } },
  webServer: { command: "npm run preview", url, reuseExistingServer: false }
});
