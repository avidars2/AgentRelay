// #52. The four designs on the phone through the real relay, and design A in the short windows of a phone. What each
// check means is in support/audit.ts, and matrix.spec.ts runs the same ones in the preview, in every scenario.
// See path.config.ts for how to run it.
import type { Page } from "@playwright/test";
import { sections, variations, type Section, type Variation } from "../src/contracts";
import { broken, covered, cut, dots, inside, isFree, low, walk, wide } from "./support/audit";
import { goTo } from "./support/cells";
import { addPhone, button, connection, contrastOf, expect, test, through, type Programs } from "./support/path-kit";

const phoneSize = { width: 390, height: 844 }, desk = { width: 1280, height: 800 };

async function show(page: Page, design: Variation) {
  await page.evaluate(design => { location.hash = `#/${design}/overview`; }, design);
  await expect(page.locator(".frame")).toHaveAttribute("data-design", design);
}
// The made-up agent works for half a minute and reports then. After that nothing in the workspace changes by itself, so
// no control goes away while the keyboard walks to it.
const isQuiet = (programs: Programs) => expect.poll(async () => (await programs.tell("view")).tasks.map(({ phase }) => phase).sort(), { timeout: 60_000 })
  .toEqual(["accepted", "accepted", "created", "verification"]);

async function isWhole(page: Page, section: Section, problems: string[]) {
  await goTo(page, section);
  await expect(connection(page)).toHaveText("Connected");
  await expect(page.getByText(/^(Reading|Loading)\b/)).toHaveCount(0);
  await expect(page.getByText("failed to draw")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toBeEmpty();
  expect.soft(await wide(page), "the page or the section scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  if (page.viewportSize()!.width <= 768) {
    expect.soft(await low(page), "too low for a finger").toEqual([]);
    expect.soft(await dots(page), "a button or a state ends in dots").toEqual([]);
    expect.soft(await broken(page), "a word is broken").toEqual([]);
  }
  const colours = await contrastOf(page, problems);
  expect.soft(colours.measured, "texts that were measured").toBeGreaterThan(10);
  expect.soft(colours.failing, "text below WCAG AA").toEqual([]);
}
// Tab and the arrow keys come to every control, and it can be seen where the focus is.
async function isReached(page: Page) {
  const { stops, missed, hidden, unmarked } = await walk(page);
  expect.soft(stops, "Tab stops").toBeGreaterThan(sections.length);
  expect.soft({ missed, hidden, unmarked }).toEqual({ missed: [], hidden: [], unmarked: [] });
}
// With the keyboard alone: "Freeze all" and the menu with "Revoke all" open and are left, and nothing is sent.
async function opensByKeyboard(page: Page, problems: string[]) {
  const freeze = button(page, "Freeze all").first(), dialog = page.getByRole("dialog");
  await freeze.focus();
  await page.keyboard.press("Enter");
  for (const name of ["Keep as is", "Freeze all"]) await isFree(button(dialog, name));
  expect.soft(await cut(page), "text of the dialog is cut").toEqual([]);
  expect.soft((await contrastOf(page, problems)).failing, "text of the dialog below WCAG AA").toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(freeze).toBeFocused();
  await button(page, "This browser").focus();
  await page.keyboard.press("Enter");
  for (const name of [/^Sign out/, /^Revoke all/]) await isFree(page.getByRole("menuitem", { name }));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

for (const design of variations) test(`${design} on the phone and at the width of a desk: every section opens and fits, can be read and is reached with the keyboard`, async ({ programs, machine, phone, problems }) => {
  test.setTimeout(240_000);
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ programs, machine, phone });
  await isQuiet(programs);
  await show(page, design);
  for (const size of [phoneSize, desk]) await test.step(`${size.width}x${size.height}`, async () => {
    await page.setViewportSize(size);
    for (const section of sections) await test.step(section, async () => {
      await isWhole(page, section, problems);
      await inside(page, "Freeze all");
      await isReached(page);
    });
    await opensByKeyboard(page, problems);
  });
  expect((await programs.tell("view")).frozen).toBe(false);
});

// 390 by 664 is about what the browser of a phone leaves of 844. The line about the last proof is the most that the bar holds.
for (const size of [{ width: 360, height: 640 }, { width: 390, height: 664 }]) {
  test(`A at ${size.width}x${size.height}: with the line about the last proof, both stops and “End now” stay in the window of every section`, async ({ programs, machine, phone, problems }) => {
    test.setTimeout(240_000);
    await machine.setUpAndTurnOn();
    const { page } = await addPhone({ programs, machine, phone });
    await isQuiet(programs);
    await show(page, "A");
    await page.setViewportSize(size);
    await through(page, "Freeze all", "Freeze all");
    await through(page, "Resume work", "Resume work");
    await staysInWindow(page, problems);
    await opensByKeyboard(page, problems);
  });
}
async function staysInWindow(page: Page, problems: string[]) {
  const end = button(page.getByRole("group", { name: "Time of your last proof" }), "End now");
  for (const section of sections) await test.step(section, async () => {
    await isWhole(page, section, problems);
    for (const control of [button(page, "Freeze all").first(), button(page, "This browser"), end]) await isFree(control);
    await isReached(page);
    // Also at the end of a long section.
    await page.getByRole("main").evaluate(item => { item.scrollTop = item.scrollHeight; });
    for (const control of [button(page, "Freeze all").first(), button(page, "This browser")]) await isFree(control);
  });
}
