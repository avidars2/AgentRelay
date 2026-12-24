import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { scenarios } from "../../src/contracts";
import { evidenceFolder } from "./evidence";

type Row = Record<string, string | number | string[]>;

// Writes docs/ar4/evidence/results.md in a run that renews the evidence.
export default class EvidenceReporter implements Reporter {
  private rows: Record<string, Row[]> = {};
  private workflows = new Map<string, string>();
  private counts = new Map<string, number>();
  private failed: string[] = [];
  private browser = "";

  private workers = 0;

  onBegin(config: FullConfig) {
    this.workers = config.workers;
    mkdirSync(evidenceFolder, { recursive: true });
    // Pictures of checks that no longer exist must not stay.
    for (const name of readdirSync(evidenceFolder)) if (name.endsWith(".png")) rmSync(evidenceFolder + name);
  }
  onTestEnd(test: TestCase, result: TestResult) {
    this.counts.set(result.status, (this.counts.get(result.status) ?? 0) + 1);
    // A row is a claim that everything in it passed.
    if (result.status !== "passed") this.failed.push(test.title);
    else for (const { type, description } of result.annotations) {
      if (["cell", "controls", "focus", "finding"].includes(type) && description) (this.rows[type] ??= []).push(JSON.parse(description));
      if (type === "browser" && description) this.browser = description;
    }
    if (test.location.file.endsWith("workflows.spec.ts")) {
      this.workflows.set(`${test.parent.title}|${test.title.split(":")[0]}`, result.status);
    }
  }
  // One name for all agents, machines and tasks, and only the last step of the way.
  private unused(rows: Row[]) {
    const list: Record<string, Set<string>> = {};
    for (const way of rows.flatMap(row => row.never as string[])) {
      const [section, steps] = way.split(/: (.*)/s) as [string, string];
      (list[section] ??= new Set()).add(steps.split(" > ").at(-1)!.replace(/\b(Iris|Rowan|Flint|Sable|Moss|Wren|Heron)\b/g, "(agent)")
        .replace(/Build laptop|Design PC|Render box|Test bench|Loaner laptop|Studio Mac/g, "(machine)"));
    }
    return list;
  }
  onEnd(result: FullResult) {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: evidenceFolder, encoding: "utf8" }).trim();
    const table = (names: string[], rows: (string | number)[][]) =>
      [names, names.map(() => "---"), ...rows].map(row => `| ${row.join(" | ")} |`).join("\n");
    // Tests end in any order. The tables keep one, so that a new run shows only real changes.
    const place = (row: Row) => `${row.size}${row.design}${scenarios.findIndex(name => name === row.scenario)}`;
    const sorted = (type: string) => (this.rows[type] ?? []).sort((a, b) => place(a).localeCompare(place(b)));
    const cells = sorted("cell");
    const flows = ["normal", "failure", "refresh", "denial", "reconnect"];
    const places = [...new Set([...this.workflows.keys()].map(key => key.split("|")[0]!))].sort();
    const counts = [...this.counts].map(([status, count]) => `${count} ${status}`).join(", ");
    writeFileSync(evidenceFolder + "results.md", `# Results of the browser matrix

Written by the evidence run. Do not edit. [README.md](README.md) explains it.
This is the full run, which a person starts. CI runs only the smoke set.

- Run: ${result.status}. Tests: ${counts}. It took ${Math.round(result.duration / 6000) / 10} minutes with ${this.workers} workers.
- Not passed, and therefore without a row below: ${this.failed.join("; ") || "nothing"}.
- Made at commit: ${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain", "--", ":/dashboard") ? ", with changes in dashboard/ that are not committed" : ""}.
- Last commit that changed \`dashboard/src\`: ${git("log", "-1", "--format=%h %s", "--", ":/dashboard/src")}${
  git("status", "--porcelain", "--", ":/dashboard/src") ? ", with changes that are not committed" : ""}.
- Browser: ${this.browser}, headless. System: ${process.platform} ${process.arch}, Node ${process.version}.

## Findings, measured again

R1 to R4 are explained in the README.

${table(["Finding", "Design", "Size", "Measured", "Value"], sorted("finding").sort((a, b) => `${a.id}${a.what}`.localeCompare(`${b.id}${b.what}`)).map(row =>
  [row.id, row.design, row.size, row.what, row.value] as (string | number)[]))}

## Cells

Each row passed all checks of the matrix in all eight sections. Contrast is the lowest ratio.

${table(["Design", "Scenario", "Size", "Texts measured", "Lowest contrast", "Tab stops"], cells.map(cell =>
  [cell.design, cell.scenario, cell.size, cell.texts, cell.lowest, cell.stops] as (string | number)[]))}

## Controls

${table(["Design", "Scenario", "Used, each with an effect", "Unavailable, each with a reason", "Already chosen", "Never available within three steps", "Under a confirmation until it leaves (R3)"], sorted("controls").map(row =>
  [row.design, row.scenario, row.tried, row.off, row.chosen, (row.never as string[]).length, row.confirmed] as (string | number)[]))}

These never became available within three steps in at least one row, so there the check read their reason but did not use them.
Most confirm a dialog that needs more than one field.

${table(["Section", "Controls"], Object.entries(this.unused(sorted("controls"))).map(([section, names]) => [section, [...names].sort().join(", ")]))}

## Focus

${table(["Design", "Size", "Dialogs opened and left", "Menus opened and left"], sorted("focus").map(row =>
  [row.design, row.size, row.dialogs, row.menus] as (string | number)[]))}

## Workflows

${table(["Design and size", ...flows], places.map(place => [place, ...flows.map(flow => this.workflows.get(`${place}|${flow}`) ?? "not run")]))}
`);
  }
}
