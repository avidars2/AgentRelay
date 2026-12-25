import { expect, test, type Page } from "@playwright/test";
import { contrast } from "./support/audit";
import { goTo, open, sections, sizeName, sizes, variations } from "./support/cells";
import { record, shot } from "./support/evidence";

// Presentation failures that this matrix found and that were fixed after it. README.md of the evidence tells their history.
for (const design of variations) test(`R1 · the search hint of Tasks can be read in ${design}`, { tag: "@smoke" }, async ({ page }) => {
  await open(page, design, "Tasks", "Normal day");
  const hint = "Title, instruction or name", { named } = await contrast(page, [hint]);
  expect(named).toHaveLength(1);
  expect(named[0]!.ratio).toBeGreaterThanOrEqual(4.5);
  record("finding", { id: "R1", design, size: "1280x800", what: "contrast of the search hint", value: `${named[0]!.ratio}:1` });
  await shot(page, `fixed-R1-${design}-normal-day`, (await page.locator(".task-filters").boundingBox())!);
});

test("R2 · the credit of the map library can be read", { tag: "@smoke" }, async ({ page }) => {
  await open(page, "C", "Overview", "Normal day");
  const { named } = await contrast(page, ["React Flow"]);
  expect(named).toHaveLength(1);
  expect(named[0]!.ratio).toBeGreaterThanOrEqual(4.5);
  record("finding", { id: "R2", design: "C", size: "1280x800", what: "contrast of the credit", value: `${named[0]!.ratio}:1` });
  const box = (await page.locator(".react-flow__attribution").boundingBox())!;
  await shot(page, "fixed-R2-C-normal-day", { x: box.x - 240, y: box.y - 100, width: 240 + box.width, height: 100 + box.height });
});

// Controls of the section that no scroll position frees from a notice, not even from its edge.
const covered = (page: Page) => page.getByRole("main").evaluate(main =>
  [...main.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex='0']")].filter(item => {
    if (!item.checkVisibility({ visibilityProperty: true }) || item.getBoundingClientRect().width < 3) return false;
    return (["nearest", "center", "start"] as const).every(block => {
      item.scrollIntoView({ block, inline: "nearest" });
      const own = item.getBoundingClientRect();
      return [...document.querySelectorAll(".notice")].some(notice => {
        const box = notice.getBoundingClientRect();
        return own.right > box.left && own.left < box.right && own.bottom > box.top && own.top < box.bottom;
      });
    });
  }).map(item => item.getAttribute("aria-label") ?? item.textContent ?? item.tagName));

async function revoke(page: Page) {
  await page.getByRole("button", { name: "Revoke the working session of Iris" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke working session" }).click();
}
// The larger size is checked in the same way, but not pictured.
const pictured = (design: string, width: number) => design === "B" && width === 1280;
const end = (page: Page) => page.getByRole("main").evaluate(item => item.scrollTo(0, item.scrollHeight));

for (const size of sizes) for (const design of variations) test.describe(`${design} at ${sizeName(size)}`, () => {
  test.use({ viewport: size });

  test("R3 · a notice that stays covers no control in any section", { tag: "@smoke" }, async ({ page }) => {
    await open(page, design, "Machines", "Normal day");
    await page.getByRole("button", { name: "Simulate" }).click();
    await page.getByRole("menuitem", { name: "Lose the reply to my next action" }).click();
    await revoke(page);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".notice")).toContainText("No answer. It may have happened.");
    await end(page);
    if (pictured(design, size.width)) await shot(page, `fixed-R3-B-staying-${sizeName(size)}`);
    for (const section of sections) {
      await goTo(page, section);
      expect.soft(await covered(page), section).toEqual([]);
    }
    await expect(page.locator(".notice")).toBeVisible();
    record("finding", { id: "R3", design, size: sizeName(size), what: "controls under a notice that stays, all sections", value: 0 });
  });

  test("R3 · a confirmation leaves by itself, and then every control is free", { tag: size.width === 1280 ? "@smoke" : [] }, async ({ page }) => {
    await open(page, design, "Machines", "Normal day");
    await revoke(page);
    await expect(page.locator(".notice[data-tone=ok]")).toBeVisible();
    await end(page);
    if (pictured(design, size.width)) await shot(page, `fixed-R3-B-confirmation-${sizeName(size)}`);
    // It takes no room on purpose, so until then it can lie over the last controls.
    const under = await covered(page);
    // Only these two, which go to Agents. A larger number is a new failure.
    expect(under.filter(name => !/^Grant a working session in Agents to client-/.test(name))).toEqual([]);
    expect(under.length).toBeLessThanOrEqual(2);
    await end(page);
    let taken = 0;
    for (const name of under) {
      const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (!await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest(".notice"), [x, y])) continue;
      taken++;
      await page.mouse.click(x, y);
      // The notice takes the click. The button does not get it, and nothing else happens.
      await expect(page.getByRole("main", { name: "Machines", exact: true })).toBeVisible();
      await expect(page.locator(".notice[data-tone=ok]")).toBeVisible();
    }
    await expect(page.locator(".notice")).toHaveCount(0, { timeout: 7000 });
    expect(await covered(page)).toEqual([]);
    record("finding", { id: "R3", design, size: sizeName(size), what: "“Grant a working session” buttons of Machines under a confirmation, for 6 seconds at most",
      value: under.length ? `${under.length}, ${taken} of them with the middle` : 0 });
  });
});
