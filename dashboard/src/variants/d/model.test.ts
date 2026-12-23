import { expect, test } from "vitest";
import { scenarios, type HistoryEntry, type Scenario, type WorkspaceView } from "../../contracts";
import { deriveAlerts } from "../../features/notifications/alerts";
import { seed } from "../../fixtures";
import { isOpen } from "../../shared/format";
import { brief, firstMark, spanFor, spans, tapeSpan, trail } from "./model";

const minute = 60_000, hour = 60 * minute;
function open(scenario: Scenario, change: (view: WorkspaceView) => void = () => {}, back?: number) {
  const { view, history } = seed(scenario);
  change(view);
  const entries = history.toReversed();
  const at = back === undefined ? firstMark(entries, view.now).at : view.now - back;
  return { view, entries, at, ...brief(view, deriveAlerts(view), entries.filter(entry => entry.at > at)) };
}

test("every open task is in exactly one place, wherever the mark is", () => {
  for (const scenario of scenarios) {
    for (const back of [undefined, 0, 3 * hour, 30 * 24 * hour]) {
      const { view, waits, unknown, changes, quiet } = open(scenario, undefined, back);
      const above = new Set([...waits, ...unknown].flatMap(strip => strip.tasks.map(task => task.id)));
      const changed = changes!.flatMap(change => change.task && isOpen(change.task) ? change.task.id : []);
      const calm = quiet.map(task => task.id);
      const label = `${scenario}, ${back}`;
      for (const task of view.tasks.filter(isOpen)) {
        expect([...above, ...changed, ...calm], label).toContain(task.id);
      }
      expect(calm.filter(id => above.has(id) || changed.includes(id)), label).toEqual([]);
    }
  }
});

test("moving the mark never hides what waits or what is not known", () => {
  for (const scenario of scenarios) {
    const [near, far] = [open(scenario, undefined, 0), open(scenario, undefined, 30 * 24 * hour)];
    const keys = (from: typeof near) => [...from.waits, ...from.unknown].map(strip => strip.key);
    expect(keys(near), scenario).toEqual(keys(far));
    expect(near.changes, scenario).toEqual([]);
  }
});

test("each recorded change after the mark is counted once", () => {
  for (const scenario of scenarios) {
    const { entries, at, changes, shownAbove } = open(scenario, undefined, 12 * hour);
    const listed = changes!.reduce((sum, change) => sum + change.entries.length, 0);
    expect(listed + shownAbove, scenario).toBe(entries.filter(entry => entry.at > at).length);
  }
});

test("an unknown outcome is never among waiting, changed or calm work", () => {
  const { waits, unknown, changes, quiet } = open("Overnight");
  expect(unknown[0]).toMatchObject({ label: "Outcome unknown", title: "Find the cause of the loading stall" });
  expect(waits.map(strip => strip.tone)).not.toContain("unknown");
  expect(changes!.map(change => change.title)).not.toContain("Find the cause of the loading stall");
  expect(quiet.map(task => task.phase)).not.toContain("uncertain");
});

test("work counts as going on only while its agent is known to be working", () => {
  const running = (strips: { label: string; title: string }[]) =>
    strips.filter(strip => strip.label === "Last reported as working").map(strip => strip.title);
  expect(running(open("Normal day").unknown)).toEqual([]);
  const lost = open("Normal day", view => { view.agents.find(agent => agent.id === "moss")!.state = "unknown"; });
  expect(running(lost.unknown)).toEqual(["Find the cause of the loading stall"]);
  const unreported = open("Normal day", view => { view.agents.find(agent => agent.id === "moss")!.machine = null; });
  expect(running(unreported.unknown)).toEqual(["Find the cause of the loading stall"]);
});

test("without the recorded activity the changes are not known, instead of none", () => {
  const { view } = seed("Overnight");
  const result = brief(view, deriveAlerts(view), null);
  expect(result.changes).toBeNull();
  expect(result.waits.length).toBeGreaterThan(0);
});

test("the mark starts at the newest recorded action of the operator", () => {
  const { entries, view } = open("Overnight");
  expect(firstMark(entries, view.now)).toEqual({ at: view.now - 318 * minute, span: 12 * hour, reason: "action", before: null });
  const others = entries.filter(entry => entry.actor !== "operator");
  expect(firstMark(others, view.now)).toMatchObject({ at: view.now - 12 * hour, reason: "none" });
});

test("the tape always reaches back to the mark and every step fits it", () => {
  for (const { ms, step } of spans) expect(ms % step).toBe(0);
  expect(spanFor(40 * minute)).toBe(2 * hour);
  expect(spanFor(90 * 24 * hour)).toBe(spans.at(-1)!.ms);
  const mark = { at: 0, span: 2 * hour, reason: "moved", before: null } as const;
  expect(tapeSpan(mark, hour).ms).toBe(2 * hour);
  expect(tapeSpan(mark, 5 * hour).ms).toBe(6 * hour);
});

test("a trail reads oldest first and folds repeats", () => {
  const entry = (action: string, category: HistoryEntry["category"] = "task") => ({ action, category }) as HistoryEntry;
  expect(trail([entry("interrupt"), entry("progress"), entry("progress"), entry("start"), entry("constructor")]))
    .toEqual(["constructor", "Started", "Progress ×2", "Interrupted"]);
  expect(trail([entry("correction", "message")])).toEqual(["Correction"]);
});
