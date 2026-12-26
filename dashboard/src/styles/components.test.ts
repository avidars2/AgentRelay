import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Read from disk, because the test runner leaves stylesheets empty.
const sheet = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const components = sheet("./components.css");
const tokens = sheet("./tokens.css");

const rule = (css: string, selector: string) =>
  css.split("}").find(block => block.split("{")[0]!.trim().split("\n").at(-1)!.trim() === selector)?.split("{")[1] ?? "";

function luminance(hex: string) {
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

test("the highlighted menu item has an outline that every theme can show", () => {
  const highlighted = rule(components, ".menu-item[data-highlighted]");
  // Only tokens, and the same two that make the menu text readable.
  expect(highlighted).toMatch(/outline:\s*2px solid var\(--text\)/);
  expect(rule(components, ".menu")).toMatch(/background:\s*var\(--raised\)/);
  expect(highlighted).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
});

test("each theme here keeps menu text, and so the outline, above 3 to 1", () => {
  const themes = [...tokens.matchAll(/\.(theme-[a-z-]+)\s*\{([^}]*)\}/g)];
  expect(themes.map(theme => theme[1])).toContain("theme-plain");
  for (const [, name, body] of themes) {
    const token = (key: string) => body!.match(new RegExp(`--${key}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
    const text = token("text"), raised = token("raised");
    expect(text && raised, name).toBeTruthy();
    expect(contrast(text!, raised!), name).toBeGreaterThanOrEqual(3);
  }
});

test("the page behind a dialog does not scroll, without the style that the policy stops", () => {
  expect(rule(components, "body[data-scroll-locked]")).toMatch(/overflow:\s*hidden/);
});
