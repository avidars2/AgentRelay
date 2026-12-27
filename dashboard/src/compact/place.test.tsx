// Where the view "Needs you" stands: in the address, and only on the page of a remote browser.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createPreview } from "../preview";
import type { PreviewSource } from "../shared/preview";
import { App } from "../shell/app";

const user = userEvent.setup();
const sources: PreviewSource[] = [];
beforeEach(() => { location.hash = ""; });
afterEach(() => {
  cleanup();
  for (const source of sources.splice(0)) source.close();
});
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const main = () => screen.getByRole("main");
async function start(hash: string, query = "?remote") {
  location.hash = hash;
  const source = createPreview(location.hash, query);
  sources.push(source);
  render(<App source={source} />);
  await act(async () => {});
  return source;
}
// jsdom tells of a new address a moment later.
const type = (hash: string) => act(async () => {
  location.hash = hash;
  await new Promise(done => setTimeout(done, 20));
});
async function simulate(name: RegExp) {
  await user.click(button("Simulate"));
  await user.click(screen.getByRole("menuitem", { name }));
}

test("a remote browser opens the view by its address, in the design that stands there", async () => {
  await start("#/B/needs-you/overnight");
  expect(main()).toHaveAccessibleName("Needs you");
  expect(main()).toHaveAttribute("id", "content");
  expect(location.hash).toBe("#/B/needs-you/overnight");
  expect(document.title).toMatch(/^Needs you · /);
  const frame = main().closest(".frame")!;
  expect(frame).toHaveAttribute("data-compact", "");
  expect(frame).toHaveAttribute("data-design", "B");
  expect(frame).toHaveClass("theme-b");
  expect(screen.getByRole("link", { name: "Skip to Needs you" })).toHaveAttribute("href", "#content");
});

test("at the machine the address of the view opens the normal page and is written anew", async () => {
  await start("#/C/needs-you/overnight", "");
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toBe("#/C/overview/overnight");
  expect(main().closest(".frame")).not.toHaveAttribute("data-compact");
  await type("#/C/tasks/overnight");
  expect(main()).toHaveAccessibleName("Tasks");
  await type("#/C/needs-you/overnight");
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toBe("#/C/overview/overnight");
  // And it is not remembered for later.
  await simulate(/^Show the page of a remote browser/);
  expect(main()).toHaveAccessibleName("Overview");
});

test("typed into a remote browser that is open, the address opens the view and leaves it", async () => {
  await start("#/A/tasks");
  expect(main()).toHaveAccessibleName("Tasks");
  await type("#/A/needs-you");
  expect(main()).toHaveAccessibleName("Needs you");
  await type("#/D/approvals");
  expect(main()).toHaveAccessibleName("Approvals");
});

test("the preview keeps its menu, so somebody gets back to the page at the machine", async () => {
  await start("#/A/needs-you");
  await simulate(/^Show the page at the machine/);
  expect(main()).toHaveAccessibleName("Overview");
  expect(location.hash).toMatch(/^#\/A\/overview/);
});

test("the bar has the connection and “Freeze all”, and leaves the rest to the full pages", async () => {
  await start("#/A/needs-you");
  const bar = document.querySelector<HTMLElement>(".shell-bar")!;
  expect(within(bar).getByRole("status")).toHaveTextContent("Connected");
  expect(button("Freeze all", bar)).toBeVisible();
  expect(within(bar).queryByRole("radio")).toBeNull();
  expect(within(bar).queryByRole("button", { name: /Alerts/ })).toBeNull();
  expect(bar.nextElementSibling).toBe(main());
  await user.click(button("Freeze all", bar));
  await user.click(button("Freeze all", screen.getByRole("dialog")));
  expect(await within(bar).findByRole("button", { name: "Resume work" })).toBeVisible();
  // The flag beside it leads to a page, and so out of the view.
  await user.click(button(/^Frozen\./, bar));
  expect(main()).toHaveAccessibleName("Approvals");
});

test("old data is said at the top of what scrolls, and the state of the connection stays in the bar", async () => {
  const source = await start("#/A/needs-you");
  await act(async () => { source.setService(false); });
  expect(within(main()).getByText("Old data.")).toBeVisible();
  const bar = document.querySelector<HTMLElement>(".shell-bar")!;
  expect(within(bar).getByRole("status")).toHaveTextContent("Service offline");
  expect(button("Freeze all", bar)).toHaveAttribute("aria-disabled", "true");
});

test("the frame has two rows of which only the lower one scrolls, on a phone too", () => {
  const sheet = (name: string) => readFileSync(new URL(`../styles/${name}`, import.meta.url), "utf8");
  expect(sheet("shell.css")).toContain(".frame[data-compact] { overflow: hidden; }");
  expect(sheet("narrow.css")).toContain(".frame[data-compact] { grid-template-rows: auto minmax(0, 1fr); overflow: hidden; }");
  expect(sheet("narrow.css")).toContain(".frame[data-compact] .section { contain: none; }");
});
