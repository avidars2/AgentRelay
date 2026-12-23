import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Read from disk, because the test runner leaves stylesheets empty. The name
// is a variable, so the bundler does not turn it into an asset address.
const sheet = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const css = sheet("./d.css");
const theme = css.match(/\.theme-d \{([^}]*)\}/)![1]!;
const token = (name: string) => theme.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))![1]!;
const parts = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const mix = (a: string, b: string, share: number) => "#" + parts(a).map((part, index) =>
  Math.round(part * share + parts(b)[index]! * (1 - share)).toString(16).padStart(2, "0")).join("");
function luminance(hex: string) {
  const [red, green, blue] = parts(hex).map(part => part / 255)
    .map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
};

test("every text colour meets AA on every ground it stands on", () => {
  for (const name of ["text", "muted", "accent", "active", "ok", "warn", "danger", "unknown"]) {
    const color = token(name);
    // A callout tints its ground with 9%, a chosen row with up to 16% of the accent.
    const grounds = [token("bg"), token("surface"), token("raised"), mix(color, token("surface"), .09),
      mix(token("accent"), token("surface"), .16), mix(token("muted"), token("bg"), .09)];
    for (const ground of grounds) expect(contrast(color, ground), `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(token("on-accent"), token("accent"))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(mix(token("on-accent"), token("accent"), .82), token("accent"))).toBeGreaterThanOrEqual(4.5);
  expect(contrast(token("on-highlight"), token("highlight"))).toBeGreaterThanOrEqual(4.5);
});

test("colours are set in the theme only", () => {
  expect(css.replace(theme, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  expect(css).not.toMatch(/url\(|@import/);
});

// A test page has no layout, so this only guards the rule. The widths are
// checked in the browser.
test("a long unbroken name can wrap everywhere in the frame of this design", () => {
  expect(css).toMatch(/\.d-brief, \.d-line \{[^}]*overflow-wrap: anywhere/);
});
