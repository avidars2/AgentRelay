import { expect, type Page } from "@playwright/test";
import { scenarios, sections, variations, type Connection, type Scenario, type Section, type Variation } from "../../src/contracts";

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

// Only the page of the service names the workspace in the bar, or at the top of "Needs you". Here the preview is told to
// draw that line too, with this name. Called before the page opens. What comes back is asked at the end: the source was found.
export async function named(page: Page, name = "Example Game Studio") {
  let words = 0, first = 0, names = 0;
  await page.route(/\/src\/(compact\/frame|shell\/bar)\.tsx/, async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text())
      .replace("!preview && ", () => { first++; return ""; })
      .replace(/isLive\(source\) && source\.remote \?/, () => { words++; return "true ?"; })
      .replace(".test(view.name)", `.test(${JSON.stringify(name)})`)
      .replace(/view\.name,\s*" · "/, () => { names++; return `${JSON.stringify(name)}, " · "`; })
      // The full pages have it in the place of the line of the preview.
      .replace(/preview\s*\?\s*(\/\* @__PURE__ \*\/ )?_jsxDEV\("p"/, () => { first++; return "false ? _jsxDEV(\"p\""; }) });
  });
  return () => expect([words > 0, names === words, first === 2 * words], "the line of the workspace was put in").toEqual([true, true, true]);
}
// Of 40 letters, as the longest name of an agent.
export const longName = "Practice workspace of the terrain team12", longWord = "Practice-workspace-of-the-terrain-team12".replaceAll("-", "_");
// What the connection says while the view is old. These are the words of live/remote/source.ts.
export const unconnected = {
  Updating: { state: "reconnecting", cause: "view", connected: true, reason: "Updating. What you see can be two minutes old." },
  lost: { state: "reconnecting", reason: "The connection to the computer was lost. Connecting again." }
} as const satisfies Record<string, Connection>;
// The preview says this instead of its own words when its service goes away. Called before the page opens.
export async function offlineAs(page: Page, connection: Connection) {
  let replaced = 0;
  await page.route(/\/src\/preview\/source\.ts/, async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replace(/const offline = \{[^}]*\}/, () => { replaced++; return `const offline = ${JSON.stringify(connection)}`; }) });
  });
  return async () => {
    expect(replaced, "the connection of the preview was replaced").toBe(1);
    await page.getByRole("button", { name: "Simulate" }).click();
    await page.getByRole("menuitem", { name: "Take the workspace service offline" }).click();
    await expect(page.locator(".stale")).toBeVisible();
  };
}
export const larger = (page: Page) => page.addStyleTag({ content: "html { font-size: 200%; }" });
// The longest names that the product takes, without a space, and folders of 200 characters.
const fill = (text: string, length: number) => (text.replaceAll(" ", "") + "x".repeat(length)).slice(0, length);
export async function longest(page: Page) {
  let names = 0, folders = 0;
  await page.route(/\/src\/(preview\/seeds|fixtures)\.ts/, async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text())
      .replace(/((?:agent|machine)\("\w+", )"([^"]+)"/g, (_, start, name) => { names++; return `${start}"${fill(name, 40)}"`; })
      .replace(/"(\/work\/[^"]+)"/g, (_, folder) => { folders++; return `"${fill(folder, 200)}"`; }) });
  });
  return () => expect([names > 9, folders > 9], "the names and folders were replaced").toEqual([true, true]);
}
// The view "Needs you" of a remote browser, which is none of the sections. Always drawn anew.
export const needsYou = (page: Page) => page.getByRole("main", { name: "Needs you", exact: true });
export async function openNeedsYou(page: Page, design: Variation, scenario: Scenario, role: "remote" | "stricter" = "remote") {
  await page.goto("about:blank");
  await page.goto(`${asRole(role)}#/${design}/needs-you/${slug(scenario)}`);
  await expect(page.locator(".frame")).toHaveAttribute("data-design", design, { timeout: 20_000 });
  await expect(needsYou(page)).toBeVisible();
}
// The preview asks for a password in the place of a passkey. Called before the page opens.
export async function byPassword(page: Page) {
  let replaced = 0;
  await page.route(/\/src\/preview\/source\.ts/, async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replace(/method: (\(\) => )?"passkey"/g, (_, start = "") => { replaced++; return `method: ${start}"password"`; }) });
  });
  return () => expect(replaced, "the preview asks for a password").toBeGreaterThan(1);
}
