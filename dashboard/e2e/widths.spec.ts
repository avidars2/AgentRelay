// The workspace on a phone: every page of the four designs, at the machine and from afar.
// The small run has one cell of each design:
//
//   npx playwright test -c e2e/full.config.ts e2e/widths.spec.ts
import { expect, test, type Locator, type Page } from "@playwright/test";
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
// How far anything that holds a page can be scrolled sideways. The frame scrolls too when the letters are large.
const wide = async (page: Page) => Math.max(await sideways(page), await page.evaluate(() => Math.max(...[...document.querySelectorAll(".frame, main, .dialog, .dialog-body, .menu")]
  .map(item => item.scrollWidth - item.clientWidth))));
// How far the bar at the top lies over what comes after it.
const covered = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector(".shell-bar")!;
  return bar.getBoundingClientRect().bottom - bar.nextElementSibling!.getBoundingClientRect().top;
});
// Buttons and states whose text ends in dots.
const dots = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main :is(.btn, .chip, .chip *), .dialog .btn, .menu-item")]
  .filter(item => getComputedStyle(item).overflowX !== "visible" && item.clientWidth > 1 && item.scrollWidth - item.clientWidth > 1).map(item => `${item.className} "${item.textContent!.trim()}"`));
// Words that are broken in the middle. That is for long names and folders only, not for a column that is too narrow.
const broken = (page: Page) => page.evaluate(() => {
  const found: string[] = [], texts = document.createTreeWalker(document.querySelector(".dialog, .menu") ?? document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode, parent = node.parentElement!;
    if (!parent.checkVisibility({ visibilityProperty: true }) || parent.closest(".sr-only, code, svg, option, script, style, .react-flow, thead")) continue;
    for (const word of node.nodeValue!.matchAll(/[A-Za-z]{2,14}/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      if (new Set([...range.getClientRects()].map(box => Math.round(box.top))).size > 1) found.push(`${word[0]} in ${parent.tagName.toLowerCase()}.${parent.className}`);
    }
  }
  return found;
});
// Controls that are too low for a finger. Left out: links inside a sentence, the marks of the map, which has
// a list beside it, and the name of a task, because its whole card or row opens the task.
const low = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, input, select, textarea, summary, [role=treeitem], [role=option], [role=menuitem]")]
  .filter(item => !item.closest("p") || item.matches(".btn") || item.closest("p")!.textContent!.trim() === item.textContent!.trim())
  .filter(item => item.checkVisibility({ visibilityProperty: true }) && !item.matches(".task-open") && !item.closest(".react-flow"))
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
      expect.soft(await wide(page), "the page or the section scrolls sideways").toBeLessThanOrEqual(0);
      expect(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
      expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
      if (width <= 768) {
        expect.soft(await low(page), "too low for a finger").toEqual([]);
        expect.soft(await dots(page), "a button or a state ends in dots").toEqual([]);
        expect.soft(await broken(page), "a word is broken").toEqual([]);
      }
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

// What opens above the page: the dialogs of the actions that matter most, and every menu of the page.
const actions: [name: string, section: Section, open: (page: Page) => Promise<void>][] = [
  ["Start a working session", "Agents", page => page.getByRole("button", { name: /^Start a working session for client/ }).first().click()],
  ["Change role or position", "Agents", async page => {
    await page.getByRole("button", { name: "Actions for Iris" }).click();
    await page.getByRole("menuitem", { name: "Change role or position" }).click();
  }],
  ["Add an agent", "Agents", page => page.getByRole("button", { name: "Add an agent" }).click()],
  ["Extend", "Machines", page => page.getByRole("button", { name: /^Extend the working session of/ }).first().click()],
  ["Revoke", "Machines", page => page.getByRole("button", { name: /^Revoke the working session of/ }).first().click()],
  ["Freeze all", "Overview", page => page.locator(".shell-bar").getByRole("button", { name: "Freeze all" }).click()]
];
const menus: [name: string, section: Section, trigger: string | RegExp][] = [
  ["Simulate", "Overview", "Simulate"], ["an agent", "Agents", /^Actions for/], ["a task", "Tasks", /^Actions for/]
];
const fits = async (page: Page, what: Locator) => {
  await expect(what).toBeVisible();
  // The place is known once the opening has ended.
  await what.evaluate(item => Promise.all(item.getAnimations().map(play => play.finished)));
  const box = (await what.boundingBox())!, size = page.viewportSize()!;
  expect.soft([box.x >= 0, box.y >= 0, box.x + box.width <= size.width, box.y + box.height <= size.height], `inside the window: ${JSON.stringify(box)}`).toEqual([true, true, true, true]);
  expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  expect.soft(await low(page), "too low for a finger").toEqual([]);
  expect.soft(await dots(page), "a button ends in dots").toEqual([]);
  expect.soft(await broken(page), "a word is broken").toEqual([]);
};
for (const width of [360, 390, 430]) for (const design of variations) {
  test(`${design} at ${width}: the dialogs fit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const [name, section, open] of actions) await test.step(name, async () => {
      await go(page, "machine", design, section, "Normal day");
      await open(page);
      await fits(page, page.getByRole("dialog"));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    });
  });
  test(`${design} at ${width}: the menus fit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const [name, section, trigger] of [...menus, ...design === "D" ? [["your actions", "Overview", /Your actions/i] as const] : []]) await test.step(name, async () => {
      await go(page, "machine", design, section, "Normal day");
      const all = page.locator(".frame").getByRole("button", { name: trigger });
      // The first and the last: one opens downwards, the other has less room.
      for (const at of [all.first(), all.last()]) {
        await at.click();
        await fits(page, page.getByRole("menu"));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toBeHidden();
      }
    });
  });
}

// The longest names that the product takes, without a space, and folders of 200 characters.
const fill = (text: string, length: number) => (text.replaceAll(" ", "") + "x".repeat(length)).slice(0, length);
async function longest(page: Page) {
  let names = 0, folders = 0;
  await page.route(/\/src\/(preview\/seeds|fixtures)\.ts/, async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text())
      .replace(/((?:agent|machine)\("\w+", )"([^"]+)"/g, (_, start, name) => { names++; return `${start}"${fill(name, 40)}"`; })
      .replace(/"(\/work\/[^"]+)"/g, (_, folder) => { folders++; return `"${fill(folder, 200)}"`; }) });
  });
  return () => expect([names > 9, folders > 9], "the names and folders were replaced").toEqual([true, true]);
}
for (const width of [360, 390]) for (const design of variations) for (const role of roles) test(`${design} at ${width}, ${role}: the longest names and folders break inside the page`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const replaced = await longest(page);
  for (const section of sections) await test.step(section, async () => {
    await go(page, role, design, section, "Normal day");
    expect.soft(await wide(page), "the page or the section scrolls sideways").toBeLessThanOrEqual(0);
    expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
    await inside(page, "Freeze all");
  });
  replaced();
});

// The browser's letters at twice their size. The bar and the navigation may not take the height of the page.
// The numbers are what each design had before it was made to fit a phone.
const kept = { A: 507, B: 248, C: 258, D: 576 } as const;
for (const design of variations) test(`${design} at 390 with letters twice as large: the page keeps its height`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height });
  await go(page, "remote", design, "Overview", "Normal day");
  // The controls of the preview are not on the page of the service.
  await page.addStyleTag({ content: "html { font-size: 200%; } .scenario, .shell-bar > .bar-button { display: none !important; }" });
  for (const section of sections) await test.step(section, async () => {
    if (section !== "Overview") await goTo(page, section);
    await ready(page, design, section, "Normal day");
    expect.soft(await page.getByRole("main").evaluate(item => item.clientHeight), "the height of the section")
      .toBeGreaterThanOrEqual(design === "D" && section === "Overview" ? 645 : kept[design]);
    expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
    expect.soft(await page.locator(".frame").evaluate(item => item.scrollWidth - item.clientWidth), "the frame scrolls sideways").toBeLessThanOrEqual(0);
    expect(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
    // The end of the page can be scrolled into the window.
    await page.getByRole("main").evaluate(item => { item.scrollTop = item.scrollHeight; item.scrollIntoView({ block: "end" }); });
    expect.soft(await page.getByRole("main").evaluate(item => item.getBoundingClientRect().bottom - innerHeight), "below the window").toBeLessThanOrEqual(0.5);
  });
});

for (const design of variations) test(`${design} at 360: a card of an agent folds, and a machine shows every value under its name`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height });
  await go(page, "machine", design, "Agents", "Normal day");
  const cards = await page.locator(".agent-card").evaluateAll(list => list.map(card => {
    const box = (what: string) => card.querySelector(what)!.getBoundingClientRect();
    return { below: box(":scope > .chip").top >= box(".agent-pick").bottom - 1, beside: box(":scope > .btn").left >= box(".agent-pick").right };
  }));
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.filter(card => !card.below || !card.beside)).toEqual([]);

  await go(page, "machine", design, "Machines", "Normal day");
  const rows = await page.locator(".machines-table").evaluate(table => {
    const heads = [...table.querySelectorAll("thead th")].slice(1).map(head => head.textContent!.trim()), area = document.querySelector("main")!.getBoundingClientRect();
    return [...table.querySelectorAll("tbody tr")].map(row => {
      const cells = [...row.querySelectorAll("td")].map(cell => ({ cell, box: cell.getBoundingClientRect() }));
      return { heads, shown: cells.map(({ cell }) => getComputedStyle(cell, "::before").content.replaceAll('"', "")),
        out: cells.filter(({ cell, box }) => !cell.textContent!.trim() || box.height < 30 || box.left < area.left || box.right > area.right || !cell.checkVisibility()).length };
    });
  });
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toEqual({ heads: row.shown, shown: row.shown, out: 0 });
  expect(rows[0]!.shown).toHaveLength(6);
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
