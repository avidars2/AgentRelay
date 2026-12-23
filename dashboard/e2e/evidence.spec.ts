import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { open, sizeName, sizes, variations } from "./support/cells";
import { evidenceFolder, shot } from "./support/evidence";

const names = { A: "Command Center", B: "Workspace", C: "Mission Control", D: "Catch-up" };
const rows = [["Normal day", "normal-day"], ["Laptop offline", "laptop-offline"]] as const;

// Joins pictures that the checks have just taken. It draws nothing of its own but the titles.
test("contact sheet of the four designs", async ({ page }) => {
  await page.setViewportSize({ width: 2640, height: 1000 });
  const parts: string[] = [];
  for (const [title, scenario] of rows) {
    parts.push(`<h2>${title}</h2><div>`);
    for (const design of variations) {
      const file = await readFile(`${evidenceFolder}overview-${design}-${scenario}-1280x800.png`);
      parts.push(`<figure><figcaption>${design} · ${names[design]}</figcaption>
        <img src="data:image/png;base64,${file.toString("base64")}"></figure>`);
    }
    parts.push("</div>");
  }
  await page.setContent(`<style>
    body { margin: 0; padding: 24px; background: #fff; color: #111; font: 18px system-ui; }
    h1, h2 { margin: 0 0 12px; font-size: 24px; } h2 { margin-top: 24px; font-size: 20px; }
    div { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; } figure { margin: 0; }
    figcaption { margin-bottom: 4px; font-weight: 600; } img { display: block; width: 100%; border: 1px solid #999; }
  </style><h1>Overview of the four designs, synthetic preview, 1280 x 800</h1>${parts.join("")}`);
  await expect.poll(() => page.locator("img").evaluateAll(all =>
    all.every(item => (item as HTMLImageElement).naturalWidth === 1280))).toBe(true);
  await page.screenshot({ path: `${evidenceFolder}contact-sheet.png`, fullPage: true });
});

// One picture of each recorded failure, for the owner of the component.
test("recorded failure R1, the hint in the search field of Tasks", async ({ page }) => {
  await open(page, "B", "Tasks", "Normal day");
  await page.locator(".task-filters").screenshot({ path: `${evidenceFolder}failure-R1-B-normal-day-1280x800.png` });
});
test("recorded failure R2, the credit of the map library", async ({ page }) => {
  await open(page, "C", "Overview", "Normal day");
  const box = (await page.locator(".react-flow__attribution").boundingBox())!;
  await page.screenshot({ path: `${evidenceFolder}failure-R2-C-normal-day-1280x800.png`,
    clip: { x: box.x - 240, y: box.y - 100, width: 240 + box.width, height: 100 + box.height } });
});
for (const size of sizes) test(`recorded failure R3, a notice over a control, ${sizeName(size)}`, async ({ page }) => {
  await page.setViewportSize(size);
  await open(page, "B", "Machines", "Normal day");
  await page.getByRole("button", { name: "Revoke the session of Iris" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke session" }).click();
  await expect(page.locator(".notice")).toBeVisible();
  await page.getByRole("main").evaluate(item => item.scrollTo(0, item.scrollHeight));
  await shot(page, `failure-R3-B-normal-day-${sizeName(size)}`);
});
