import { expect, type Locator, type Page } from "@playwright/test";

// WCAG 2.2 AA, 1.4.3. Large is 24 px, or 18.66 px and bold.
export const threshold = { text: 4.5, large: 3 } as const;

export type Low = { text: string; ratio: number; needs: number; front: string; back: string; where: string };
export type Contrast = {
  measured: number;
  // The lowest ratio of text that is not in an unavailable control.
  lowest: Low | null;
  failing: Low[];
  // The texts that were asked for by name.
  named: Low[];
  // Unavailable controls. WCAG exempts them, so they are reported and never fail.
  inactive: number | null;
};

// Measures every piece of text that is drawn now, against what is painted behind it.
export function contrast(page: Page, names: string[] = []): Promise<Contrast> {
  return page.evaluate(({ limits, names }) => {
    type Colour = [number, number, number, number];
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const known = new Map<string, Colour>();
    // The canvas reads every colour notation that a computed style can hold.
    const parse = (text: string): Colour => {
      let colour = known.get(text);
      if (!colour) {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = "#000";
        canvas.fillStyle = text;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
        known.set(text, colour = [r!, g!, b!, a! / 255]);
      }
      return colour;
    };
    const over = (top: Colour, below: Colour): Colour =>
      [0, 1, 2].map(i => top[i]! * top[3] + below[i]! * (1 - top[3])).concat(1) as Colour;
    const light = (colour: Colour) => {
      const [r, g, b] = colour.slice(0, 3).map(part => part / 255)
        .map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
      return .2126 * r! + .7152 * g! + .0722 * b!;
    };
    const ratio = (a: Colour, b: Colour) => {
      const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
      return (high! + .05) / (low! + .05);
    };
    const colours = /(?:rgba?|color|oklab|oklch|lab|lch|hsla?)\((?:[^()]|\([^()]*\))*\)/g;
    const chain = (element: Element) => {
      const list: Element[] = [];
      for (let at: Element | null = element; at; at = at.parentElement) list.push(at);
      return list;
    };
    // Every ground that can be behind the text. A pattern gives one for each of its colours.
    const grounds = (layers: Element[]) => {
      let list: Colour[] = [[255, 255, 255, 1]];
      for (const layer of [...layers].reverse()) {
        const style = getComputedStyle(layer);
        const plain = parse(style.backgroundColor);
        // A strip at an edge, such as the glow of a list that goes on, is not the ground of its text.
        const pattern = style.backgroundRepeat.includes("no-repeat") ? []
          : (style.backgroundImage.match(colours) ?? []).map(parse);
        list = list.map(below => over(plain, below));
        if (pattern.length) list = [...list, ...pattern.flatMap(colour => list.map(below => over(colour, below)))].slice(0, 64);
      }
      return list;
    };
    // Without this, elements that take no pointer are missing from the stack.
    const all = document.createElement("style");
    all.textContent = "* { pointer-events: auto !important; }";
    document.head.append(all);
    const name = (element: Element) => element.tagName.toLowerCase() +
      (typeof element.className === "string" && element.className ? "." + element.className.trim().split(/\s+/).join(".") : "");
    const result: { measured: number; lowest: Low | null; failing: Low[]; named: Low[]; inactive: number | null } =
      { measured: 0, lowest: null, failing: [], named: [], inactive: null };
    const measure = (element: Element, text: string, box: DOMRect, front: string) => {
      const style = getComputedStyle(element);
      if (!box.width || !box.height || style.visibility !== "visible" || element.closest(".sr-only")) return;
      const parents = chain(element);
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const stack = document.elementsFromPoint(x, y);
      const at = stack.indexOf(element);
      // On screen, count also what lies behind without being a parent, such as a line under a label.
      const layers = at >= 0 ? stack.slice(at) : parents;
      const opacity = parents.reduce((value, item) => value * Number(getComputedStyle(item).opacity), 1);
      if (opacity === 0) return;
      const colour = parse(front);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700;
      const needs = large ? limits.large : limits.text;
      let worst = Infinity, back: Colour = [0, 0, 0, 1], shown: Colour = [0, 0, 0, 1];
      for (const ground of grounds(layers)) {
        const seen = over([colour[0], colour[1], colour[2], colour[3] * opacity], ground);
        if (ratio(seen, ground) < worst) { worst = ratio(seen, ground); back = ground; shown = seen; }
      }
      if (element.closest("[aria-disabled=true], :disabled")) {
        result.inactive = Math.min(result.inactive ?? Infinity, worst);
        return;
      }
      result.measured++;
      const print = (value: Colour) => `rgb(${value.slice(0, 3).map(Math.round).join(" ")})`;
      const low: Low = { text: text.trim().slice(0, 60), ratio: Math.floor(worst * 100) / 100, needs,
        front: print(shown), back: print(back), where: parents.slice(0, 3).map(name).join(" < ") };
      if (!result.lowest || low.ratio - low.needs < result.lowest.ratio - result.lowest.needs) result.lowest = low;
      if (worst < needs) result.failing.push(low);
      if (names.includes(low.text)) result.named.push(low);
    };
    type Low = { text: string; ratio: number; needs: number; front: string; back: string; where: string };
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode, element = node.parentElement;
      if (!node.nodeValue?.trim() || !element || element.closest("script, style, option, datalist")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const style = getComputedStyle(element);
      measure(element, node.nodeValue, range.getBoundingClientRect(), element.closest("svg") ? style.fill : style.color);
    }
    for (const field of document.querySelectorAll<HTMLInputElement>("input, textarea, select")) {
      if (["checkbox", "radio", "range"].includes(field.type)) continue;
      const hint = !field.value && field.placeholder;
      const style = getComputedStyle(field, hint ? "::placeholder" : undefined);
      measure(field, hint || field.value || "empty field", field.getBoundingClientRect(), style.color);
    }
    all.remove();
    return result;
  }, { limits: threshold, names });
}

// How far the page itself can be scrolled sideways, in pixels.
export const sideways = (page: Page) =>
  page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth);

// Text cut without a sign that something is missing.
export const cut = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].flatMap(element => {
  const style = getComputedStyle(element);
  const hides = (value: string) => value === "hidden" || value === "clip";
  // One pixel wide or clipped away: text for screen readers only.
  if (element.clientWidth < 2 || style.clipPath !== "none" || element.closest(".sr-only, svg, .react-flow") || !element.textContent?.trim()) return [];
  const x = hides(style.overflowX) && element.scrollWidth - element.clientWidth > 1 && style.textOverflow !== "ellipsis";
  const y = hides(style.overflowY) && element.scrollHeight - element.clientHeight > 1 && style.webkitLineClamp === "none";
  return x || y ? [`${element.tagName.toLowerCase()}.${element.className} "${element.textContent.trim().slice(0, 50)}"`] : [];
}));

export type Walk = {
  stops: number;
  // Controls that neither Tab nor the arrow keys reached.
  missed: string[];
  // Stops that were outside the window, and stops without a visible mark.
  hidden: string[];
  unmarked: string[];
};

const focusable = "a[href], button, input, select, textarea, summary, [tabindex]";
const arrows = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"];

// Goes through the page with Tab as an operator does, from the top to the end.
export async function walk(page: Page): Promise<Walk> {
  await page.evaluate(selector => {
    let count = 0;
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      delete element.dataset.walk;
      if (element.closest("[inert]") || element.matches(":disabled, main") ||
        !element.checkVisibility({ visibilityProperty: true })) continue;
      element.dataset.walk = String(count++);
    }
    (document.activeElement as HTMLElement | null)?.blur();
    // What is outlined without the keyboard says nothing about the focus.
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      delete element.dataset.outlined;
      if (getComputedStyle(element).outlineStyle !== "none") element.dataset.outlined = "";
    }
    // The next Tab starts at the top.
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute("tabindex");
  }, focusable);
  const look = () => page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element || element === document.body) return null;
    // A card or a label can carry the mark for the control in it.
    let marked = false;
    for (let at: HTMLElement | null = element, up = 0; at && up < 5 && !marked; at = at.parentElement, up++) {
      const style = getComputedStyle(at);
      marked = !("outlined" in at.dataset) && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 ||
        /0px 0px 0px 2px/.test(style.boxShadow);
    }
    const box = (element.closest("label") ?? element).getBoundingClientRect();
    return { key: element.dataset.walk ?? "", marked,
      name: `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.closest("label")?.textContent
        ?? element.textContent ?? "").trim().slice(0, 60)}"`,
      inView: box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth };
  });
  const reached = new Set<string>();
  const hidden: string[] = [], unmarked: string[] = [];
  let stops = 0, last = "";
  for (let presses = 0; presses < 600; presses++) {
    await page.keyboard.press("Tab");
    const stop = await look();
    // A time field takes several presses. Any other return means that the end was reached.
    if (!stop || stop.key !== last && reached.has(stop.key)) break;
    if (stop.key === last && stops) continue;
    last = stop.key;
    stops++;
    reached.add(stop.key);
    if (!stop.marked) unmarked.push(stop.name);
    if (!stop.inView) hidden.push(stop.name);
  }
  // The rest must be behind the arrow keys: a choice of radio buttons, or a list or map with one tab stop.
  const rest = () => page.evaluate(known => [...document.querySelectorAll<HTMLElement>("[data-walk]")].filter(item => {
    if (known.includes(item.dataset.walk!)) return false;
    if (item instanceof HTMLInputElement && item.type === "radio") {
      return ![...document.querySelectorAll<HTMLInputElement>(`input[name="${item.name}"]`)]
        .some(other => known.includes(other.dataset.walk!));
    }
    // A region with tabindex -1 only receives the focus. It is no control.
    return item.tabIndex >= 0 || item.matches("a, button, input, select, textarea, summary, [role=row], [role=option]");
  }).map(item => item.dataset.walk!), [...reached]);
  if ((await rest()).length) {
    const open = await page.evaluate(known => [...document.querySelectorAll<HTMLElement>("[data-walk]")]
      // An arrow key would change a field and open a menu.
      .filter(item => known.includes(item.dataset.walk!) && !item.matches("input, select, textarea, [aria-haspopup]"))
      .map(item => item.dataset.walk!), [...reached]);
    while (open.length && (await rest()).length) {
      const from = open.shift()!;
      for (const key of arrows) {
        await page.evaluate(key => document.querySelector<HTMLElement>(`[data-walk="${key}"]`)?.focus(), from);
        await page.keyboard.press(key);
        const stop = await look();
        if (!stop?.key || reached.has(stop.key)) continue;
        reached.add(stop.key);
        open.push(stop.key);
        if (!stop.marked) unmarked.push(stop.name);
        if (!stop.inView) hidden.push(stop.name);
      }
    }
  }
  const missed = await page.evaluate(keys => keys.map(key => {
    const item = document.querySelector<HTMLElement>(`[data-walk="${key}"]`)!;
    return `${item.tagName.toLowerCase()}.${item.className} "${(item.getAttribute("aria-label") ?? item.closest("label")?.textContent
      ?? item.textContent ?? "").trim().slice(0, 60)}"`;
  }), await rest());
  return { stops, missed, hidden, unmarked };
}

// Wholly on the screen, and nothing lies over the middle of it.
export async function isFree(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  expect(await control.evaluate(item => {
    const box = item.getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return item.contains(top) ? "free" : top?.outerHTML.slice(0, 120);
  })).toBe("free");
}

// Free at the top of the section, and still free when the section and the frame around it are scrolled to their ends.
export async function staysFree(page: Page, controls: Locator[]) {
  for (const control of controls) await isFree(control);
  // A frame that scrolls takes the bar with it, and with one more line in the bar it takes the buttons too.
  expect.soft(await page.locator(".frame").evaluate(item => item.scrollHeight - item.clientHeight), "the frame scrolls").toBeLessThanOrEqual(0);
  await page.getByRole("main").evaluate(item => {
    for (const box of [item, item.closest(".frame")!]) box.scrollTop = box.scrollHeight;
  });
  for (const control of controls) await isFree(control);
}

// What else has to hold on a phone.
// A control of the bar at the top, wholly in the window.
export const inside = async (page: Page, name: string) => {
  const box = (await page.locator(".shell-bar").getByRole("button", { name }).boundingBox())!, size = page.viewportSize()!;
  expect(box.x, name).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, name).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height, name).toBeLessThanOrEqual(size.height);
};
// How far anything that holds a page can be scrolled sideways. The frame scrolls too when the letters are large.
export const wide = async (page: Page) => Math.max(await sideways(page), await page.evaluate(() => Math.max(...[...document.querySelectorAll(".frame, main, .dialog, .dialog-body, .menu")]
  .map(item => item.scrollWidth - item.clientWidth))));
// How far the bar at the top lies over what comes after it.
export const covered = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector(".shell-bar")!;
  return bar.getBoundingClientRect().bottom - bar.nextElementSibling!.getBoundingClientRect().top;
});
// Text that ends in dots, although a phone has room below it. Left out: the one line that a row shows of a
// message, of a task or of a reason. It is in full where the row leads, and it ends in dots on a desk too.
export const dots = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main *, .shell-bar *, .dialog *, .menu-item")]
  .filter(item => !item.matches(".msg-row-last, .b-clip, .c-agent-line") && getComputedStyle(item).overflowX !== "visible" && getComputedStyle(item).textOverflow === "ellipsis" && item.clientWidth > 1 && item.scrollWidth - item.clientWidth > 1)
  .map(item => `${item.className} "${item.textContent!.trim()}"`));
// Words that are broken in the middle. That is for long names and folders only, not for a column that is too narrow.
export const broken = (page: Page) => page.evaluate(() => {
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
export const low = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, input, select, textarea, summary, [role=treeitem], [role=option], [role=menuitem]")]
  .filter(item => !item.closest("p") || item.matches(".btn") || item.closest("p")!.textContent!.trim() === item.textContent!.trim())
  .filter(item => item.checkVisibility({ visibilityProperty: true }) && !item.matches(".task-open") && !item.closest(".react-flow"))
  .map(item => ({ item, high: (item.closest("label") ?? item).getBoundingClientRect().height })).filter(({ high }) => high < 43.99)
  .map(({ item, high }) => `${item.tagName.toLowerCase()}.${item.className} ${high} "${(item.getAttribute("aria-label") ?? item.textContent ?? "").trim().slice(0, 40)}"`));
