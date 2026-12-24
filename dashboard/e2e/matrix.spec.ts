import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { goTo, open, ready, scenarios, sections, sizeName, sizes, slug, variations, watch, type Scenario, type Section } from "./support/cells";
import { record, shot } from "./support/evidence";

// A selection, so that the files stay small. README.md of the evidence names it.
const large: Scenario[] = ["Normal day", "Laptop offline"];
const pictured: Section[] = ["Agents", "Tasks", "Approvals"];
// Design B also has to be pictured with blocked work. Here every task that needs attention is blocked, and all are in sight.
const blocked: Scenario = "Quota exhausted";

// One cell is one design in one scenario at one size, with all eight sections.
for (const size of sizes) for (const design of variations) for (const scenario of scenarios) {
  test(`${design} · ${scenario} · ${sizeName(size)}`, { tag: scenario === "Normal day" && size.width === 1280 ? "@smoke" : [] }, async ({ page, browser }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await open(page, design, "Overview", scenario);
    // The pictures come first, because going through the lists with the keyboard selects things.
    const showsBlocked = design === "B" && scenario === blocked;
    if (size.width === 1280 || large.includes(scenario) || showsBlocked) await shot(page, `overview-${design}-${slug(scenario)}-${sizeName(size)}`);
    if (size.width === 1280 && scenario === "Normal day") for (const section of pictured) {
      await goTo(page, section);
      await shot(page, `${slug(section)}-${design}-${slug(scenario)}-${sizeName(size)}`);
    }
    if (showsBlocked) {
      await goTo(page, "Tasks");
      const attention = page.getByRole("main").getByRole("listitem").filter({ hasText: "Blocked" });
      await expect(attention).toHaveCount(2);
      for (const task of await attention.all()) await expect(task).toBeInViewport({ ratio: 1 });
      await shot(page, `tasks-${design}-${slug(scenario)}-${sizeName(size)}`);
    }
    await goTo(page, "Overview");
    let stops = 0, texts = 0, lowest = Infinity;
    for (const section of sections) await test.step(section, async () => {
      if (section !== "Overview") await goTo(page, section);
      await ready(page, design, section, scenario);
      // A section that failed to draw keeps its name but shows the text of its boundary.
      await expect(page.getByText("failed to draw")).toHaveCount(0);
      expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
      expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
      const colours = await contrast(page);
      texts += colours.measured;
      expect.soft(colours.failing, "text below WCAG AA").toEqual([]);
      if (colours.lowest) lowest = Math.min(lowest, colours.lowest.ratio);
      const keyboard = await walk(page);
      stops += keyboard.stops;
      expect.soft(keyboard.stops, "Tab stops").toBeGreaterThan(sections.length);
      expect.soft(keyboard.missed, "not reachable with the keyboard").toEqual([]);
      expect.soft(keyboard.hidden, "focus outside the window").toEqual([]);
      expect.soft(keyboard.unmarked, "focus is not visible").toEqual([]);
    });
    expect(seen).toEqual({ problems: [], outside: [] });
    test.info().annotations.push({ type: "browser", description: `Chromium ${browser.version()}` });
    record("cell", { design, scenario, size: sizeName(size), texts, lowest, stops });
  });
}
