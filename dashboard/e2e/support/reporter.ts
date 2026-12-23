import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { scenarios } from "../../src/contracts";
import { evidenceFolder } from "./evidence";
import { known } from "./known";

type Row = Record<string, string | number | string[]>;

// Writes docs/ar4/evidence/results.md in a run that renews the evidence.
export default class EvidenceReporter implements Reporter {
  private rows: Record<string, Row[]> = {};
  private workflows = new Map<string, string>();
  private counts = new Map<string, number>();
  private failed: string[] = [];
  private browser = "";

  onBegin() {
    mkdirSync(evidenceFolder, { recursive: true });
    // Pictures of checks that no longer exist must not stay.
    for (const name of readdirSync(evidenceFolder)) if (name.endsWith(".png")) rmSync(evidenceFolder + name);
  }
  onTestEnd(test: TestCase, result: TestResult) {
    this.counts.set(result.status, (this.counts.get(result.status) ?? 0) + 1);
    // A row is a claim that everything in it passed.
    if (result.status !== "passed") this.failed.push(test.title);
    else for (const { type, description } of result.annotations) {
      if (["cell", "controls", "focus", "dialog"].includes(type) && description) (this.rows[type] ??= []).push(JSON.parse(description));
      if (type === "browser" && description) this.browser = description;
    }
    if (test.location.file.endsWith("workflows.spec.ts")) {
      this.workflows.set(`${test.parent.title}|${test.title.split(":")[0]}`, result.status);
    }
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

- Run: ${result.status}. Tests: ${counts}.
- Not passed, and therefore without a row below: ${this.failed.join("; ") || "nothing"}.
- Last commit that changed \`dashboard/src\`: ${git("log", "-1", "--format=%h %s", "--", ":/dashboard/src")}${
  git("status", "--porcelain", "--", ":/dashboard/src") ? ", with changes that are not committed" : ""}.
- Browser: ${this.browser}, headless. System: ${process.platform} ${process.arch}, Node ${process.version}.

## Recorded failures

${table(["Failure", "Designs", "Section", "Text", "Cells where it was seen"], known.map(item => [item.id, item.designs.join(", "),
  item.section, item.text, cells.filter(cell => (cell.recorded as string[]).includes(item.id)).length || "none, remove the entry"]).concat([["R3", "see Controls", "any", "a notice over a control",
  `${sorted("controls").filter(row => row.covered).length} of ${sorted("controls").length} scenarios under Controls`],
  ["R4", sorted("dialog").filter(row => row.hidden).map(row => `${row.design} at ${row.size}`).join(", ") || "none", "Approvals",
    "a refused decision", `${sorted("dialog").filter(row => row.hidden).map(row => `${row.hidden} px`).join(", ") || "0 px"} below the edge of the dialog`]]))}

## Cells

Each row passed all checks of the matrix in all eight sections, apart from the recorded failures. Contrast is the
lowest ratio in the sections without a recorded failure.

${table(["Design", "Scenario", "Size", "Texts measured", "Lowest contrast", "Tab stops", "Recorded failures"], cells.map(cell =>
  [cell.design, cell.scenario, cell.size, cell.texts, cell.lowest, cell.stops, [...cell.recorded as string[]].sort().join(", ") || "none"] as (string | number)[]))}

## Controls

${table(["Design", "Scenario", "Used, each with an effect", "Unavailable, each with a reason", "Already chosen", "Under a notice (R3)"], sorted("controls").map(row =>
  [row.design, row.scenario, row.tried, row.off, row.chosen, row.covered] as (string | number)[]))}

## Focus

${table(["Design", "Size", "Dialogs opened and left", "Menus opened and left"], sorted("focus").map(row =>
  [row.design, row.size, row.dialogs, row.menus] as (string | number)[]))}

## Workflows

${table(["Design and size", ...flows], places.map(place => [place, ...flows.map(flow => this.workflows.get(`${place}|${flow}`) ?? "not run")]))}
`);
  }
}
