// The workspace on a phone: what opens above a page, long names, large letters, the map and the touch.
// That every page fits is in matrix.spec.ts, for each design, scenario and width.
//
//   npx playwright test -c e2e/full.config.ts e2e/widths.spec.ts
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Connection } from "../src/contracts";
import { broken, covered, cut, dots, inside, isFree, low, sideways, staysFree, wide } from "./support/audit";
import { byPassword, goTo, larger, longest, longName, longWord, named, offlineAs, open, ready, sections, shortSizes, unconnected as connections, sizeName, variations, type Section, type Variation } from "./support/cells";

const height = 844, roles = ["remote", "machine"] as const;
// An approval from a remote browser takes a proof, and the line about it comes.
async function prove(page: Page, design: Variation) {
  await open(page, design, "Approvals", "Approvals pending", "remote");
  await page.getByRole("button", { name: /Start merge work/ }).click();
  await page.getByRole("main").getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Seen");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/No touch for most actions until/)).toBeVisible();
}
for (const design of variations) test(`${design} at 360: the minutes of a proof and “End now” stand in the window`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height });
  await prove(page, design);
  for (const name of ["End now", "Freeze all"]) await inside(page, name);
  expect(await page.getByRole("button", { name: "End now" }).evaluate(item => item.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect(await low(page)).toEqual([]);
});

// The bar is as on the page of the service: without the controls of the preview, and with the button that only the service's
// page has. path-designs.live.ts looks at the same through the relay.
async function asOnTheService(page: Page) {
  await page.addStyleTag({ content: ".scenario, .shell-bar > .bar-button { display: none !important; }" });
  await page.locator(".bar-end").evaluate(item => {
    const button = document.createElement("button");
    button.className = "bar-button";
    button.textContent = "This browser";
    item.append(button);
  });
  return ["Freeze all", "This browser", "End now"].map(name => page.locator(".shell-bar").getByRole("button", { name, exact: true }));
}
for (const size of shortSizes) for (const design of variations) {
  test(`${design} at ${sizeName(size)}: “Freeze all”, “This browser” and “End now” stay in the window of every section`,
    design === "D" && size.width === 360 ? { tag: "@smoke" } : {}, async ({ page }) => {
      await page.setViewportSize(size);
      await prove(page, design);
      const controls = await asOnTheService(page);
      for (const section of sections) await test.step(section, async () => {
        await goTo(page, section);
        await expect(page.getByText(/^(Reading|Loading)\b/)).toHaveCount(0);
        await staysFree(page, controls);
        expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
        expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
        expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
        expect.soft(await low(page), "too low for a finger").toEqual([]);
        expect.soft(await dots(page), "a button ends in dots").toEqual([]);
        // It gives way to the bar, but something of it can still be read.
        expect.soft(await page.getByRole("main").evaluate(item => item.clientHeight), "the height of the section").toBeGreaterThanOrEqual(200);
      });
    });
}

// While the view is old the bar has a line more, and the connection says why. These are the words of live/remote/source.ts.
// The frame may scroll a little then, but not so far that a button leaves the window.
const unconnected: [name: string, connection: Connection, line: RegExp][] = [
  ["Updating", { state: "reconnecting", cause: "view", connected: true, reason: "Updating. What you see can be two minutes old." }, /^Updating\. What you see is from/],
  ["lost", { state: "reconnecting", reason: "The connection to the computer was lost. Connecting again." }, /^Old data\./]
];
for (const [name, connection, line] of unconnected) for (const size of shortSizes) for (const design of variations) {
  test(`${design} at ${sizeName(size)}, ${name}: the three buttons stay in the window, and the reason has a row of its own`, async ({ page }) => {
    await page.setViewportSize(size);
    let replaced = 0;
    await page.route(/\/src\/preview\/source\.ts/, async route => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: (await answer.text()).replace(/const offline = \{[^}]*\}/, () => { replaced++; return `const offline = ${JSON.stringify(connection)}`; }) });
    });
    await prove(page, design);
    expect(replaced, "the connection of the preview was replaced").toBe(1);
    await page.getByRole("button", { name: "Simulate" }).click();
    await page.getByRole("menuitem", { name: "Take the workspace service offline" }).click();
    await expect(page.locator(".stale")).toHaveText(line);
    const controls = await asOnTheService(page);
    for (const section of sections) await test.step(section, async () => {
      await goTo(page, section);
      const frame = page.locator(".frame");
      await frame.evaluate(item => { item.scrollTop = 0; });
      for (const control of controls) await isFree(control);
      const [designs, reason, bar] = await Promise.all([".designs", ".connection", ".shell-bar"].map(async what => (await page.locator(what).boundingBox())!));
      expect.soft(reason!.y, "the reason stands below the designs").toBeGreaterThanOrEqual(designs!.y + designs!.height);
      expect.soft(reason!.width, "the reason has the whole row").toBeGreaterThanOrEqual(bar!.width - 17);
      await page.getByRole("main").evaluate(item => { for (const box of [item, item.closest(".frame")!]) box.scrollTop = box.scrollHeight; });
      for (const control of controls) await isFree(control);
      expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
      expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
    });
  });
}

// With letters twice as large the frame scrolls, and the bar goes with it. At the top of the page both stops have to be in
// the smallest window all the same, with the longest name of a workspace and beside the button "Needs you".
for (const design of variations) test(`${design} at 360x560 with letters twice as large: “Freeze all” and “This browser” are in the window at the start`,
  design === "D" ? { tag: "@smoke" } : {}, async ({ page }) => {
    for (const [state, name] of [["connected", longName], ["Updating", longName], ["lost", longName], ["lost", longWord]] as const) await test.step(`${state}, ${name}`, async () => {
      await page.unrouteAll();
      await page.goto("about:blank");
      await page.setViewportSize({ width: 360, height: 560 });
      const found = await named(page, name), goOffline = state === "connected" ? null : await offlineAs(page, connections[state]);
      await page.goto(`/?remote#/${design}/tasks/approvals-pending`);
      await expect(page.getByRole("main", { name: "Tasks", exact: true })).toBeVisible({ timeout: 20_000 });
      await goOffline?.();
      const [freeze, browser] = await asOnTheService(page);
      await larger(page);
      await page.locator(".frame").evaluate(item => { item.scrollTop = 0; });
      for (const control of [page.locator(".shell-bar").getByRole("button", { name: /^Needs you/ }), freeze!, browser!]) await isFree(control);
      expect.soft(await page.locator(".bar-first").innerText()).toContain(name);
      expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
      expect.soft(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
      if (name === longName) expect.soft((await broken(page)).filter(item => /synthetic|bar-/.test(item)), "a word of the bar is broken").toEqual([]);
      found();
    });
  });

// "End now" comes after them and can lie below the window. It has to be there after scrolling.
for (const design of variations) test(`${design} at 360x560 with letters twice as large: “End now” can be scrolled to`, async ({ page }) => {
  for (const state of ["connected", "Updating", "lost"] as const) await test.step(state, async () => {
    await page.unrouteAll();
    await page.goto("about:blank");
    await page.setViewportSize({ width: 360, height: 560 });
    const goOffline = state === "connected" ? null : await offlineAs(page, connections[state]);
    await prove(page, design);
    await goOffline?.();
    const end = (await asOnTheService(page))[2]!;
    await larger(page);
    await page.locator(".frame").evaluate(item => { item.scrollTop = 0; });
    await end.scrollIntoViewIfNeeded();
    await isFree(end);
  });
});

// What opens above the page: the dialogs of the actions that matter most, and every menu of the page.
const actions: [name: string, section: Section, act: (page: Page) => Promise<void>][] = [
  ["Start a working session", "Agents", page => page.getByRole("button", { name: /^Start a working session for client/ }).first().click()],
  ["Change role or position", "Agents", async page => {
    await page.getByRole("button", { name: "Actions for Iris" }).click();
    await page.getByRole("menuitem", { name: "Change role or position" }).click();
  }],
  ["Add an agent", "Agents", page => page.getByRole("button", { name: "Add an agent" }).click()],
  ["Extend", "Machines", page => page.getByRole("button", { name: /^Extend the working session of/ }).first().click()],
  ["Revoke", "Machines", page => page.getByRole("button", { name: /^Revoke the working session of/ }).first().click()],
  ["Freeze all", "Overview", page => page.locator(".shell-bar").getByRole("button", { name: "Freeze all" }).click()]
];
const menus: [name: string, section: Section, trigger: string | RegExp][] = [
  ["Simulate", "Overview", "Simulate"], ["an agent", "Agents", /^Actions for/], ["a task", "Tasks", /^Actions for/]
];
const fits = async (page: Page, what: Locator) => {
  await expect(what).toBeVisible();
  // The place is known once the opening has ended.
  await what.evaluate(item => Promise.all(item.getAnimations().map(play => play.finished)));
  const box = (await what.boundingBox())!, size = page.viewportSize()!;
  expect.soft([box.x >= 0, box.y >= 0, box.x + box.width <= size.width, box.y + box.height <= size.height], `inside the window: ${JSON.stringify(box)}`).toEqual([true, true, true, true]);
  expect.soft(await wide(page), "something scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  expect.soft(await low(page), "too low for a finger").toEqual([]);
  expect.soft(await dots(page), "a button ends in dots").toEqual([]);
  expect.soft(await broken(page), "a word is broken").toEqual([]);
};
for (const width of [360, 390, 430]) for (const design of variations) {
  test(`${design} at ${width}: the dialogs fit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const [name, section, act] of actions) await test.step(name, async () => {
      await open(page, design, section, "Normal day", "machine");
      await act(page);
      await fits(page, page.getByRole("dialog"));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    });
  });
  test(`${design} at ${width}: the menus fit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const [name, section, trigger] of [...menus, ...design === "D" ? [["your actions", "Overview", /Your actions/i] as const] : []]) await test.step(name, async () => {
      await open(page, design, section, "Normal day", "machine");
      const all = page.locator(".frame").getByRole("button", { name: trigger });
      // The first and the last: one opens downwards, the other has less room.
      for (const at of [all.first(), all.last()]) {
        await at.click();
        await fits(page, page.getByRole("menu"));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toBeHidden();
      }
    });
  });
}

// The dialogs of a decision on the phone of a remote browser, with nothing written and with the longest note.
for (const width of [360, 390]) for (const design of variations) {
  test(`${design} at ${width}: approving, confirming and rejecting from a remote browser fit`, design === "A" && width === 360 ? { tag: "@smoke" } : {}, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, design, "Approvals", "Approvals pending", "remote");
    const dialog = page.getByRole("dialog"), field = dialog.getByRole("textbox"), off = "aria-disabled";
    const long = "Looked at every page of it on this phone. ".repeat(6).slice(0, 239) + ".";
    for (const [request, name, starts, needsNote] of [[/Start merge work/, "Approve", "", false], [/Confirm the deploy result/, "Confirm result", "", true], [/Start merge work/, "Reject", "Rejected for now.", true]] as const) await test.step(name, async () => {
      await page.getByRole("main").getByRole("button", { name: request }).click();
      await page.locator(".ap-request").getByRole("button", { name, exact: true }).click();
      const confirm = dialog.getByRole("button", { name, exact: true });
      await expect(field).toHaveValue(starts);
      await fits(page, dialog);
      // All of it can be read in the field, without scrolling in it.
      if (starts) expect(await field.evaluate(item => [item.scrollWidth - item.clientWidth, item.scrollHeight - item.clientHeight])).toEqual([0, 0]);
      await field.fill("");
      if (needsNote) await expect(confirm).toHaveAttribute(off, "true");
      else await expect(confirm).not.toHaveAttribute(off);
      await field.fill(long);
      await expect(confirm).not.toHaveAttribute(off);
      await fits(page, dialog);
      for (const button of [confirm, dialog.getByRole("button", { name: "Keep as is" })]) {
        await button.scrollIntoViewIfNeeded();
        await isFree(button);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });
    // And one of each goes: a rejection as it stands there, and an approval with nothing written.
    for (const [name, request] of [["Reject", /Start research work/], ["Approve", /Start merge work/]] as const) {
      await page.getByRole("main").getByRole("button", { name: request }).click();
      await page.locator(".ap-request").getByRole("button", { name, exact: true }).click();
      await dialog.getByRole("button", { name, exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Confirmed by the service.")).toBeVisible();
      await expect(page.getByRole("main").getByRole("button", { name: request })).toHaveCount(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
  });
}

// Dialogs of every kind, with a proof and without one, in the smallest windows and with large letters. Each opens once and
// then gets each window, because a phone is turned while a dialog is open too.
const approving = async (page: Page, name: string) => {
  await page.getByRole("button", { name: /Start merge work/ }).first().click();
  await page.getByRole("main").getByRole("button", { name, exact: true }).click();
};
const every: [name: string, address: string, act: (page: Page) => Promise<void>, password?: true][] = [
  ["Approve", "/?remote#/X/approvals/approvals-pending", page => approving(page, "Approve")],
  ["Approve with a password", "/?remote#/X/approvals/approvals-pending", page => approving(page, "Approve"), true],
  ["Reject", "/?remote#/X/approvals/approvals-pending", page => approving(page, "Reject")],
  ["Extend with a password", "/?remote#/X/machines/normal-day", page => page.getByRole("button", { name: /^Extend the working session of/ }).first().click(), true],
  ["Revoke all", "/?remote&screen=no-view-connected#/X/overview", page => page.getByRole("button", { name: "Revoke all" }).click()],
  ["Freeze all before a view", "/?remote&screen=no-view-connected#/X/overview", page => page.getByRole("button", { name: "Freeze all" }).click()],
  ["Freeze all", "/#/X/overview/normal-day", page => page.locator(".shell-bar").getByRole("button", { name: "Freeze all" }).click()],
  ["Trust a machine", "/#/X/machines/paired-computers", async page => {
    const trust = page.getByRole("button", { name: /^Trust / }), machines = page.locator(".machine-pick");
    await expect(machines.first()).toBeVisible();
    for (const machine of await machines.all()) if (!await trust.count()) await machine.click();
    await trust.first().click();
  }],
  ["Mark as my own computer", "/#/X/machines/your-own-computers", async page => {
    await page.getByRole("button", { name: "Design PC", exact: true }).click();
    await page.getByRole("button", { name: "Mark Design PC as my own computer" }).click();
  }]
];
// What of the dialog can be brought into sight, and what stays there meanwhile.
const reached = (page: Page) => page.evaluate(() => {
  const dialog = document.querySelector<HTMLElement>(".dialog")!, body = dialog.querySelector<HTMLElement>(".dialog-body")!;
  const start = () => { dialog.scrollTop = 0; body.scrollTop = 0; };
  const free = (item: Element) => {
    const box = item.getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.top >= -.5 && box.left >= -.5 && box.bottom <= innerHeight + .5 && box.right <= innerWidth + .5 && !!top && (item.contains(top) || !!top.closest("label")?.contains(item));
  };
  // Every line of a text has to be on top, not only the box around it.
  const whole = (item: Element) => {
    const range = document.createRange();
    range.selectNodeContents(item);
    return [...range.getClientRects()].filter(box => box.width > 1).every(box => [box.top + 3, box.bottom - 3].every(y => item.contains(document.elementFromPoint(box.x + 3, y) ?? null)));
  };
  const said = (item: HTMLElement) => (item.closest("label")?.textContent ?? item.textContent ?? "").trim();
  const controls = [...dialog.querySelectorAll<HTMLElement>("button, input, textarea, select")], buttons = controls.filter(item => item.closest(".dialog-actions"));
  // The title, and beside a title that names nothing the row with the action.
  const about = [...dialog.querySelectorAll(".dialog-head > .dialog-title, .dialog-about dd")];
  start();
  const atOnce = buttons.every(free), scrolls = dialog.scrollHeight - dialog.clientHeight, side = dialog.scrollWidth - dialog.clientWidth;
  const away: string[] = [], hidden: string[] = [];
  for (const item of controls) {
    start();
    if (item.matches("input[type=password]")) item.focus();
    item.scrollIntoView({ block: "nearest" });
    if (!free(item)) away.push(said(item));
    if (item.closest(".dialog-actions, .dialog-proof") && !about.every(whole)) hidden.push(said(item));
  }
  start();
  return { away, hidden, atOnce, scrolls, side, about: about.length, body: body.clientHeight, all: body.scrollHeight };
});
const small = [{ width: 360, height: 560 }, { width: 360, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }];
for (const design of variations) for (const letters of ["usual", "twice as large"] as const) {
  test(`${design}, letters ${letters}: every control of every dialog can be reached, and what it is about stays in sight`, design === "B" ? { tag: "@smoke" } : {}, async ({ page }) => {
    for (const [name, address, act, password] of every) await test.step(name, async () => {
      const large = letters !== "usual";
      await page.unrouteAll();
      if (password) await byPassword(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("about:blank");
      await page.goto(address.replace("X", design));
      await act(page);
      // What comes with the request for the proof moves the buttons down.
      if (name.startsWith("Approve")) await expect(page.getByText(/^After it, most actions need no touch here/)).toBeVisible();
      if (password) await expect(page.getByLabel("Your password")).toBeVisible();
      if (large) await larger(page);
      for (const size of [...small, ...large ? [] : [{ width: 360, height: 300 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]]) {
        await page.setViewportSize(size);
        const now = await reached(page), at = `${name} at ${sizeName(size)}`;
        expect.soft({ away: now.away, hidden: now.hidden, side: now.side }, at).toEqual({ away: [], hidden: [], side: 0 });
        expect.soft(now.about, `${at}: what stays at the top`).toBe(/^(Approve|Reject)/.test(name) ? 2 : /^(Revoke all|Freeze all before a view)$/.test(name) ? 0 : 1);
        // Two lines and more, unless the whole text is shorter.
        expect.soft(now.body, `${at}: some lines of the text`).toBeGreaterThanOrEqual(Math.min(now.all, large ? 190 : 47));
        // At the usual size the buttons are there without scrolling. The lowest window has no room for that below a password.
        if (!large && !(password && size.height === 300)) expect.soft([now.atOnce, now.scrolls], `${at}: the buttons are in sight at once`).toEqual([true, 0]);
      }
    });
  });
}

// See longest in support/cells.ts.
for (const width of [360, 390]) for (const design of variations) for (const role of roles) test(`${design} at ${width}, ${role}: the longest names and folders break inside the page`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const replaced = await longest(page);
  for (const section of sections) await test.step(section, async () => {
    await open(page, design, section, "Normal day", role);
    expect.soft(await wide(page), "the page or the section scrolls sideways").toBeLessThanOrEqual(0);
    expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
    await inside(page, "Freeze all");
  });
  replaced();
});

// The browser's letters at twice their size. The bar and the navigation may not take the height of the page.
// The numbers are what each design had before it was made to fit a phone.
const kept = { A: 507, B: 248, C: 258, D: 576 } as const;
for (const design of variations) test(`${design} at 390 with letters twice as large: the page keeps its height`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height });
  await open(page, design, "Overview", "Normal day", "remote");
  // The controls of the preview are not on the page of the service.
  await page.addStyleTag({ content: "html { font-size: 200%; } .scenario, .shell-bar > .bar-button { display: none !important; }" });
  for (const section of sections) await test.step(section, async () => {
    if (section !== "Overview") await goTo(page, section);
    await ready(page, design, section, "Normal day");
    expect.soft(await page.getByRole("main").evaluate(item => item.clientHeight), "the height of the section")
      .toBeGreaterThanOrEqual(design === "D" && section === "Overview" ? 645 : kept[design]);
    expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
    expect.soft(await page.locator(".frame").evaluate(item => item.scrollWidth - item.clientWidth), "the frame scrolls sideways").toBeLessThanOrEqual(0);
    expect(await covered(page), "the bar lies over the page").toBeLessThanOrEqual(0.5);
    // Not all of it at once: then the bar with “Freeze all” would scroll away with the page.
    expect.soft(await page.getByRole("main").evaluate(item => item.clientHeight), "the height of the section").toBeLessThanOrEqual(height);
    // The end of the page can be scrolled into the window.
    await page.getByRole("main").evaluate(item => { item.scrollTop = item.scrollHeight; item.scrollIntoView({ block: "end" }); });
    expect.soft(await page.getByRole("main").evaluate(item => item.getBoundingClientRect().bottom - innerHeight), "below the window").toBeLessThanOrEqual(0.5);
  });
});

for (const design of variations) test(`${design} at 360: a card of an agent folds, and a machine shows every value under its name`, async ({ page }) => {
  await page.setViewportSize({ width: 360, height });
  await open(page, design, "Agents", "Normal day", "machine");
  const cards = await page.locator(".agent-card").evaluateAll(list => list.map(card => {
    const box = (what: string) => card.querySelector(what)!.getBoundingClientRect();
    return { below: box(":scope > .chip").top >= box(".agent-pick").bottom - 1, beside: box(":scope > .btn").left >= box(".agent-pick").right };
  }));
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.filter(card => !card.below || !card.beside)).toEqual([]);

  await open(page, design, "Machines", "Normal day", "machine");
  const rows = await page.locator(".machines-table").evaluate(table => {
    const heads = [...table.querySelectorAll("thead th")].slice(1).map(head => head.textContent!.trim()), area = document.querySelector("main")!.getBoundingClientRect();
    return [...table.querySelectorAll("tbody tr")].map(row => {
      const cells = [...row.querySelectorAll("td")].map(cell => ({ cell, box: cell.getBoundingClientRect() }));
      return { heads, shown: cells.map(({ cell }) => getComputedStyle(cell, "::before").content.replaceAll('"', "")),
        out: cells.filter(({ cell, box }) => !cell.textContent!.trim() || box.height < 30 || box.left < area.left || box.right > area.right || !cell.checkVisibility()).length };
    });
  });
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toEqual({ heads: row.shown, shown: row.shown, out: 0 });
  expect(rows[0]!.shown).toHaveLength(6);
});

// The arrow keys move the focus in the map without scrolling the page.
const places = (page: Page) => page.locator(".c-frame [data-place]");
const focused = (page: Page) => page.evaluate(() => {
  const box = document.activeElement!.getBoundingClientRect(), frame = document.querySelector(".c-frame")!.getBoundingClientRect(), main = document.querySelector("main")!;
  const area = main.getBoundingClientRect();
  return { place: (document.activeElement as HTMLElement).dataset.place, frame: [frame.x, frame.y], scrolled: [main.scrollTop, scrollY],
    seen: box.top >= area.top - 1 && box.bottom <= area.bottom + 1 && box.left >= frame.left - 1 && box.right <= frame.right + 1 };
});
async function around(page: Page, each: (now: Awaited<ReturnType<typeof focused>>) => void) {
  await page.locator(".c-frame [data-place][tabindex='0']").focus();
  await page.keyboard.press("Home");
  const met = new Set<string>();
  for (const key of ["ArrowUp", "ArrowUp", "ArrowRight", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) {
    await page.keyboard.press(key);
    await expect.poll(async () => (await focused(page)).seen, key).toBe(true);
    const now = await focused(page);
    met.add(now.place!);
    each(now);
  }
  expect(met.size).toBeGreaterThan(5);
}
test("C at 390: the page follows the arrow keys into a map that lies half below it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height });
  await open(page, "C", "Overview", "Normal day", "remote");
  await expect(places(page).first()).toBeAttached();
  const main = page.getByRole("main");
  for (const share of [0, .5, 1]) {
    // The top, the bottom, and between them.
    await main.evaluate((item, share) => { item.scrollTop = share * item.scrollHeight; }, share);
    await around(page, () => {});
  }
  // With the focus in the map, the page is moved away by hand. The next arrow brings it back.
  await main.evaluate(item => { item.scrollTop = 0; });
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await focused(page)).seen).toBe(true);
});
test("C at 1280: the arrow keys move nothing but the focus", async ({ page }) => {
  await open(page, "C", "Overview", "Normal day", "remote");
  await expect(places(page).first()).toBeAttached();
  const { frame } = await focused(page);
  await around(page, now => expect([now.frame, now.scrolled]).toEqual([frame, [0, 0]]));
});

test.describe("a screen that is touched", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 } });
  test("has controls for a finger at 1280 too, and a mouse has the small ones", async ({ page, browser }) => {
    const other = await browser.newPage({ hasTouch: false, isMobile: false, viewport: { width: 1280, height: 800 }, baseURL: test.info().project.use.baseURL });
    for (const at of [page, other]) await open(at, "A", "Tasks", "Normal day", "machine");
    const high = (at: Page) => at.getByRole("button", { name: "New task" }).evaluate(item => item.getBoundingClientRect().height);
    expect([await high(page), await high(other)]).toEqual([44, 32]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await other.close();
  });
});
