import type { Locator, Page } from "@playwright/test";
import { address, afar, ready, slug, type Role, type Scenario, type Section, type Variation } from "./cells";

export type Control = {
  // What the operator would call it, and what tells it from its neighbours.
  name: string; key: string; index: number;
  kind: "press" | "text" | "time" | "choice" | "range" | "link" | "outside";
  // Null when the control is available. An empty text is a control that is off without saying why.
  off: string | null;
  // Pressing it again asks for what is already so, for example the current section.
  chosen: boolean;
  // The shell bar, the navigation, the skip link and the strip of design A are the same in every section.
  frame: boolean;
};
export type Dead = { path: string[]; why: string };
export type Crawl = { tried: number; off: number;
  // Controls that no way of the given depth made available, so they were never used.
  never: string[]; chosen: number; outside: string[];
  // Controls that lay under the result of an earlier action, also after a scroll. Used after that result was
  // dismissed. A confirmation leaves by itself. Any other notice stays, and must leave room to scroll.
  confirmed: string[]; stuck: string[]; dead: Dead[] };

const selector = "a[href], button, input, select, textarea, summary, [role=menuitem], [role=row][tabindex], [role=option]";

// Everything the operator can use now. Behind an open dialog or menu, only what is in it.
const list = (page: Page): Promise<Control[]> => page.evaluate(selector => {
  const layers = [...document.querySelectorAll<HTMLElement>("[role=dialog], [role=menu]")];
  const root = layers.at(-1) ?? document.body;
  let index = 0;
  for (const old of document.querySelectorAll<HTMLElement>("[data-probe]")) delete old.dataset.probe;
  return [...root.querySelectorAll<HTMLElement>(selector)].flatMap(item => {
    if (!item.checkVisibility({ visibilityProperty: true }) || item.closest("[inert]") || item.closest("[aria-hidden=true]")) return [];
    item.dataset.probe = String(index);
    const text = (from: Element | null | undefined) => (from?.textContent ?? "").replace(/\s+/g, " ").trim();
    const type = item instanceof HTMLInputElement ? item.type : "";
    // The label of a field without the text in the field.
    const label = item.matches("select, textarea") ? item.closest("label")?.querySelector("span") : item.closest("label");
    // Without the reason in a menu entry, which goes when the entry becomes available.
    const plain = (label ?? item).cloneNode(true) as Element;
    if (item.matches("[role=menuitem]")) plain.querySelector("small")?.remove();
    const name = item.getAttribute("aria-label") ?? (text(plain) || type);
    const off = item.getAttribute("aria-disabled") === "true" || item.matches(":disabled");
    const reason = [text(document.getElementById(item.getAttribute("aria-describedby") ?? "")), item.title, text(item.querySelector("small"))];
    const place = item.closest("[role=dialog], [role=menu], header, nav, main, aside, .notices");
    return [{
      name: name.slice(0, 80), index: index++,
      key: `${place?.className} ${item.tagName} ${type} ${name}`,
      frame: !!item.closest(".shell-bar, nav[aria-label=Sections], .skip, .cc-strip"),
      kind: item instanceof HTMLAnchorElement ? item.origin === location.origin ? "link" as const : "outside" as const : item.tagName === "SELECT" ? "choice" as const : type === "range" ? "range" as const : type === "time" ? "time" as const
        : item.tagName === "TEXTAREA" || ["text", "search", "password"].includes(type) ? "text" as const : "press" as const,
      off: off ? reason.find(Boolean) ?? "" : null,
      chosen: item.hasAttribute("aria-current") && item.getAttribute("aria-current") !== "false" ||
        item.getAttribute("aria-pressed") === "true" || item.getAttribute("aria-selected") === "true" ||
        type === "radio" && (item as HTMLInputElement).checked
    }];
  });
}, selector);

// All that an operator could notice: the page, its fields, the address, what is remembered and the focus.
// Scrolling is left out: the browser scrolls to a control before it is pressed, so a dead one would seem to work.
const look = (page: Page, index: number) => page.evaluate(index => {
  const probe = document.querySelector(`[data-probe="${index}"]`);
  const fields = [...document.querySelectorAll<HTMLInputElement>("input, select, textarea")].map(item => `${item.value}${item.checked}`);
  const focus = document.activeElement;
  const page = JSON.stringify([document.body.innerHTML.replace(/ data-probe="\d+"/g, ""), fields, location.hash, document.title,
    JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
  // A press always focuses the control itself. Only another place is an effect.
  return { page, focus: !focus || focus === document.body || focus === probe ? "" : focus.outerHTML.slice(0, 300) };
}, index);
type Look = Awaited<ReturnType<typeof look>>;
const same = (before: Look, after: Look) => before.page === after.page && (!after.focus || before.focus === after.focus);

// These do nothing while everything is already as they would make it. Something else is changed first, then they must work.
const undone: [name: RegExp, change: (page: Page) => Promise<void>][] = [
  [/^Reset$/, page => page.getByRole("button", { name: "Simulate" }).click()
    .then(() => page.getByRole("menuitem", { name: /^Show another key/ }).first().click())],
  [/^Search$/, page => page.getByRole("searchbox").fill("canyon")],
  [/^Clear form$/, page => page.getByRole("form", { name: "New task" }).getByLabel("Title").fill("canyon", { timeout: 3000 })],
  [/^Fit$/, page => page.getByRole("button", { name: "Zoom in" }).click()],
  [/^Iris$/, page => page.getByRole("main").getByRole("button", { name: "Flint", exact: true }).first().click()]
];

// Within 3 seconds nothing may lie over a control that can be pressed. When it is free and the
// press still took longer, the machine is slow, and it gets more time.
async function press(target: Locator) {
  try {
    await target.click({ timeout: 3000 });
  } catch (error) {
    const free = await target.evaluate(item => {
      const box = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }, undefined, { timeout: 3000 }).catch(() => false);
    if (!free) throw error;
    await target.click({ timeout: 15_000 });
  }
}

// The same for every field, also for one of a password. It is nobody's.
const madeUp = "canyon";
async function use(page: Page, control: Control) {
  const target = page.locator(`[data-probe="${control.index}"]`);
  // The skip link is only drawn while the keyboard is on it.
  if (control.kind === "link") return target.press("Enter");
  if (control.kind === "text") return target.fill(madeUp);
  if (control.kind === "time") return target.fill("03:15");
  if (control.kind === "range") {
    await target.press("ArrowLeft");
    return;
  }
  if (control.kind === "choice") {
    const other = await target.evaluate((item: HTMLSelectElement) => [...item.options].find(option => !option.selected && !option.disabled)?.value);
    if (other !== undefined) await target.selectOption(other);
    return;
  }
  // The operator presses the label of a control that is drawn as its label.
  const box = await target.boundingBox();
  if (box && box.width > 2) return press(target);
  await press(target.locator("xpath=ancestor::label[1]"));
}

// The kind of the notice that still lies over the control after the page was scrolled to show it.
const underNotice = (page: Page, index: number) => page.evaluate(index => {
  const item = document.querySelector(`[data-probe="${index}"]`)!;
  if (!document.querySelector(".notice") || item.closest(".notice, [role=dialog], [role=menu]")) return null;
  const box = () => item.getBoundingClientRect();
  const over = () => document.elementFromPoint(box().x + box().width / 2, box().y + box().height / 2)?.closest<HTMLElement>(".notice");
  if (box().bottom > innerHeight || box().top < 0 || over()) item.scrollIntoView({ block: "center" });
  return over()?.dataset.tone ?? null;
}, index);

// A control that was unavailable or already chosen has to be used when another step changes that.
const state = (item: Control) => `${item.key} ${item.off === null ? "on" : "off"} ${item.chosen}`;

// Uses the controls of a section once, then everything that this opened, up to the given depth.
// Controls with the same name, tag and place in a section count as one.
// Each path starts from the untouched scenario.
export async function crawl(page: Page, design: Variation, section: Section, scenario: Scenario,
  { depth, frame, done, role = "machine" }: { depth: number; frame: boolean; done: Set<string>; role?: Exclude<Role, "stricter"> }): Promise<Crawl> {
  const result: Crawl = { tried: 0, off: 0, never: [], chosen: 0, outside: [], confirmed: [], stuck: [], dead: [] };
  let rolePicked = false;
  const elsewhere: Section = section === "Settings" ? "Machines" : "Settings";
  const start = async () => {
    // Leaving the section and the design drops what only the view remembers. Reset restores the scenario.
    await page.keyboard.press("Escape");
    await page.evaluate(({ away, home }) => {
      localStorage.clear();
      sessionStorage.clear();
      document.querySelectorAll<HTMLElement>(".shell-bar .bar-button").forEach(item => { if (item.textContent?.trim() === "Reset") item.click(); });
      location.hash = away;
      return new Promise<void>(done => setTimeout(() => {
        location.hash = home;
        setTimeout(done, 30);
      }, 30));
    }, { away: `#/${design === "A" ? "B" : "A"}/${slug(elsewhere)}/${slug(scenario)}`, home: address(design, section, scenario).slice(1) });
    await ready(page, design, section, scenario);
    // Reset keeps the choice of whose page the preview shows. As in a remote browser some controls are off.
    if (role === "remote" && (rolePicked || !await afar(page).count())) {
      // Its address says whose page it is. The stricter view does not show in the page, so the choice is remembered here.
      rolePicked = false;
      await page.reload();
      await ready(page, design, section, scenario);
      await afar(page).waitFor();
    } else if (role === "machine" && await afar(page).count()) {
      await page.getByRole("button", { name: "Simulate" }).click();
      await page.getByRole("menuitem", { name: /^Show the page at the machine/ }).click();
      await afar(page).waitFor({ state: "detached" });
    }
    // Otherwise the skip link, which only moves the focus, would seem to do nothing.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  };
  const off = new Map<string, string>(), available = new Set<string>();
  await start();
  const queue = (await list(page)).filter(item => frame || !item.frame).map(item => [item]);
  while (queue.length) {
    const path = queue.shift()!, control = path.at(-1)!;
    // The frame is the same everywhere. Anything else is tried again in each section.
    const mark = control.frame ? state(control) : `${section} ${state(control)}`;
    if (done.has(mark)) continue;
    done.add(mark);
    const names = path.map(item => item.name);
    if (control.off !== null) {
      result.off++;
      off.set(control.key, names.join(" > "));
      if (!control.off) result.dead.push({ path: names, why: "unavailable without a reason" });
      continue;
    }
    available.add(control.key);
    if (control.chosen) { result.chosen++; continue; }
    // Following it would leave the preview. The operator has to choose that.
    if (control.kind === "outside") { result.outside.push(control.name); continue; }
    await start();
    let shown = await list(page), found: Control | undefined, before: Look | undefined;
    try {
      for (const step of path) {
        found = shown.find(item => item.key === step.key && item.index === step.index) ?? shown.find(item => item.key === step.key);
        if (!found) break;
        before = await look(page, found.index);
        const over = await underNotice(page, found.index);
        if (over) {
          result[over === "ok" ? "confirmed" : "stuck"].push(names.join(" > "));
          await page.locator(".notice").getByRole("button", { name: /^Dismiss/ }).first().click();
          before = await look(page, found.index);
        }
        await use(page, found);
        rolePicked ||= /^Show (the page|it with)/.test(found.name);
        await page.waitForTimeout(25);
        if (step !== control) shown = await list(page);
      }
      if (!found) { result.dead.push({ path: names, why: "not there again on the same way" }); continue; }
      result.tried++;
      let after = await look(page, found.index);
      // A simulated answer can take a moment.
      for (let wait = 0; same(before!, after) && wait < 8; wait++) {
        await page.waitForTimeout(100);
        after = await look(page, found.index);
      }
      const change = same(before!, after) && undone.find(([name]) => name.test(control.name))?.[1];
      if (change) {
        await change(page);
        const again = (await list(page)).find(item => item.key === control.key)!;
        before = await look(page, again.index);
        await use(page, again);
        await page.waitForTimeout(150);
        after = await look(page, again.index);
      }
      if (same(before!, after)) result.dead.push({ path: names, why: "nothing changed" });
      else if (path.length < depth && !change) {
        const known = new Set(shown.map(state));
        // Another section or design is a cell of its own.
        if (await page.evaluate(() => location.hash) === address(design, section, scenario).slice(1)) {
          queue.push(...(await list(page)).filter(item => !known.has(state(item)) && (frame || !item.frame))
            .map(item => [...path, item]));
        }
      }
    } catch (error) {
      result.dead.push({ path: names, why: `could not be used: ${(error as Error).message.split("\n").slice(0, 1)}` });
    }
  }
  result.never = [...off].filter(([key]) => !available.has(key)).map(([, name]) => name);
  return result;
}
