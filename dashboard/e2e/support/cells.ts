import { expect, type Page } from "@playwright/test";
import { scenarios, sections, variations, type Scenario, type Section, type Variation } from "../../src/contracts";

export { scenarios, sections, variations, type Scenario, type Section, type Variation };
export const sizes = [{ width: 1280, height: 800 }, { width: 1600, height: 1000 }] as const;
// What the browser of a phone leaves of its window: 390 by 664 is about what is left of 844.
export const shortSizes = [{ width: 360, height: 640 }, { width: 390, height: 664 }] as const;
export type Size = typeof sizes[number];
export const sizeName = (size: { width: number; height: number }) => `${size.width}x${size.height}`;
export const slug = (text: string) => text.toLowerCase().replaceAll(" ", "-");
export const address = (design: Variation, section: Section, scenario: Scenario) =>
  `/#/${design}/${slug(section)}/${slug(scenario)}`;
// Whose page the preview shows: the one at the machine, or the one of a remote browser, also with the stricter view.
export type Role = "machine" | "remote" | "stricter";
const asRole = (role: Role) => role === "machine" ? "/" : role === "remote" ? "/?remote" : "/?remote=stricter";
// The bar says it in every design.
export const afar = (page: Page) => page.locator(".synthetic", { hasText: "as in a remote browser" });

// Everything the page does that a clean preview must not do.
export type Watch = { problems: string[]; outside: string[] };
export function watch(page: Page): Watch {
  const seen: Watch = { problems: [], outside: [] };
  const check = (address: string) => {
    const url = new URL(address);
    // Inline data never leaves the page. Everything else has to be the preview, with its port.
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    if (url.host !== new URL(page.url()).host && page.url() !== "about:blank") seen.outside.push(url.origin);
    else if (url.hostname !== "127.0.0.1") seen.outside.push(url.origin);
  };
  page.on("request", request => check(request.url()));
  page.on("websocket", socket => check(socket.url()));
  page.on("console", message => {
    if (message.type() === "error" || message.type() === "warning") seen.problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", error => seen.problems.push(`exception: ${error.message}`));
  return seen;
}

export async function ready(page: Page, design: Variation, section: Section, scenario: Scenario) {
  // The first drawing gets longer than the usual 5 s, because many pages load at once on a busy computer.
  await expect(page.locator(".frame")).toHaveAttribute("data-design", design, { timeout: 20_000 });
  await expect(page.getByRole("main", { name: section, exact: true })).toBeVisible();
  await expect(page.getByLabel("Scenario")).toHaveValue(scenario);
  // History and the briefing of design D are read after the first drawing.
  await expect(page.getByText(/^(Reading|Loading)\b/)).toHaveCount(0);
}
export async function open(page: Page, design: Variation, section: Section, scenario: Scenario, role: Role = "machine") {
  await page.goto(asRole(role) + address(design, section, scenario).slice(1));
  await ready(page, design, section, scenario);
  await expect(afar(page)).toHaveCount(role === "machine" ? 0 : 1);
}
export async function goTo(page: Page, section: Section) {
  const nav = page.getByRole("navigation", { name: "Sections" });
  await nav.getByRole("button", { name: new RegExp(`^${section}\\b`) }).click();
  await expect(page.getByRole("main", { name: section, exact: true })).toBeVisible();
  await expect(nav.locator("[aria-current=page]")).toHaveText(new RegExp(`^${section}`));
}
