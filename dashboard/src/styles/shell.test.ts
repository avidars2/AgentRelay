import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Read from disk, because the test runner leaves stylesheets empty. It has no
// layout either, so this guards the rules that were measured in a browser.
// The name is a variable, so the bundler does not turn it into an asset address.
const sheet = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const css = sheet("./shell.css");
const narrow = (width: number) => {
  const block = css.slice(css.indexOf(`@media (max-width: ${width}px)`));
  return block.slice(0, block.indexOf("\n  }"));
};
const clipped = /\{[^}]*position:\s*absolute;[^}]*clip-path:\s*inset\(50%\)/;

test("a full bar clips its extra words, so it fits one row and a screen reader keeps them", () => {
  expect(narrow(1800)).toMatch(new RegExp(`\\.bar-detail ${clipped.source}`));
  // The chosen design keeps its name in sight.
  expect(narrow(1560)).toMatch(new RegExp(`\\.designs label:not\\(:has\\(:checked\\)\\) span ${clipped.source}`));
});

test("no width removes anything from the bar", () => {
  for (const width of [1800, 1560]) {
    expect(narrow(width)).not.toBe("");
    expect(narrow(width)).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  }
});

test("every box that scrolls is positioned, so hidden words inside never stretch the page", () => {
  // The dialog and the alerts panel float, which positions them as well.
  const floating = [".dialog", ".alerts-panel"];
  const boxes = globSync("src/**/*.css").flatMap(file =>
    [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*overflow(?:-[xy])?:\s*(?:auto|scroll)[^{}]*)\}/g)]
      .map(([, name, rules]) => ({ name: name!.trim(), rules: rules! })));
  expect(boxes.map(box => box.name)).toContain(".tasks-main, .tasks-side");
  for (const box of boxes.filter(item => !floating.includes(item.name))) {
    expect(`${box.name} ${box.rules}`).toMatch(/position:\s*(relative|absolute|fixed|sticky)/);
  }
});
