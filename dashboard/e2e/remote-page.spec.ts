// What the page of a remote browser shows instead of the workspace, on a phone and in the four designs.
// Every screen of the preview's double, with invented data, and at the end what stands in the workspace only
// for remote access. The small run has two of these:
//
//   npx playwright test -c e2e/full.config.ts e2e/remote-page.spec.ts
import { expect, test, type Page } from "@playwright/test";
import { contrast, cut, isFree, sideways, walk } from "./support/audit";
import { goTo, open, variations, watch, type Variation } from "./support/cells";

const sizes = [{ width: 360, height: 740 }, { width: 1280, height: 800 }];
for (const design of variations) for (const size of sizes) {
  test(`${design} at ${size.width}: every screen fits, can be read and is reached with the keyboard`, design === "A" && size.width === 360 ? { tag: "@smoke" } : {}, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await page.goto(`/?remote&screen=not-added#/${design}/overview`);
    const chooser = page.getByLabel(/^Only in the preview/), main = page.getByRole("main");
    await expect(main).toBeVisible();
    const names = await chooser.locator("option").allTextContents();
    expect(names.length).toBeGreaterThan(40);
    for (const name of names.filter(item => item !== "The workspace")) {
      await chooser.selectOption(name);
      await expect(chooser).toHaveValue(name);
      const looks = [await sideways(page), await cut(page), (await contrast(page)).failing];
      expect(looks, name).toEqual([expect.any(Number), [], []]);
      expect(looks[0], name).toBeLessThanOrEqual(0);
      // Large enough for a finger.
      for (const control of await main.locator("button, input").all()) expect((await control.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
    }
    for (const name of ["Not added", "Make a passkey", "Compare", "Password", "Revoked", "No view, connected", "Sign-in ended, revoke not confirmed"]) {
      await chooser.selectOption(name);
      const { missed, hidden, unmarked } = await walk(page);
      expect([missed, hidden, unmarked], name).toEqual([[], [], []]);
    }
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

test("the five groups stand on a phone without a break in one, and a screen is kept on while they do", { tag: "@smoke" }, async ({ page }) => {
  await page.addInitScript(() => {
    const kept = { asked: 0, released: 0 };
    Object.assign(window, { kept });
    Object.defineProperty(navigator, "wakeLock", { value: { request: async () => {
      kept.asked++;
      return Object.assign(new EventTarget(), { release: async () => { kept.released++; } });
    } } });
  });
  const kept = () => page.evaluate(() => (window as unknown as { kept: { asked: number; released: number } }).kept);
  await page.setViewportSize(sizes[0]!);
  await page.goto("/?remote&screen=compare#/A/overview");
  const groups = page.getByRole("group", { name: "Five groups to compare" }).locator("span");
  await expect(groups).toHaveCount(5);
  for (const group of await groups.all()) expect((await group.boundingBox())!.height).toBeLessThan(40);
  await expect(page.getByText("This page keeps the screen on.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This browser was not added");
  const { asked, released } = await kept();
  expect([asked > 0, released]).toEqual([true, asked]);
});

for (const design of variations) for (const size of sizes) {
  test(`${design} at ${size.width}: “Revoke all” asks first, fits, and gives the focus back`, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await page.goto(`/?remote&screen=no-view-connected#/${design}/overview`);
    const opener = page.getByRole("button", { name: "Revoke all" }), dialog = page.getByRole("dialog", { name: "Revoke all remote access" });
    await opener.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: "Keep as is" })).toBeFocused();
    expect([await cut(page), (await contrast(page)).failing]).toEqual([[], []]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    const box = (await dialog.boundingBox())!;
    expect([box.x >= 0, box.y >= 0, box.x + box.width <= size.width, box.y + box.height <= size.height]).toEqual([true, true, true, true]);
    expect(await dialog.evaluate(element => [element, ...element.querySelectorAll("*")].filter(item => item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).display !== "inline").length)).toBe(0);
    for (const control of await dialog.locator("button, label").all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    // The other stop of this page, with a dialog of its own.
    const freeze = page.getByRole("button", { name: "Freeze all" }), question = page.getByRole("dialog", { name: "Freeze all" });
    await freeze.click();
    await expect(question.getByRole("button", { name: "Keep as is" })).toBeFocused();
    expect([await cut(page), (await contrast(page)).failing]).toEqual([[], []]);
    const place = (await question.boundingBox())!;
    expect([place.x >= 0, place.y >= 0, place.x + place.width <= size.width, place.y + place.height <= size.height]).toEqual([true, true, true, true]);
    for (const control of await question.locator("button").all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(freeze).toBeFocused();
    await opener.click();
    await dialog.getByRole("radio", { name: /freeze all work/ }).check();
    await dialog.getByRole("button", { name: "Revoke all" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sent, not confirmed yet");
    await expect(page.getByRole("main")).toBeFocused();
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

// From here on: the workspace, with what stands there only for remote access. Design D is wider than a phone, so
// its stops are not in sight there, and it is measured at the desk only. In B two controls that only the preview
// has make its bar wider than 390, so the width of the page is left out there. remote.live.ts has it.
const phone = { width: 390, height: 844 }, desk = { width: 1280, height: 800 };
const places = variations.flatMap(design => [desk, ...design === "D" ? [] : [phone]].map(size => ({ design, size })));
const isReadable = async (page: Page, design: Variation) => {
  expect([await cut(page), (await contrast(page)).failing]).toEqual([[], []]);
  if (design !== "B" || page.viewportSize()!.width !== phone.width) expect(await sideways(page)).toBeLessThanOrEqual(0);
};
const simulate = async (page: Page, name: RegExp) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name }).click();
};
for (const { design, size } of places) {
  test(`${design} at ${size.width}: the minutes after a proof stand above every page together with “Freeze all”, and “End now” ends them`, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await open(page, design, "Approvals", "Approvals pending", "remote");
    const strip = page.getByRole("group", { name: "Time of your last proof" }), end = strip.getByRole("button", { name: "End now" });
    const dialog = page.getByRole("dialog"), decide = /^(Approve|Confirm result)$/;
    await expect(strip).toHaveCount(0);
    await page.getByRole("main").getByRole("button", { name: /Start merge work/ }).click();
    await page.locator(".ap-request").getByRole("button", { name: decide }).click();
    await expect(dialog).toContainText("This needs your passkey.");
    await dialog.getByRole("textbox").fill("Read it.");
    await expect(dialog).toContainText("After it, most actions need no touch here for up to 5 minutes.");
    await isReadable(page, design);
    await dialog.getByRole("button", { name: decide }).click();
    await expect(dialog).toHaveCount(0);
    for (const section of ["Overview", "Messages", "Settings", "Approvals"] as const) await test.step(section, async () => {
      await goTo(page, section);
      await expect(strip).toContainText(/No touch for most actions until \d\d:\d\d\. [45] min left\./);
      await page.evaluate(() => scrollTo(0, 0));
      await isFree(end);
      await isFree(page.getByRole("button", { name: "Freeze all", exact: true }).first());
      // The page Overview of A cuts its other columns off on a phone.
      if (section !== "Overview" || design !== "A" || size !== phone) await isReadable(page, design);
    });
    await end.focus();
    await page.keyboard.press("Enter");
    await expect(strip).toHaveCount(0);
    // The next one asks for a touch again.
    await page.getByRole("main").getByRole("button", { name: /Start build work/ }).click();
    await page.locator(".ap-request").getByRole("button", { name: decide }).click();
    await expect(dialog).toContainText("This needs your passkey.");
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test(`${design} at ${size.width}: “Let them go on” says how many messages it is about, beside the box and in its dialog`, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await open(page, design, "Messages", "Joined chats", "remote");
    const box = page.getByRole("region", { name: "Write a message" }), opener = box.getByRole("button", { name: "Let them go on" }), dialog = page.getByRole("dialog");
    await expect(box).toContainText("No limit has stopped an agent, and none of your messages from a remote browser waits.");
    await expect(opener).toHaveAttribute("aria-disabled", "true");
    await simulate(page, /^Use up the wake-ups of Iris/);
    for (const [index, words] of ["Look at the river first.", "Then at the bridge."].entries()) {
      await box.getByRole("radio", { name: "One agent" }).check();
      await box.getByRole("combobox", { name: "Agent", exact: true }).selectOption("iris");
      await box.getByRole("textbox", { name: "Message" }).fill(words);
      await box.getByRole("button", { name: "Review and send" }).click();
      await dialog.getByRole("button", { name: "Send to Iris" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(box).toContainText(index ? "2 messages that you wrote in a remote browser wait." : "1 message that you wrote in a remote browser waits.");
    }
    await isReadable(page, design);
    await opener.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText("2 messages that you wrote in a remote browser wait now.");
    await expect(dialog).toContainText("Letting stopped agents go on needs a touch of its own each time.");
    await isReadable(page, design);
    const confirm = dialog.getByRole("button", { name: "Let them go on" });
    await confirm.scrollIntoViewIfNeeded();
    await isFree(confirm);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(box).toContainText("none of your messages from a remote browser waits.");
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test(`${design} at ${size.width}: at the machine a problem of remote access stands above every page until it is closed`, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await open(page, design, "Settings", "Normal day");
    const line = page.locator(".remote-line"), close = line.getByRole("button", { name: "Close this line about remote access" });
    await expect(line).toHaveCount(0);
    await page.getByLabel("Show this situation").selectOption("The connection is over");
    for (const section of ["Settings", "Agents", "Approvals"] as const) {
      await goTo(page, section);
      await expect(line).toContainText("The connection has stopped because of a fault. Start AgentRelay again.");
      await page.evaluate(() => scrollTo(0, 0));
      await isFree(close);
      await isFree(page.getByRole("button", { name: "Freeze all", exact: true }).first());
      await isReadable(page, design);
    }
    await line.getByRole("button", { name: "Show in Settings" }).click();
    await expect(page.getByRole("main", { name: "Settings", exact: true })).toBeVisible();
    await close.click();
    await expect(line).toHaveCount(0);
    await goTo(page, "Tasks");
    await expect(line).toHaveCount(0);
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}
