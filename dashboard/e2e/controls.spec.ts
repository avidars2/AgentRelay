import { expect, test } from "@playwright/test";
import { open, scenarios, sections, variations, watch, type Scenario, type Variation } from "./support/cells";
import { crawl } from "./support/dead";
import { record } from "./support/evidence";

// Uses the controls for real. The size does not change which controls exist, so one size is enough.
const check = (design: Variation, scenario: Scenario, role: "machine" | "remote") =>
  test(`${design} · ${scenario} has no dead control${role === "remote" ? " in a remote browser" : ""}`, async ({ page }) => {
    test.setTimeout(600_000);
    const seen = watch(page);
    await open(page, design, "Overview", scenario, role);
    const total = { tried: 0, off: 0, chosen: 0 };
    const done = new Set<string>(), outside = new Set<string>();
    const never: string[] = [];
    let confirmed = 0;
    for (const section of sections) {
      const result = await crawl(page, design, section, scenario, { depth: 3, frame: section === "Overview", done, role });
      for (const key of ["tried", "off", "chosen"] as const) total[key] += result[key];
      result.outside.forEach(name => outside.add(name));
      // Finding R3. A confirmation can lie over a control until it leaves. A notice that stays may not.
      never.push(...result.never.map(name => `${section}: ${name}`));
      confirmed += result.confirmed.length;
      expect.soft(result.stuck, `${section}, under a notice that stays`).toEqual([]);
      expect.soft(result.dead, section).toEqual([]);
    }
    expect(total.tried).toBeGreaterThan(100);
    // The credit of the map library is the one way out of the page, and only in design C.
    expect([...outside]).toEqual(design === "C" ? ["React Flow attribution"] : []);
    expect(seen).toEqual({ problems: [], outside: [] });
    // Of the five only this one has "Let them go on" on from the start, so here its dialog has to be looked at. Its button waits a
    // moment for the proof, so it is not pressed here. remote-page.spec.ts does that.
    if (role === "remote" && scenario === "Your own computers") expect([...done].filter(mark => / dialog BUTTON .*Let them go on /.test(mark))).not.toEqual([]);
    // The tables of the evidence are about the page at the machine.
    if (role === "machine") record("controls", { design, scenario, confirmed, never, ...total });
  });
for (const design of variations) for (const scenario of scenarios) check(design, scenario, "machine");
// From afar some controls are off and others are only there. All scenarios would double the time of the full run.
// These five have work to decide, chats that joined, paired computers, and agents that a limit stopped.
for (const design of variations) for (const scenario of ["Normal day", "Approvals pending", "Joined chats", "Paired computers", "Your own computers"] as const) check(design, scenario, "remote");
