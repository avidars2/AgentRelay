import { expect, test } from "@playwright/test";
import { open, scenarios, sections, variations, watch } from "./support/cells";
import { crawl } from "./support/dead";
import { record } from "./support/evidence";

// Uses every control for real. The size does not change which controls exist, so one size is enough.
for (const design of variations) for (const scenario of scenarios) {
  test(`${design} · ${scenario} has no dead control`, async ({ page }) => {
    test.setTimeout(600_000);
    const seen = watch(page);
    await open(page, design, "Overview", scenario);
    const total = { tried: 0, off: 0, chosen: 0 };
    const done = new Set<string>(), outside = new Set<string>();
    let covered = 0;
    for (const section of sections) {
      const result = await crawl(page, design, section, scenario, { depth: 3, frame: section === "Overview", done });
      for (const key of ["tried", "off", "chosen"] as const) total[key] += result[key];
      result.outside.forEach(name => outside.add(name));
      // Recorded failure R3. The control works once the notice is gone.
      covered += result.covered.length;
      expect.soft(result.dead, section).toEqual([]);
    }
    expect(total.tried).toBeGreaterThan(100);
    // The credit of the map library is the one way out of the page, and only in design C.
    expect([...outside]).toEqual(design === "C" ? ["React Flow attribution"] : []);
    expect(seen).toEqual({ problems: [], outside: [] });
    record("controls", { design, scenario, covered, ...total });
  });
}
