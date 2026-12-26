// The workspace on a phone: every page of the four designs, at the machine and from afar.
// The small run has one cell of each design:
//
//   npx playwright test -c e2e/full.config.ts e2e/widths.spec.ts
import { expect, test, type Page } from "@playwright/test";
import { cut, sideways, walk } from "./support/audit";
import { goTo, ready, scenarios, sections, slug, variations, watch, type Scenario, type Section, type Variation } from "./support/cells";

const height = 844, roles = ["remote", "machine"] as const;
const go = async (page: Page, role: typeof roles[number], design: Variation, section: Section, scenario: Scenario) => {
  await page.goto(`/${role === "remote" ? "?remote" : ""}#/${design}/${slug(section)}/${slug(scenario)}`);
  await ready(page, design, section, scenario);
};
const inside = async (page: Page, name: string) => {
  const box = (await page.locator(".shell-bar").getByRole("button", { name }).boundingBox())!, size = page.viewportSize()!;
  expect(box.x, name).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, name).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height, name).toBeLessThanOrEqual(size.height);
};
// Controls that are too low for a finger. Left out: links inside a sentence, the marks of the map, which has
// a list beside it, and the name of a task, because its whole card or row opens the task.
const low = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, input, select, textarea, summary, [role=treeitem], [role=option]")]
  .filter(item => item.checkVisibility({ visibilityProperty: true }) && !item.matches("p *, .task-open") && !item.closest(".react-flow"))
  .map(item => ({ item, high: (item.closest("label") ?? item).getBoundingClientRect().height })).filter(({ high }) => high < 43.99)
  .map(({ item, high }) => `${item.tagName.toLowerCase()}.${item.className} ${high} "${(item.getAttribute("aria-label") ?? item.textContent ?? "").trim().slice(0, 40)}"`));

// 768 is the last width of the phone's layout. The two sizes between it and 1280 have no other test.
const cells = [...[360, 390].map(width => ({ width, shown: scenarios as readonly Scenario[] })),
  ...[430, 768, 1024, 1100].map(width => ({ width, shown: ["Normal day", "Completed"] as readonly Scenario[] }))];
for (const { width, shown } of cells) for (const design of variations) for (const role of roles) for (const scenario of shown) {
  test(`${design} · ${scenario} · ${width} · ${role}`, { tag: width === 390 && role === "remote" && scenario === "Normal day" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize({ width, height });
    await go(page, role, design, "Overview", scenario);
    for (const section of sections) await test.step(section, async () => {
      if (section !== "Overview") await goTo(page, section);
      await ready(page, design, section, scenario);
      expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
      expect.soft(await page.getByRole("main").evaluate(item => item.scrollWidth - item.clientWidth), "the section scrolls sideways").toBeLessThanOrEqual(0);
      expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
      if (width <= 768) expect.soft(await low(page), "too low for a finger").toEqual([]);
      const { missed, hidden, unmarked } = await walk(page);
      expect.soft([missed, hidden, unmarked], "the keyboard").toEqual([[], [], []]);
      await inside(page, "Freeze all");
    });
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

for (const design of variations) test(`${design} at 360: the minutes of a proof and “End now” stand in the window`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height });
  await go(page, "remote", design, "Approvals", "Approvals pending");
  await page.getByRole("button", { name: /Start merge work/ }).click();
  await page.getByRole("main").getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Seen");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/No touch for most actions until/)).toBeVisible();
  for (const name of ["End now", "Freeze all"]) await inside(page, name);
  expect(await page.getByRole("button", { name: "End now" }).evaluate(item => item.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect(await low(page)).toEqual([]);
});

// The arrow keys move the focus in the map without scrolling the page.
const places = (page: Page) => page.locator(".c-frame [data-place]");
const focused = (page: Page) => page.evaluate(() => {
  const box = document.activeElement!.getBoundingClientRect(), frame = document.querySelector(".c-frame")!.getBoundingClientRect(), main = document.querySelector("main")!;
  const area = main.getBoundingClientRect();
  return { place: (document.activeElement as HTMLElement).dataset.place, frame: [frame.x, frame.y], scrolled: [main.scrollTop, scrollY],
    seen: box.top >= area.top - 1 && box.bottom <= area.bottom + 1 && box.left >= frame.left - 1 && box.right <= frame.right + 1 };
});
async function around(page: Page, each: (now: Awaited<ReturnType<typeof focused>>) => void) {
  await page.locator(".c-frame [data-place][tabindex='0']").focus();
  await page.keyboard.press("Home");
  const met = new Set<string>();
  for (const key of ["ArrowUp", "ArrowUp", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) {
    await page.keyboard.press(key);
    await expect.poll(async () => (await focused(page)).seen, key).toBe(true);
    const now = await focused(page);
    met.add(now.place!);
    each(now);
  }
  expect(met.size).toBeGreaterThan(5);
}
test("C at 390: the page follows the arrow keys into a map that lies half below it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height });
  await go(page, "remote", "C", "Overview", "Normal day");
  await expect(places(page).first()).toBeAttached();
  const main = page.getByRole("main");
  for (const share of [0, .5, 1]) {
    // The top, the bottom, and between them.
    await main.evaluate((item, share) => { item.scrollTop = share * item.scrollHeight; }, share);
    await around(page, () => {});
  }
  // With the focus in the map, the page is moved away by hand. The next arrow brings it back.
  await main.evaluate(item => { item.scrollTop = 0; });
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await focused(page)).seen).toBe(true);
});
test("C at 1280: the arrow keys move nothing but the focus", async ({ page }) => {
  await go(page, "remote", "C", "Overview", "Normal day");
  await expect(places(page).first()).toBeAttached();
  const { frame } = await focused(page);
  await around(page, now => expect([now.frame, now.scrolled]).toEqual([frame, [0, 0]]));
});

test.describe("a screen that is touched", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 } });
  test("has controls for a finger at 1280 too, and a mouse has the small ones", async ({ page, browser }) => {
    const other = await browser.newPage({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 }, baseURL: test.info().project.use.baseURL });
    for (const at of [page, other]) await go(at, "machine", "A", "Tasks", "Normal day");
    const high = (at: Page) => at.getByRole("button", { name: "New task" }).evaluate(item => item.getBoundingClientRect().height);
    expect([await high(page), await high(other)]).toEqual([44, 32]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await other.close();
  });
});
