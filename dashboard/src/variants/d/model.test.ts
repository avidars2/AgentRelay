import { expect, test } from "vitest";
import { scenarios, type HistoryEntry, type Scenario, type WorkspaceView } from "../../contracts";
import { deriveAlerts } from "../../features/notifications/alerts";
import { columnOf } from "../../features/tasks/model";
import { seed } from "../../fixtures";
import { isOpen } from "../../shared/format";
import { after, brief, chooseAgain, firstMark, reaches, spanFor, spans, stamp, tapeSpan, trail, when, type Gap, type Mark } from "./model";

const minute = 60_000, hour = 60 * minute;
const moved = (at: number, more: Partial<Mark> = {}): Mark =>
  ({ at, span: 12 * hour, reason: "moved", opened: null, seen: null, known: null, before: null, ...more });
function open(scenario: Scenario, change: (view: WorkspaceView) => void = () => {}, back?: number, newest?: number, gap?: Gap) {
  const { view, history } = seed(scenario);
  change(view);
  const entries = history.toReversed().slice(0, newest);
  const mark = back === undefined ? firstMark(entries, view.now) : moved(view.now - back);
  const since = after(mark, entries);
  const reading = { mark, since, gap: gap ?? (newest !== undefined && !reaches(mark, entries) ? "short" as const : null) };
  return { view, entries, mark, since, ...brief(view, deriveAlerts(view), reading) };
}
type Opened = ReturnType<typeof open>;
const strips = ({ waits, unknown }: Pick<Opened, "waits" | "unknown">) => [...waits, ...unknown];
const titles = (tasks: { title: string }[]) => tasks.map(task => task.title);

test("every open task is in exactly one place, wherever the mark is", () => {
  for (const scenario of scenarios) {
    for (const back of [undefined, 0, 3 * hour, 30 * 24 * hour]) {
      const { view, waits, unknown, changes, rest } = open(scenario, undefined, back);
      const [first, second] = [waits, unknown].map(list => new Set(list.flatMap(strip => strip.tasks.map(task => task.id))));
      expect([...first!].filter(id => second!.has(id)), scenario).toEqual([]);
      const above = new Set([...first!, ...second!]);
      const changed = changes!.flatMap(change => change.task && isOpen(change.task) ? change.task.id : []);
      const calm = rest.map(task => task.id);
      expect(rest.filter(task => task.hold || task.pending || columnOf(task) === "attention"), scenario).toEqual([]);
      const label = `${scenario}, ${back}`;
      for (const task of view.tasks.filter(isOpen)) {
        expect([...above, ...changed, ...calm], label).toContain(task.id);
      }
      expect(calm.filter(id => above.has(id) || changed.includes(id)), label).toEqual([]);
      // An item about an agent or a machine speaks for its tasks too.
      expect(changed.filter(id => above.has(id)), label).toEqual([]);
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
    const { since, changes, shownAbove } = open(scenario, undefined, 12 * hour);
    const listed = changes!.reduce((sum, change) => sum + change.entries.length, 0);
    expect(listed + shownAbove, scenario).toBe(since.length);
  }
});

test("an unknown outcome is never among waiting, changed or calm work", () => {
  const { waits, unknown, changes, rest } = open("Overnight");
  expect(unknown[0]).toMatchObject({ label: "Outcome unknown", title: "Find the cause of the loading stall" });
  expect(waits.map(strip => strip.tone)).not.toContain("unknown");
  expect(changes!.map(change => change.title)).not.toContain("Find the cause of the loading stall");
  expect(rest.map(task => task.phase)).not.toContain("uncertain");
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
  const result = brief(view, deriveAlerts(view), { mark: null, since: null, gap: "missing" });
  expect(result.changes).toBeNull();
  expect(result.waits.length).toBeGreaterThan(0);
  expect(result.unchanged).toBe(false);
});

test("the mark starts at the newest recorded action of the operator", () => {
  const { entries, view } = open("Overnight");
  expect(firstMark(entries, view.now)).toMatchObject({ at: view.now - 318 * minute, span: 12 * hour, reason: "action" });
  const others = entries.filter(entry => entry.actor !== "operator");
  expect(firstMark(others, view.now)).toMatchObject({ at: view.now - 12 * hour, reason: "none" });
});

test("the tape always reaches back to the mark and every step fits it", () => {
  for (const { ms, step } of spans) expect(ms % step).toBe(0);
  expect(spanFor(40 * minute)).toBe(2 * hour);
  expect(spanFor(90 * 24 * hour)).toBe(spans.at(-1)!.ms);
  const mark = moved(0, { span: 2 * hour });
  expect(tapeSpan(mark, hour).ms).toBe(2 * hour);
  expect(tapeSpan(mark, 5 * hour).ms).toBe(6 * hour);
});

test("a trail reads oldest first and folds repeats", () => {
  const entry = (action: string, category: HistoryEntry["category"] = "task") => ({ action, category }) as HistoryEntry;
  expect(trail([entry("interrupt"), entry("progress"), entry("progress"), entry("start"), entry("constructor")]))
    .toEqual(["constructor", "Started", "Progress ×2", "Interrupted"]);
  expect(trail([entry("correction", "message")])).toEqual(["Correction"]);
});

test("a task behind an agent or a machine is not listed as changed or calm", () => {
  const cases: [Scenario, number, string[]][] = [
    ["Quota exhausted", 12 * hour, ["Bake the canyon lighting", "Package the canyon map"]],
    ["Overnight", 30 * 24 * hour, ["Write the canyon launch page"]],
    ["Laptop offline", 12 * hour, ["Redraw the compass icons"]]
  ];
  for (const [scenario, back, behind] of cases) {
    const result = open(scenario, undefined, back);
    for (const title of behind) {
      expect(titles(result.changes!), scenario).not.toContain(title);
      expect(titles(result.rest), scenario).not.toContain(title);
      expect(titles(strips(result).flatMap(strip => strip.tasks)), scenario).toContain(title);
    }
  }
  const laptop = open("Laptop offline", undefined, 12 * hour);
  const offline = strips(laptop).find(strip => strip.target.selection.machine)!;
  expect(offline.fresh).toBe(true);
  expect(offline.detail).toBe("3 open tasks are assigned to Flint.");
});

test("running work of an agent whose session ended belongs to that session", () => {
  const result = open("Normal day", view => {
    view.agents.find(agent => agent.id === "moss")!.session!.expires = view.now - minute;
  }, 12 * hour);
  const title = "Find the cause of the loading stall";
  expect(titles(strips(result).flatMap(strip => strip.tasks))).toContain(title);
  expect(titles(result.changes!)).not.toContain(title);
});

test("nothing is called unchanged when the loaded activity or the view is not complete", () => {
  const partial = open("Normal day", undefined, 12 * hour, 4);
  expect(partial.unchanged).toBe(false);
  const { mark, view, rest, changes } = partial;
  expect(view.tasks.filter(task => isOpen(task) && task.changedAt > mark.at).length).toBeGreaterThan(0);
  expect(rest.filter(task => task.changedAt > mark.at)).toEqual([]);
  // The view knows about a change that no loaded entry tells about.
  expect(changes!.some(change => !change.entries.length)).toBe(true);
  const whole = (view: WorkspaceView) => { view.omitted = { tasks: 0, messages: 0 }; };
  expect(open("Normal day", whole).unchanged).toBe(true);
  for (const gap of ["old", "loading", "short"] as const) expect(open("Normal day", whole, undefined, undefined, gap).unchanged).toBe(false);
  expect(open("Normal day", view => { view.omitted = { tasks: 1, messages: 0 }; }).unchanged).toBe(false);
});

test("the order of the record decides at the same clock time", () => {
  const { entries, view } = open("Normal day");
  const now = { ...entries[0]!, id: "later", at: view.now };
  const seen = { ...entries[0]!, id: "seen", at: view.now };
  expect(after(moved(view.now, { seen: "seen" }), [now, seen, ...entries])).toEqual([now]);
  // Without the seen entry only the time is left.
  expect(after(moved(view.now, { seen: "gone" }), [now, seen, ...entries])).toEqual([]);
});

test("an item that appears after Caught up is news, also within the same tick", () => {
  const before = open("Normal day");
  const { view } = before;
  const known = strips(before).map(stamp);
  const mark = moved(view.now, { known });
  const read = () => brief(view, deriveAlerts(view), { mark, since: [], gap: null });
  expect(strips(read()).map(strip => strip.fresh)).not.toContain(true);
  view.agents.find(agent => agent.id === "moss")!.state = "unknown";
  const fresh = strips(read()).filter(strip => strip.fresh);
  expect(fresh.map(strip => strip.label)).toEqual(["Last reported as working", "Status unknown"]);
});

test("the first mark is chosen again only for an action from before the page was opened", () => {
  const { entries, view } = open("Overnight");
  const index = entries.findIndex(entry => entry.actor === "operator");
  const early = firstMark(entries.slice(0, index), view.now);
  expect(early).toMatchObject({ reason: "none", opened: entries[0]!.id });
  expect(chooseAgain(early, entries.slice(0, index), view.now)).toBeNull();
  expect(chooseAgain(early, entries, view.now)).toMatchObject({ reason: "action", seen: entries[index]!.id });
  const action = { ...entries[index]!, id: "new", at: view.now };
  expect(chooseAgain(early, [action, ...entries.slice(0, index)], view.now)).toBeNull();
  expect(chooseAgain({ ...early, reason: "moved" }, entries, view.now)).toBeNull();
});

test("an action from the future never puts the mark after now", () => {
  const { entries, view } = open("Overnight");
  const ahead = { ...entries[0]!, id: "ahead", actor: "operator", at: view.now + 24 * hour };
  const mark = firstMark([ahead, ...entries], view.now);
  expect(mark.at).toBe(view.now - 318 * minute);
  expect(after(mark, [ahead, ...entries])).toContain(ahead);
});

test("a time that is no date is said to be not known", () => {
  expect(when(0, 1e20)).toBe("Time not known");
  expect(when(0, NaN)).toBe("Time not known");
});

test("every lost delivery and every silent agent is an item of its own", () => {
  const result = open("Normal day", view => {
    for (const id of ["moss", "sable"]) view.agents.find(agent => agent.id === id)!.state = "unknown";
  });
  expect(result.unknown.filter(strip => strip.label === "Status unknown")).toHaveLength(2);
  for (const scenario of scenarios) {
    const { view, unknown } = open(scenario);
    const lost = view.messages.filter(message => message.deliveries.some(item => item.state === "unknown"));
    expect(unknown.filter(strip => strip.label === "Delivery not known"), scenario).toHaveLength(lost.length);
  }
});

test("a task with an item of its own is not repeated by the item of its agent", () => {
  const result = open("Normal day", view => { view.agents.find(agent => agent.id === "moss")!.state = "unresponsive"; });
  const title = "Find the cause of the loading stall";
  const holders = strips(result).filter(strip => titles(strip.tasks).includes(title));
  expect(holders.map(strip => strip.label)).toEqual(["Last reported as working"]);
  expect(strips(result).find(strip => strip.label === "Not responding")!.elsewhere).toBeGreaterThan(0);
});

test("another key for a trusted machine is an item, and does not claim its work", () => {
  const warned = (view: WorkspaceView) => {
    view.machines.find(machine => machine.name === "Build laptop")!.identityWarning = { fingerprint: "5b07-fe19-d6a2", attempts: 2, firstAt: view.now - hour, lastAt: view.now - minute };
  };
  const [plain, result] = [open("Normal day"), open("Normal day", warned)];
  expect(result.waits.find(strip => strip.title === "Build laptop"))
    .toMatchObject({ label: "Another key was shown", at: result.view.now - hour, fresh: false, time: "own", tasks: [] });
  // One warning is one item, and as many as the shared alerts have.
  expect(strips(result).filter(strip => strip.target.selection.machine)).toHaveLength(1);
  expect(result.waits).toHaveLength(plain.waits.length + 1);
  expect(result.rest).toEqual(plain.rest);
});

test("a task with any entry or message after the mark is never called unchanged", () => {
  for (const scenario of scenarios) {
    const { entries, view } = open(scenario);
    for (const at of new Set(entries.flatMap(entry => [entry.at, entry.at - 1]))) {
      const { since, rest, changes, shownAbove } = open(scenario, undefined, view.now - at);
      const named = [...since.map(entry => entry.taskId), ...view.messages.filter(item => item.at > at).map(item => item.taskId)];
      expect(rest.filter(task => named.includes(task.id)), `${scenario}, ${at}`).toEqual([]);
      expect(changes!.reduce((sum, change) => sum + change.entries.length, shownAbove), scenario).toBe(since.length);
    }
  }
});

test("a message that is only in the view also counts as a change of its task", () => {
  const { view, entries } = open("Overnight");
  const at = view.now - 78 * minute;
  const without = entries.filter(entry => entry.category !== "message");
  const mark = moved(at);
  const { rest, changes } = brief(view, deriveAlerts(view), { mark, since: after(mark, without), gap: null });
  expect(titles(rest)).not.toContain("Review who can read save files");
  expect(changes!.find(change => change.title === "Review who can read save files")).toMatchObject({ entries: [] });
});

test("an entry about a machine is never given to a machine", () => {
  const rename = (first: string, second: string) => (view: WorkspaceView) => {
    view.machines[0]!.name = first;
    view.machines.find(machine => machine.id === "mobile")!.name = second;
  };
  for (const [first, second] of [["PC", "PC"], ["Build laptop 2", "Build laptop"], ["Old PC", "PC"], ["Studio", "Renamed laptop"]] as const) {
    const result = open("Laptop offline", rename(first, second), 12 * hour);
    expect(strips(result).flatMap(strip => strip.since).filter(entry => entry.category === "device")).toEqual([]);
    const devices = result.since.filter(entry => entry.category === "device");
    expect(devices.length).toBeGreaterThan(0);
    expect(result.changes!.find(change => change.key === "kind:device")!.entries).toEqual(devices);
    // After the last contact the view does not say when the connection was lost.
    const later = strips(open("Laptop offline", rename(first, second), minute)).find(strip => strip.time === "contact")!;
    expect(later.fresh).toBeNull();
  }
});

test("an open warning is one item, and the work is with the machine only while it is offline", () => {
  for (const trust of ["paired", "changed"] as const) for (const connected of [true, false, null]) {
    const result = open("Normal day", view => {
      Object.assign(view.machines.find(machine => machine.id === "mobile")!, { trust, connected,
        identityWarning: { fingerprint: "5b07-fe19-d6a2", attempts: 1, firstAt: view.now - hour, lastAt: view.now } });
    }, minute);
    const [warning, ...more] = strips(result).filter(strip => strip.key === "identity:mobile");
    expect(more).toEqual([]);
    // Only an approved machine has nothing but the warning, so only then its start is the start of the item.
    expect(warning!.side).toBe(trust === "paired" ? "before" : null);
    const away = strips(result).find(strip => strip.key === "offline:mobile");
    expect(!!away).toBe(!connected);
    expect(warning!.tasks.length > 0).toBe(trust === "changed" && connected === true);
    if (away) expect(away.tasks.length + away.elsewhere).toBeGreaterThan(0);
  }
});

test("an approval is never before the mark, because its time can be older than the need for it", () => {
  for (const back of [0, minute, 30 * 24 * hour]) {
    const items = strips(open("Approvals pending", undefined, back)).filter(strip => strip.key.startsWith("approval:"));
    expect(items).toHaveLength(5);
    expect(items.map(item => item.side)).not.toContain("before");
    expect(items.filter(item => item.side === "since")).toHaveLength(back > minute ? 5 : 0);
  }
});

test("no item says that work goes on or that nothing was moved", () => {
  for (const scenario of scenarios) {
    for (const { detail } of strips(open(scenario))) expect(detail ?? "", scenario).not.toMatch(/goes on|Nothing was moved|stays assigned/);
  }
});

test("a delivery that was lost at an unknown time is never before the mark", () => {
  for (const sender of ["operator", "iris"]) for (const state of ["failed", "unknown"] as const) {
    if (sender !== "operator" && state === "failed") continue;
    const send = (view: WorkspaceView) => { view.messages.push({ id: "lost", sender, kind: "message", to: { kind: "agent", id: "moss" }, text: "Wait.",
      at: view.now - 20 * minute, taskId: null, replyTo: null, ackRequested: false, deliveries: [{ agent: "moss", state, reason: null }] }); };
    const side = (back: number) => strips(open("Normal day", send, back)).find(strip => strip.target.selection.message === "lost");
    expect(side(10 * minute)).toMatchObject({ side: null, fresh: null, time: "sent" });
    expect(side(30 * minute)).toMatchObject({ side: "since", time: "sent" });
  }
});

test("a reason that the service derives from the time or the policy is never before the mark", () => {
  for (const pending of ["inactive_grant", "work_approval", "assignment_approval", "profile_required"] as const) {
    const hold = (view: WorkspaceView) => {
      const task = view.tasks.find(item => item.title === "Redraw the compass icons")!;
      Object.assign(task, { phase: "accepted", hold: null, pending, changedAt: view.now - 20 * minute });
      view.approvals = view.approvals.filter(item => item.taskId !== task.id);
    };
    const find = (back: number) => strips(open("Normal day", hold, back)).find(strip => strip.title === "Redraw the compass icons");
    expect(find(10 * minute), pending).toMatchObject({ side: null, time: "change" });
    expect(find(30 * minute), pending).toMatchObject({ side: "since", time: "change" });
  }
});

test("work that nobody confirms any more is not before the mark, because the view does not say since when", () => {
  const silent = (view: WorkspaceView) => { view.agents.find(agent => agent.id === "moss")!.state = "unknown"; };
  const item = strips(open("Normal day", silent, 0)).find(strip => strip.label === "Last reported as working")!;
  expect(item).toMatchObject({ side: null, time: "change" });
});

test("an item that appears after Caught up with an older time is new here, not since the mark", () => {
  const { view, ...before } = open("Normal day");
  const mark = moved(view.now, { known: strips(before).map(stamp) });
  view.machines.find(machine => machine.id === "mobile")!.identityWarning = { fingerprint: "5b07-fe19-d6a2", attempts: 1, firstAt: view.now - 2 * hour, lastAt: view.now - 2 * hour };
  view.agents.find(agent => agent.id === "moss")!.state = "unknown";
  const read = () => strips(brief(view, deriveAlerts(view), { mark, since: [], gap: null }));
  const side = (label: string) => read().find(strip => strip.label === label)!.side;
  for (const label of ["Another key was shown", "Last reported as working", "Status unknown"]) expect(side(label), label).toBe("new");
  view.machines.find(machine => machine.id === "mobile")!.identityWarning!.firstAt = view.now + minute;
  expect(side("Another key was shown")).toBe("since");
});

test("an entry that arrives late with an earlier time is not after the mark", () => {
  const { entries, view } = open("Normal day");
  const [seen, late, odd] = [entries[0]!, { ...entries[0]!, id: "late", at: view.now - minute }, { ...entries[0]!, id: "odd", at: NaN }];
  expect(after(moved(view.now, { seen: seen.id }), [odd, late, ...entries])).toEqual([]);
  // Right after the entry at the mark, the order of the record tells it.
  expect(after(moved(seen.at, { seen: seen.id }), [odd, late, ...entries])).toEqual([odd, late]);
});

test("one unreadable time does not hide a later one of the same task", () => {
  const { view } = open("Normal day");
  const task = open("Normal day", undefined, 0).rest[0]!;
  view.tasks.find(item => item.id === task.id)!.changedAt = view.now - minute;
  view.messages.push({ ...view.messages[0]!, id: "odd", at: NaN, taskId: task.id });
  const { changes, rest } = brief(view, deriveAlerts(view), { mark: moved(view.now - 2 * minute), since: [], gap: "unreadable" });
  expect(titles(rest)).not.toContain(task.title);
  expect(changes!.find(change => change.task?.id === task.id)!.at).toBe(view.now - minute);
});
