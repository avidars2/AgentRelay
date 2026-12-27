import { defineConfig } from "@playwright/test";
import path from "./path.config";

// The attack run in Chromium: the real page, service and relay of path.config.ts, with a relay between
// them that reads and changes what passes. Needs both builds first, as there:
//
//   cd dashboard && npx playwright test -c e2e/attack.config.ts
export default defineConfig(path, { testMatch: "attack.live.ts", outputDir: "../../ignored/ar11/browser-attack", timeout: 240_000 });
