import { test, type Page, type PageScreenshotOptions } from "@playwright/test";
import { fileURLToPath } from "node:url";

export const evidenceFolder = fileURLToPath(new URL("../../../docs/ar4/evidence/", import.meta.url));
export const collecting = process.env.DASHBOARD_EVIDENCE === "1";

// Takes a picture only in a run that renews the evidence.
export async function shot(page: Page, name: string, clip?: PageScreenshotOptions["clip"]) {
  if (!collecting) return;
  // The pointer would leave a control in its hover colours.
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${evidenceFolder}${name}.png`, animations: "disabled", caret: "hide", clip });
}

// Hands a measured result to the reporter, which writes the tables of results.md.
export function record(type: "cell" | "controls" | "focus" | "finding", result: object) {
  test.info().annotations.push({ type, description: JSON.stringify(result) });
}
