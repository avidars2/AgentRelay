// The view "Needs you" of a remote browser on a phone. What each check means is in support/audit.ts.
//
//   npx playwright test -c e2e/full.config.ts e2e/compact.spec.ts
import { expect, test, type Page } from "@playwright/test";
import { broken, contrast, covered, cut, dots, isFree, low, staysFree, walk, wide } from "./support/audit";
import { sizeName, slug, watch, type Scenario, type Variation } from "./support/cells";

const sizes = [{ width: 360, height: 560 }, { width: 360, height: 640 }, { width: 390, height: 844 }] as const;
const view = (page: Page) => page.getByRole("main", { name: "Needs you", exact: true });
async function show(page: Page, design: Variation, scenario: Scenario) {
  await page.goto("about:blank");
  await page.goto(`/?remote#/${design}/needs-you/${slug(scenario)}`);
  await expect(page.locator(".frame")).toHaveAttribute("data-design", design, { timeout: 20_000 });
  await expect(view(page)).toBeVisible();
}
const simulate = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name }).click();
};
// Only the page of the service names the workspace, so the preview is told here to draw that line too.
const asLive = (page: Page) => page.route(/\/src\/(compact\/frame|shell\/bar)\.tsx/, async route => {
  const answer = await route.fetch(), text = await answer.text();
  await route.fulfill({ response: answer, body: text.replace("!preview && ", "").replace(/isLive\(source\) && source\.remote \?/, "true ?") });
});
const where = (page: Page) => view(page).getByText(/ · live through your relay$/);
// The bar is as on the page of the service: without what only the preview has, and with the button that only the service's page has.
async function asOnTheService(page: Page) {
  await page.addStyleTag({ content: ".compact-bar > :is(.synthetic, .synthetic ~ .bar-button) { display: none !important; }" });
  await page.locator(".compact-bar").evaluate(bar => {
    const button = document.createElement("button");
    button.className = "bar-button";
    button.textContent = "This browser";
    bar.insertBefore(button, bar.querySelector(".synthetic"));
  });
}
const inBar = (page: Page, name: string) => page.locator(".shell-bar").getByRole("button", { name, exact: true });
const larger = (page: Page) => page.addStyleTag({ content: "html { font-size: 200%; }" });

for (const size of sizes) for (const letters of ["usual", "twice as large"] as const) {
  test(`${sizeName(size)}, letters ${letters}: “Freeze all” and “This browser” are always in the window`,
    size.height === 560 ? { tag: "@smoke" } : {}, async ({ page }) => {
      const seen = watch(page);
      await asLive(page);
      await page.setViewportSize(size);
      for (const state of ["connected", "frozen", "not connected"] as const) await test.step(state, async () => {
        await show(page, "B", "Approvals pending");
        if (state === "frozen") {
          await inBar(page, "Freeze all").click();
          await page.getByRole("dialog").getByRole("button", { name: "Freeze all" }).click();
          await expect(inBar(page, "Resume work")).toBeVisible();
        }
        if (state === "not connected") {
          await simulate(page, "Take the workspace service offline");
          await expect(view(page)).toContainText("Old data.");
        }
        await asOnTheService(page);
        if (letters !== "usual") await larger(page);
        await isFree(where(page));
        await staysFree(page, [inBar(page, state === "frozen" ? "Resume work" : "Freeze all"), inBar(page, "This browser")]);
        expect.soft(await view(page).evaluate(item => item.clientHeight), "the height of the view").toBeGreaterThanOrEqual(180);
        expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
        expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
        expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
        expect.soft(await low(page), "too low for a finger").toEqual([]);
        expect.soft(await dots(page), "a button ends in dots").toEqual([]);
      });
      expect(seen).toEqual({ problems: [], outside: [] });
    });
}

test("at the machine a narrow window never has the view, also with its address typed in", { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/#/B/needs-you/normal-day");
  await expect(page.getByRole("main", { name: "Overview", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/B\/overview\/normal-day$/);
  await expect(view(page)).toHaveCount(0);
  await isFree(page.locator(".shell-bar").getByRole("button", { name: "Freeze all", exact: true }));
});

const fits = async (page: Page, what: string) => {
  expect.soft(await wide(page), `${what}: something scrolls sideways`).toBeLessThanOrEqual(0);
  expect.soft(await cut(page), `${what}: text is cut without a sign`).toEqual([]);
  expect.soft(await dots(page), `${what}: something ends in dots`).toEqual([]);
  expect.soft(await low(page), `${what}: too low for a finger`).toEqual([]);
};
for (const [design, scheme] of [["A", "dark"], ["B", "light"], ["C", "dark"], ["D", "light"]] as const) {
  test(`design ${design}, ${scheme}: the view fits, is readable and is reached with the keyboard`, design === "B" ? { tag: "@smoke" } : {}, async ({ page }) => {
    const seen = watch(page);
    for (const { width, height } of sizes) for (const scenario of ["Conflicting instructions", "Approvals pending", "Overnight", "Completed", "Build failure"] as const) {
      const what = `${width} x ${height}, ${scenario}`;
      await page.setViewportSize({ width, height });
      await show(page, design, scenario);
      await fits(page, what);
      expect.soft(await broken(page), `${what}: words are broken`).toEqual([]);
      expect.soft((await contrast(page)).failing, `${what}: hard to read`).toEqual([]);
      if (width === 360 && height === 560) {
        const way = await walk(page);
        expect.soft({ missed: way.missed, hidden: way.hidden, unmarked: way.unmarked }, `${what}: the keyboard`).toEqual({ missed: [], hidden: [], unmarked: [] });
      }
      await larger(page);
      await fits(page, `${what}, letters twice as large`);
    }
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

test("rejecting straight from the list: the dialog fits, and no notice lies over the last button for good", { tag: "@smoke" }, async ({ page }) => {
  const seen = watch(page), last = page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Settings" });
  const reject = async (title: string) => {
    await page.getByRole("button", { name: `Reject: ${title}` }).click();
    const dialog = page.getByRole("dialog", { name: "Reject this request" });
    await fits(page, "the dialog");
    await dialog.getByRole("button", { name: "Reject", exact: true }).click();
    return dialog;
  };
  const toTheEnd = () => view(page).evaluate(item => { item.scrollTop = item.scrollHeight; });
  for (const size of sizes) {
    await page.setViewportSize(size);
    await show(page, "B", "Approvals pending");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Five decisions wait for you");
    if (size.height === 560) {
      // A confirmation leaves by itself.
      await expect(await reject("Start merge work for “Merge the seam fix”")).toBeHidden();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Five things need you");
      await expect(page.locator(".notice")).toHaveCount(1);
      await expect(page.locator(".notice")).toHaveCount(0, { timeout: 10_000 });
    }
    // One that stays gets its room below the last button.
    await simulate(page, "Lose the reply to my next action");
    await reject("Start build work for “Package the canyon map”");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.locator(".notice")).toContainText("No answer. It may have happened.");
    await toTheEnd();
    await isFree(last);
    await expect(page.locator(".notice")).toHaveCount(1);
    await fits(page, "with a notice");
  }
  expect(seen).toEqual({ problems: [], outside: [] });
});

test("a phone starts in the view, a link and a turn keep the page, and the button leads back", { tag: "@smoke" }, async ({ page }) => {
  const seen = watch(page), main = (name: string) => page.getByRole("main", { name, exact: true }), back = page.locator(".shell-bar").getByRole("button", { name: /^Needs you/ });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?remote");
  await expect(view(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/A\/needs-you\/normal-day$/);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(view(page)).toBeVisible();
  await isFree(inBar(page, "Freeze all"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Tasks" }).click();
  await expect(main("Tasks")).toBeVisible();
  await expect(back).toHaveAccessibleName(/^Needs you: One decision waits for you/);
  await isFree(back);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(main("Tasks")).toBeVisible();
  await expect(back).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await back.click();
  await expect(view(page)).toBeFocused();
  for (const [address, name] of [["/?remote#/B/approvals", "Approvals"], ["/", "Overview"]] as const) {
    await page.goto("about:blank");
    await page.goto(address);
    await expect(main(name)).toBeVisible();
  }
  await expect(back).toHaveCount(0);
  expect(seen).toEqual({ problems: [], outside: [] });
});
