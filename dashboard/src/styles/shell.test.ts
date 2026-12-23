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
  // The alerts panel and the notices float, which positions them as well. A
  // section is positioned by its own rule.
  const floating = [".alerts-panel", ".notices-stack", ".frame[data-notice-room] .section.section.section"];
  // Boxes of the designs. Measured at 1280 and 1440 px, none of them stretches
  // the page. A new one has to be positioned or measured first.
  const measured = [".cc-rail", ".cc-machines", ".cc-scroll", ".c-panel", ".c-list", ".theme-c .section:has(> .c-overview)"];
  const boxes = globSync("src/**/*.css").flatMap(file =>
    [...readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*overflow(?:-[xy])?:\s*(?:auto|scroll)[^{}]*)\}/g)]
      .map(([, name, rules]) => ({ name: name!.trim(), rules: rules! })));
  expect(boxes.map(box => box.name)).toContain(".tasks-main, .tasks-side");
  for (const box of boxes.filter(item => ![...floating, ...measured].includes(item.name))) {
    expect(`${box.name} ${box.rules}`).toMatch(/position:\s*(relative|absolute|fixed|sticky)/);
  }
});

test("a long state never pushes a task card past its column", () => {
  const tasks = sheet("../features/tasks/tasks.css");
  for (const name of [".task-column", ".task-column > ul", ".task-card"]) {
    expect(tasks.split(`  ${name} {`)[1]!.split("}")[0]).toContain("grid-template-columns: minmax(0, 1fr)");
  }
  expect(tasks).toMatch(/\.task-card \.chip \{ white-space: normal; \}/);
});

// The rules of one selector in a sheet.
const rules = (text: string, selector: string) => text.split(`  ${selector} {`)[1]?.split("}")[0] ?? "";

test("the room for notices is added after the page and changes the size of nothing in it", () => {
  const selector = ".frame[data-notice-room] .section.section.section";
  expect(rules(css, selector).trim()).toBe("overflow-y: auto; scroll-padding-bottom: var(--notice-room);");
  expect(rules(css, ".frame[data-notice-room] .section::after").trim()).toBe('content: ""; display: block; height: var(--notice-room);');
  // A new scroll bar would make the page narrower.
  expect(rules(css, ".frame[data-notice-room=bare] .section").trim()).toBe("scrollbar-width: none;");
  // No other rule may react to a notice, because it would move the page.
  expect(css.match(/data-notice-room|:has\(\.notice/g)).toHaveLength(3);
  for (const file of globSync("src/**/*.css").filter(name => !name.endsWith("shell.css"))) {
    expect(readFileSync(file, "utf8"), file).not.toMatch(/notice-room|:has\(\.notice/);
  }
  // The room must reach a section that a design never lets scroll. Classes and attributes decide which rule wins.
  const weight = (name: string) => name.replace(/:has\(([^)]*)\)/g, "$1").match(/\.[\w-]+|\[[^\]]*\]/g)?.length ?? 0;
  const fixed = globSync("src/variants/*/*.css").flatMap(file =>
    [...readFileSync(file, "utf8").matchAll(/([^{}]*\.section[^{}]*)\{[^{}]*overflow: hidden/g)].map(([, name]) => name!.trim()));
  expect(fixed).toHaveLength(2);
  for (const name of fixed) expect(weight(name), name).toBeLessThan(weight(selector));
  // Many scroll in their own box, so a part of the page is always free. A bar that comes must not wrap the texts again.
  expect(rules(css, ".notices-stack")).toMatch(/max-height: calc\(100dvh - 14rem\); overflow: auto; overflow-anchor: none; scrollbar-gutter: stable;/);
});

test("only the body of a dialog scrolls, so its actions stay in sight", () => {
  const components = sheet("./components.css");
  expect(rules(components, ".dialog")).toMatch(/max-height: [^;]+; display: flex; flex-direction: column;/);
  expect(rules(components, ".dialog")).not.toContain("overflow");
  expect(rules(components, ".dialog > form")).toMatch(/display: flex; flex-direction: column; min-height: 0;/);
  expect(rules(components, ".dialog-body")).toMatch(/min-height: 0;.*overflow: auto;/);
});

test("the hint in an empty field has the muted colour, which every theme can show on a field", () => {
  const components = sheet("./components.css");
  expect(rules(components, ":is(.control, .field *)::placeholder")).toContain("color: var(--muted); opacity: 1;");
  expect(components).toMatch(/\.field :is\(input, textarea, select\), \.control \{[^}]*background: var\(--surface\)/);
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
    return .2126 * r! + .7152 * g! + .0722 * b!;
  };
  const files = [...globSync("src/variants/*/*.css"), "src/styles/tokens.css"];
  expect(files).toHaveLength(5);
  for (const file of files) {
    const token = (name: string) => readFileSync(file, "utf8").match(new RegExp(`--${name}: (#[0-9a-f]{6});`))![1]!;
    const [high, low] = [light(token("muted")), light(token("surface"))].sort((a, b) => b - a);
    expect((high! + .05) / (low! + .05), file).toBeGreaterThanOrEqual(4.5);
  }
  // The attribution of the map uses the same pair. The sheet of the map is in no layer and would win.
  const chart = readFileSync("src/variants/c/c.css", "utf8");
  expect(chart).toContain("--xy-attribution-background-color: var(--surface);");
  expect(chart).toContain(".react-flow__attribution a { color: var(--muted) !important; }");
});
