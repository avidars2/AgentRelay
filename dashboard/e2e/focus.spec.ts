import { expect, test, type Locator, type Page } from "@playwright/test";
import { goTo, open, scenarios, sections, sizeName, sizes, variations } from "./support/cells";
import { record } from "./support/evidence";

const inside = (layer: Locator) => layer.evaluate(item => item.contains(document.activeElement));

// Opens with the keyboard, stays inside, leaves with Escape and comes back to where it was.
async function visit(page: Page, opener: Locator, layer: Locator) {
  await opener.focus();
  const name = await opener.evaluate(item => item.getAttribute("aria-label") ?? item.textContent);
  await page.keyboard.press("Enter");
  await expect(layer, `“${name}” opens`).toBeVisible();
  await expect.poll(() => inside(layer), "focus enters").toBe(true);
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press("Tab");
    expect(await inside(layer), "focus stays inside").toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(layer).toHaveCount(0);
  await expect(opener).toBeFocused();
}

for (const size of sizes) for (const design of variations) {
  test(`${design} · ${sizeName(size)} returns the focus from every dialog, menu and the alerts`, async ({ page }) => {
    await page.setViewportSize(size);
    let dialogs = 0, menus = 0;
    for (const scenario of [scenarios[0], "Approvals pending"] as const) for (const section of sections) {
      await open(page, design, section, scenario);
      // With something chosen, the section shows the actions for it.
      const pick = { Tasks: ".task-open", Agents: ".agent-link" }[section as string];
      if (pick) await page.getByRole("main").locator(pick).first().click();
      // The detail takes the focus one tick later. Take it from there, not before.
      if (section === "Tasks") await expect(page.locator(".task-detail")).toBeFocused();
      const openers = page.locator("button[aria-haspopup=dialog]:visible:not([aria-disabled=true])");
      for (let index = 0; index < await openers.count(); index++, dialogs++) {
        await visit(page, openers.nth(index), page.locator("[role=dialog]"));
      }
      const lists = page.locator("button[aria-haspopup=menu]:visible");
      for (let index = 0; index < await lists.count(); index++, menus++) {
        const opener = lists.nth(index);
        await opener.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("menu")).toBeVisible();
        await page.keyboard.press("ArrowDown");
        expect(await inside(page.getByRole("menu"))).toBe(true);
        await page.keyboard.press("Escape");
        await expect(opener).toBeFocused();
      }
    }
    expect(dialogs).toBeGreaterThan(20);
    record("focus", { design, size: sizeName(size), dialogs, menus });
  });

  test(`${design} · ${sizeName(size)} skips to the content and moves on after a decision`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, design, "Approvals", "Approvals pending");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to Approvals" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    // The control that opened the dialog can be gone afterwards. The focus must stay in the section.
    await page.locator(".ap-request").getByRole("button", { name: /^(Approve|Confirm result)$/ }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").getByRole("textbox").fill("Read it.");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Confirmed by the service.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("main"))).toBe(true);
    await goTo(page, "Overview");
  });
}
