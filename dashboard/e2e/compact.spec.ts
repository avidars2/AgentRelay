// The view "Needs you" of a remote browser on a phone. What each check means is in support/audit.ts.
//
//   npx playwright test -c e2e/full.config.ts e2e/compact.spec.ts
import { expect, test, type Page } from "@playwright/test";
import { broken, contrast, covered, cut, dots, isFree, low, staysFree, walk, wide } from "./support/audit";
import { larger, named, needsYou, openNeedsYou, sizeName, watch } from "./support/cells";

const sizes = [{ width: 360, height: 560 }, { width: 360, height: 640 }, { width: 390, height: 844 }] as const;
const view = needsYou, show = openNeedsYou;
const simulate = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name }).click();
};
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

for (const size of sizes) for (const letters of ["usual", "twice as large"] as const) {
  test(`${sizeName(size)}, letters ${letters}: “Freeze all” and “This browser” are always in the window`,
    size.height === 560 ? { tag: "@smoke" } : {}, async ({ page }) => {
      const seen = watch(page);
      const found = await named(page);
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
      found();
      expect(seen).toEqual({ problems: [], outside: [] });
    });
}

test("at the machine a narrow window never has the view, also with its address typed in", { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/#/B/needs-you/normal-day");
  await expect(page.getByRole("main", { name: "Overview", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/B\/overview\/normal-day$/);
  await expect(view(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Needs you/ })).toHaveCount(0);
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

// The proof stands below what scrolls in the dialog, so it is in sight from the start.
for (const method of ["passkey", "password"] as const) {
  test(`360x560: approving from the list with a ${method} shows its proof and both buttons, and “End now” comes after it`, { tag: "@smoke" }, async ({ page }) => {
    const seen = watch(page), dialog = page.getByRole("dialog", { name: "Approve this request" }), end = page.getByRole("button", { name: "End now" });
    let methods = 0;
    if (method === "password") await page.route(/\/src\/preview\/source\.ts/, async route => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: (await answer.text()).replace(/method: (\(\) => )?"passkey"/g, (_, start = "") => { methods++; return `method: ${start}"password"`; }) });
    });
    await page.setViewportSize({ width: 360, height: 560 });
    for (const letters of ["twice as large", "usual"] as const) await test.step(letters, async () => {
      await show(page, "B", "Approvals pending");
      if (letters !== "usual") await larger(page);
      await page.getByRole("button", { name: "Approve: Start merge work for “Merge the seam fix”" }).click();
      const secret = dialog.getByLabel("Your password"), keep = dialog.getByRole("button", { name: "Keep as is" }), yes = dialog.getByRole("button", { name: "Approve", exact: true });
      await expect(dialog.locator(".needs-proof")).toContainText(method);
      // This line comes with the request for the proof, and moves the buttons down.
      await expect(dialog.getByText(/^After it, most actions need no touch here/)).toBeVisible();
      for (const what of [dialog.locator(".needs-proof"), ...method === "password" ? [secret] : [], keep, yes]) {
        // With large letters each can be brought into sight, and at the usual size nobody has to.
        if (letters !== "usual") await what.scrollIntoViewIfNeeded();
        await isFree(what);
      }
      expect.soft(await dialog.locator(".dialog-body").evaluate(item => item.clientHeight), "some lines of the request can be read").toBeGreaterThanOrEqual(90);
      await fits(page, "the dialog");
      if (letters !== "usual") return;
      if (method === "password") {
        await expect(yes).toHaveAttribute("aria-disabled", "true");
        await secret.fill("made up here");
      }
      await yes.click();
      await expect(dialog).toBeHidden();
      // The minutes of the proof come first in what scrolls. Further down they are out of sight, and the stop in the bar is not.
      await view(page).evaluate(item => { item.scrollTop = 0; });
      await isFree(end);
      await view(page).evaluate(item => { item.scrollTop = item.scrollHeight; });
      await isFree(inBar(page, "Freeze all"));
      await view(page).evaluate(item => { item.scrollTop = 0; });
      await isFree(end);
      await fits(page, "with the minutes of a proof");
      await end.click();
      await expect(end).toHaveCount(0);
    });
    if (method === "password") expect(methods, "the preview asks for a password").toBeGreaterThan(1);
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

test("nothing needs him: said beside a count of a page, and a freeze then holds nothing", { tag: "@smoke" }, async ({ page }) => {
  const seen = watch(page);
  await page.setViewportSize({ width: 360, height: 560 });
  await show(page, "B", "Completed");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing needs you now.");
  const messages = page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: "Messages 1 failed or not known" });
  await messages.scrollIntoViewIfNeeded();
  await isFree(messages);
  await inBar(page, "Freeze all").click();
  await page.getByRole("dialog").getByRole("button", { name: "Freeze all" }).click();
  const frozen = page.getByRole("region", { name: "Everything is frozen" });
  await expect(frozen).toContainText("No task is in flight. No task is held back.");
  await expect(view(page)).not.toContainText("Nothing needs you");
  await fits(page, "frozen");
  expect(seen).toEqual({ problems: [], outside: [] });
});

test.describe("a phone that is touched", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  test("turned to its side the view fits, and both stops stay in the window", async ({ page }) => {
    const seen = watch(page);
    for (const scenario of ["Approvals pending", "Completed"] as const) {
      await show(page, "B", scenario);
      await asOnTheService(page);
      await staysFree(page, [inBar(page, "Freeze all"), inBar(page, "This browser")]);
      await fits(page, scenario);
      expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
      expect.soft(await view(page).evaluate(item => item.clientHeight), "the height of the view").toBeGreaterThanOrEqual(180);
    }
    // A phone that starts on its side is no narrow window, so it begins in the full pages.
    await page.goto("about:blank");
    await page.goto("/?remote");
    await expect(page.getByRole("main", { name: "Overview", exact: true })).toBeVisible();
    expect(seen).toEqual({ problems: [], outside: [] });
  });
});
