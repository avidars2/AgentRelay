import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Read from disk, because the test runner leaves stylesheets empty. The name
// is a variable, so the bundler does not turn it into an asset address.
const sheet = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const css = sheet("./approvals.css");
const rule = (selector: string) =>
  css.split("}").find(block => block.split("{")[0]!.trim().split("\n").at(-1)!.trim() === selector)?.split("{")[1] ?? "";

test("the stylesheet uses theme tokens only", () => {
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});

test("an unavailable control in the bar takes the bar's text colour, not the theme's", () => {
  // The theme text is dark in a light theme, and the bar is always dark.
  const unavailable = rule(".shell-bar .ap-freeze .btn[aria-disabled=true]");
  expect(unavailable).toMatch(/color:\s*inherit/);
  expect(unavailable).toMatch(/border-color:\s*currentColor/);
  expect(unavailable).toMatch(/background:\s*transparent/);
  // The available Resume work must not win over it.
  expect(rule(".shell-bar .ap-freeze .btn-primary")).toMatch(/color:\s*var\(--text\)/);
  expect(css.indexOf(".btn[aria-disabled=true] {")).toBeGreaterThan(css.indexOf(".shell-bar .ap-freeze .btn-primary {"));
});

test("a full bar shows the short frozen state", () => {
  const narrow = css.slice(css.indexOf("@media (max-width: 1500px)"));
  expect(narrow.slice(0, narrow.indexOf("/*"))).toMatch(/\.shell-bar \.ap-freeze \.ap-wide\s*\{\s*display:\s*none/);
});
