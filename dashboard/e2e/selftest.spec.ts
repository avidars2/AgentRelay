import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { afar, open, watch } from "./support/cells";
import { crawl } from "./support/dead";

// The other files are only worth something if their checks can fail. This puts one fault of each kind in a page.
test("the page checks find faults put in on purpose", { tag: "@smoke" }, async ({ page }) => {
  await page.route("https://example.invalid/**", route => route.abort());
  const seen = watch(page);
  await open(page, "B", "Settings", "Normal day");
  await page.evaluate(() => {
    fetch("https://example.invalid/x").catch(() => {});
    new WebSocket("ws://127.0.0.1:9/");
    console.error("put in on purpose");
    document.querySelector("main")!.insertAdjacentHTML("beforeend", `<button style="outline:none!important">Unmarked</button>
      <button tabindex="-1">Unreached</button><p style="color:#aaa">faint words</p>
      <p style="width:30px;overflow:hidden;white-space:nowrap">cut words here</p>`);
    document.body.insertAdjacentHTML("beforeend", `<div style="position:absolute;top:0;width:3000px;height:1px"></div>`);
  });
  await expect.poll(() => seen.outside).toEqual(expect.arrayContaining(["https://example.invalid", "ws://127.0.0.1:9"]));
  expect(seen.problems).toContain("error: put in on purpose");
  expect(await sideways(page)).toBeGreaterThan(1000);
  expect(await cut(page)).toEqual([expect.stringContaining("cut words here")]);
  expect((await contrast(page)).failing.map(item => item.text)).toEqual(["faint words"]);
  const walked = await walk(page);
  expect(walked.missed).toEqual([expect.stringContaining("Unreached")]);
  expect(walked.unmarked).toEqual([expect.stringContaining("Unmarked")]);
});

test("the control check finds a dead control, also outside the window", { tag: "@smoke" }, async ({ page }) => {
  await open(page, "B", "Settings", "Normal day");
  // The view is drawn anew for each control, so the faults are put back each time.
  await page.evaluate(() => new MutationObserver(() => {
    const main = document.querySelector("main[aria-label=Settings]");
    if (main && !document.getElementById("dead-one")) {
      main.insertAdjacentHTML("beforeend", `<button id="dead-one">Dead one</button><button aria-disabled="true">Mute</button>`);
    }
  }).observe(document.body, { childList: true, subtree: true }));
  const { dead } = await crawl(page, "B", "Settings", "Normal day", { depth: 1, frame: false, done: new Set() });
  expect(dead).toEqual([{ path: ["Dead one"], why: "nothing changed" }, { path: ["Mute"], why: "unavailable without a reason" }]);
});

test("the control check comes back to a control that another step makes available", { tag: "@smoke" }, async ({ page }) => {
  await open(page, "B", "Settings", "Normal day");
  await page.evaluate(() => new MutationObserver(() => {
    const main = document.querySelector("main[aria-label=Settings]");
    if (!main || document.getElementById("opens")) return;
    main.insertAdjacentHTML("beforeend", `<button id="opens">Opens the others</button>
      <button id="later" aria-disabled="true" title="Open it first.">Later</button><button id="picked" aria-pressed="true">Picked</button>`);
    document.getElementById("opens")!.onclick = () => {
      document.getElementById("later")!.removeAttribute("aria-disabled");
      document.getElementById("picked")!.setAttribute("aria-pressed", "false");
    };
  }).observe(document.body, { childList: true, subtree: true }));
  const { dead } = await crawl(page, "B", "Settings", "Normal day", { depth: 2, frame: false, done: new Set() });
  expect(dead).toEqual(["Later", "Picked"].map(name => ({ path: ["Opens the others", name], why: "nothing changed" })));
});

test("the control check starts each time from the page at the machine", { tag: "@smoke" }, async ({ page }) => {
  await open(page, "B", "Settings", "Normal day");
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name: /^Show the page of a remote browser/ }).click();
  const afar = page.locator(".synthetic", { hasText: "as in a remote browser" });
  await expect(afar).toHaveCount(1);
  await crawl(page, "B", "Settings", "Normal day", { depth: 1, frame: false, done: new Set() });
  await expect(afar).toHaveCount(0);
});

test("the control check of a remote browser starts each time from its page", async ({ page }) => {
  await open(page, "B", "Settings", "Normal day", "remote");
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name: /^Show the page at the machine/ }).click();
  await expect(afar(page)).toHaveCount(0);
  const { dead } = await crawl(page, "B", "Settings", "Normal day", { depth: 1, frame: false, done: new Set(), role: "remote" });
  await expect(afar(page)).toHaveCount(1);
  expect(dead).toEqual([]);
});
