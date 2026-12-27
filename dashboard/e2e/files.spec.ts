import { expect, test } from "@playwright/test";
import { cut, sideways } from "./support/audit";
import { open, variations } from "./support/cells";

for (const design of variations) test(`${design}: the pointer to the guide takes no room from the approved folders on a phone`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, design, "Files", "Your own computers");
  const pointer = page.getByRole("region", { name: "Moving files without a chat" }), list = page.getByRole("region", { name: "Approved folders", exact: true });
  // By its class, because a hidden region has no role.
  const hide = () => page.evaluate(() => { document.querySelector<HTMLElement>(".fi-tools")!.style.display = "none"; });
  await pointer.scrollIntoViewIfNeeded();
  await expect(pointer.getByText("docs/guides/file-transfer-tools.md")).toBeInViewport({ ratio: 1 });
  expect(await cut(page)).toEqual([]);
  const box = (await pointer.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  const measure = async () => ({ wide: await sideways(page), top: await list.evaluate(item => item.getBoundingClientRect().top) });
  await page.evaluate(() => { scrollTo(0, 0); document.querySelector("main")?.scrollTo(0, 0); });
  const there = await measure();
  // The bars of designs A and B are wider than this window on every page.
  if (design === "C" || design === "D") expect(there.wide).toBeLessThanOrEqual(0);
  await hide();
  expect(await measure()).toEqual(there);
});
