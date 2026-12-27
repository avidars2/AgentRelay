import { expect, test, type Page } from "@playwright/test";
import { broken, contrast, covered, cut, dots, inside, low, walk, wide } from "./support/audit";
import { goTo, larger, longest, needsYou, open, openNeedsYou, ready, scenarios, sections, sizeName, sizes, slug, variations, watch, type Scenario, type Section, type Variation } from "./support/cells";
import { record, shot } from "./support/evidence";

// A selection, so that the files stay small. README.md of the evidence names it.
const large: Scenario[] = ["Normal day", "Laptop offline"];
const pictured: Section[] = ["Agents", "Tasks", "Approvals"];
// Design B also has to be pictured with blocked work. Here every task that needs attention is blocked, and all are in sight.
const blocked: Scenario = "Quota exhausted";

// What holds for each section, whatever the size and whoever looks at it.
async function everySection(page: Page, design: Variation, scenario: Scenario) {
  let stops = 0, texts = 0, lowest = Infinity;
  for (const section of sections) await test.step(section, async () => {
    if (section !== "Overview") await goTo(page, section);
    await ready(page, design, section, scenario);
    // A section that failed to draw keeps its name but shows the text of its boundary.
    await expect(page.getByText("failed to draw")).toHaveCount(0);
    expect.soft(await wide(page), "the page or the section scrolls sideways").toBeLessThanOrEqual(0);
    expect(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
    await inside(page, "Freeze all");
    expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
    if (page.viewportSize()!.width <= 768) {
      expect.soft(await low(page), "too low for a finger").toEqual([]);
      expect.soft(await dots(page), "a button or a state ends in dots").toEqual([]);
      expect.soft(await broken(page), "a word is broken").toEqual([]);
    }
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
  return { stops, texts, lowest };
}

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
    const { stops, texts, lowest } = await everySection(page, design, scenario);
    expect(seen).toEqual({ problems: [], outside: [] });
    test.info().annotations.push({ type: "browser", description: `Chromium ${browser.version()}` });
    record("cell", { design, scenario, size: sizeName(size), texts, lowest, stops });
  });
}

// The same page in a remote browser. It has other words, controls that are off with a reason, and the
// count of waiting messages. The evidence is about the page at the machine, so these cells write none.
for (const design of variations) for (const scenario of scenarios) for (const role of ["remote", "stricter"] as const) {
  // What the stricter view leaves out is the same in every scenario.
  if (role === "stricter" && scenario !== "Normal day") continue;
  test(`${design} · ${scenario} · in a remote browser${role === "stricter" ? " with the stricter view" : ""}`, { tag: role === "remote" && scenario === "Normal day" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Overview", scenario, role);
    await everySection(page, design, scenario);
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

// The page on a phone, at the machine and from afar. 768 is the last width of the phone's layout, and the two sizes
// between it and 1280 have no other test. These cells write no evidence either.
const narrow = [...[360, 390].map(width => ({ width, shown: scenarios as readonly Scenario[] })),
  ...[430, 768, 1024, 1100].map(width => ({ width, shown: ["Normal day", "Completed"] as readonly Scenario[] }))];
for (const { width, shown } of narrow) for (const design of variations) for (const role of ["remote", "machine"] as const) for (const scenario of shown) {
  test(`${design} · ${scenario} · ${width} · ${role}`, { tag: width === 390 && role === "remote" && scenario === "Normal day" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize({ width, height: 844 });
    await open(page, design, "Overview", scenario, role);
    await everySection(page, design, scenario);
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

// The view "Needs you" on a phone. Only a remote browser has it, so there is no cell at the machine. compact.spec.ts has one that
// says so, and what the view does. The names are the longest that the product takes, so words are broken here.
const phone: { design: Variation; scenario: Scenario; width: number; height: number; role: "remote" | "stricter"; large?: true }[] = [
  ...[360, 390, 430].flatMap(width => scenarios.map(scenario => ({ design: "B", scenario, width, height: 844, role: "remote" }) as const)),
  ...variations.flatMap(design => (["Overnight", "Approvals pending"] as const).map(scenario => ({ design, scenario, width: 390, height: 664, role: "stricter" }) as const)),
  ...(["A", "D"] as const).flatMap(design => (["Conflicting instructions", "Approvals pending"] as const).map(scenario => ({ design, scenario, width: 360, height: 560, role: "remote", large: true }) as const))
];
for (const { design, scenario, width, height, role, large } of phone) {
  test(`${design} · ${scenario} · Needs you · ${width}x${height} · ${role}${large ? " · letters twice as large" : ""}`, { tag: width === 390 && role === "remote" && scenario === "Normal day" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page), replaced = await longest(page);
    await page.setViewportSize({ width, height });
    await openNeedsYou(page, design, scenario, role);
    if (large) await larger(page);
    await expect(page.getByText("failed to draw")).toHaveCount(0);
    for (const end of [false, true]) {
      await needsYou(page).evaluate((item, end) => { item.scrollTop = end ? item.scrollHeight : 0; }, end);
      await inside(page, "Freeze all");
    }
    expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
    expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
    expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
    expect.soft(await low(page), "too low for a finger").toEqual([]);
    expect.soft(await dots(page), "a button or a state ends in dots").toEqual([]);
    expect.soft((await contrast(page)).failing, "text below WCAG AA").toEqual([]);
    const keyboard = await walk(page);
    expect.soft(keyboard.stops, "Tab stops").toBeGreaterThan(sections.length);
    expect.soft({ missed: keyboard.missed, hidden: keyboard.hidden, unmarked: keyboard.unmarked }, "the keyboard").toEqual({ missed: [], hidden: [], unmarked: [] });
    replaced();
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}
