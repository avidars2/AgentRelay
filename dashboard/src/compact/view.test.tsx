// The view "Needs you" as it is drawn: the rules of its plan (#54), beside those that only a browser can
// measure (e2e/compact.spec.ts) and the one about its imports (rules.test.ts).
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OverlayRoot } from "../components/overlay";
import type { Connection, Intent, Message, Scenario, Section, WorkspaceSource, WorkspaceView } from "../contracts";
import { fixture as seeded } from "../fixtures";
import { waitForView } from "../shared/from-afar";
import { plainSent, stricterSent } from "../shared/remote-view";
import { useWorkspace, WorkspaceProvider, type Selection, type Workspace } from "../shared/workspace";
import { Notices } from "../shell/notices";
import { SectionView } from "../shell/section";
import { CompactMain } from "./frame";

const user = userEvent.setup();
const minute = 60_000, day = 86_400_000;
const madeUp = `ghp_${"a1".repeat(12)}`;
beforeEach(() => { location.hash = "#/A/needs-you"; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// The service always says which chains a limit has stopped, and here that no message waits.
const fixture = (scenario: Scenario): WorkspaceView => {
  const view = { chains: { limit: 50, mostLimit: 200, ended: [] }, waitingFromAfar: 0, ...seeded(scenario) };
  view.capabilities = { ...view.capabilities, chain_resume: { available: true } };
  return view;
};
const quiet = () => fixture("Completed");
const task = (view: WorkspaceView, id: string) => view.tasks.find(item => item.id === id)!;
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
const updating: Connection = { state: "reconnecting", cause: "view", connected: true, reason: "Updating." };
const lost: Connection = { state: "offline", reason: "The service does not answer." };

// The view, or the full page once he has gone there, with one view of the workspace and one state of the connection.
async function open(start: WorkspaceView, set = plainSent, connection: Connection = { state: "online" }) {
  const sent: Intent[] = [];
  const source: WorkspaceSource = {
    snapshot: async () => start, subscribe: () => () => {}, watchConnection: () => () => {}, close() {},
    submit: async intent => { sent.push(intent); return { status: "unknown", message: "This test has no service." }; }, history: async () => ({ entries: [], next: null })
  };
  let workspace!: Workspace, change!: (next: { view?: WorkspaceView; connection?: Connection }) => void;
  function Place() {
    workspace = useWorkspace();
    return workspace.compact ? <CompactMain /> : <main id="content" tabIndex={-1}><SectionView /></main>;
  }
  function Page() {
    const [state, setState] = useState({ view: set.view(start), connection: { state: "online" } as Connection });
    change = next => setState(old => ({ ...old, ...next }));
    return <WorkspaceProvider source={source} {...state}><OverlayRoot><Place /><Notices /></OverlayRoot></WorkspaceProvider>;
  }
  render(<Page />);
  // As it goes: a view of now first, and then the connection changes.
  await act(async () => { change({ connection }); });
  return {
    sent, workspace: () => workspace,
    show: (view: WorkspaceView) => act(async () => { change({ view: set.view({ ...view, version: view.version + 1 }) }); }),
    connect: (connection: Connection) => act(async () => { change({ connection }); }),
    go: (section: Section, selection?: Partial<Selection>) => act(async () => { workspace.go(section, selection); })
  };
}
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const gateOf = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true" ? document.getElementById(item.getAttribute("aria-describedby")!)!.textContent! : "on";
const list = () => screen.getByRole("list", { name: "What needs you, most pressing first" });
const items = () => within(list()).getAllByRole("listitem");
const item = (title: string) => items().find(row => within(row).queryByRole("heading", { name: title }))!;
// Some words are drawn for the eye and read out by the button itself.
const seen = (box: HTMLElement) => { const copy = box.cloneNode(true) as HTMLElement; for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove(); return copy.textContent!; };

// Everything that can be pressed on the view, in one workspace.
function busy() {
  const view = fixture("Approvals pending"), session = { expires: view.now + day, paused: false };
  for (const one of view.agents) one.session = { ...session };
  const at = { changedAt: view.now - 5 * minute, activeRevision: null, evidence: null };
  Object.assign(task(view, "demo-1"), at, { phase: "accepted", hold: "conflict", owner: "flint" });
  Object.assign(task(view, "canyon-terrain"), at, { phase: "uncertain", activeRevision: 1, owner: "flint" });
  Object.assign(agent(view, "flint"), { state: "unresponsive" });
  Object.assign(task(view, "launch-page"), at, { phase: "accepted", owner: "sable" });
  agent(view, "sable").session!.expires = view.now - minute;
  agent(view, "rowan").session!.paused = true;
  view.chains!.ended = [{ at: view.now, sender: "flint", to: { kind: "agent", id: "iris" }, replyTo: null }];
  view.waitingFromAfar = 2;
  return view;
}
const hidden = () => {
  const view = busy();
  for (const id of ["seam-merge", "demo-1"]) task(view, id).instruction = `Use ${madeUp}`;
  return view;
};
const frozen = () => ({ ...busy(), frozen: true });

test.each<[string, () => WorkspaceView, typeof plainSent, Connection, Record<string, unknown>]>([
  ["with a view of now", busy, plainSent, { state: "online" }, { approve: "on", reject: "on", pause: "on", resume: "on", limit: "on" }],
  ["while the view is updating", busy, plainSent, updating, { approve: waitForView, reject: "on", pause: "on", resume: waitForView, limit: waitForView }],
  ["without a connection", busy, plainSent, lost, { reject: expect.stringMatching(/^Not connected/), pause: expect.stringMatching(/^Not connected/) }],
  ["frozen", frozen, plainSent, { state: "online" }, { approve: "Everything is frozen. Resume before you approve new work.", reject: "on" }],
  ["frozen and updating", frozen, plainSent, updating, { approve: waitForView, reject: "on" }],
  ["with a hidden part", hidden, stricterSent, { state: "online" },
    { approve: expect.stringMatching(/^Only at the machine\. Part of this request is hidden/), reject: "on", resolve: expect.stringMatching(/^Only at the machine\. Part of this task is hidden/) }]
])("rule 2: each button has the gate of the full page, %s", async (_, start, set, connection, checks) => {
  const { workspace, go } = await open(start(), set, connection);
  const { view } = workspace(), here = new Map<string, string>();
  for (const one of within(screen.getByRole("main")).getAllByRole("button")) here.set(one.getAttribute("aria-label") ?? one.textContent!, gateOf(one));
  const found: Record<string, string> = {}, wanted: Record<string, string> = {};
  const compare = (name: string, there: HTMLElement) => {
    expect(here.has(name), name).toBe(true);
    found[name] = here.get(name)!;
    // The menu of an agent says its reason below the label, and a dialog of its own in the button.
    wanted[name] = there.getAttribute("role") === "menuitem" ? there.querySelector("small")?.textContent ?? "on" : gateOf(there);
  };
  for (const approval of view.approvals) {
    await go("Approvals", { approval: approval.id });
    const yes = approval.kind === "human_check" ? "Confirm result" : "Approve";
    compare(`${yes}: ${approval.action}`, button(yes));
    compare(`Reject: ${approval.action}`, button("Reject"));
  }
  for (const [id, label] of [["demo-1", "Resolve hold"], ["canyon-terrain", "Reconcile outcome"]] as const) {
    await go("Tasks", { task: id });
    const { title } = task(view, id);
    compare(`${label}: ${title}`, button(label, screen.getByRole("group", { name: `Actions for ${title}` })));
  }
  await go("Machines");
  const { machine } = agent(view, "sable");
  if (!screen.queryByRole("button", { name: "Extend the working session of Sable" })) {
    await user.click(screen.getAllByRole("button", { name: new RegExp(view.machines.find(one => one.id === machine)!.name) })[0]!);
  }
  compare("Extend the working session of Sable", button("Extend the working session of Sable"));
  await go("Agents");
  compare("Let them go on", button("Let them go on"));
  for (const [name, label] of [["Flint", "Pause Flint"], ["Rowan", "Resume Rowan"]] as const) {
    await user.click(screen.getAllByRole("button", { name: `Actions for ${name}` })[0]!);
    compare(label, screen.getByRole("menuitem", { name: new RegExp(`^${label}`) }));
    await user.keyboard("{Escape}");
  }
  expect(found).toEqual(wanted);
  // Nothing that asks for something was left out: all others only lead to a page.
  const others = [...here.keys()].filter(name => !(name in found));
  expect(others.filter(name => !/^(Open( |:|$)|See what failed: |(Overview|Agents|Tasks|Messages|Approvals|Machines|History|Settings)\b)/.test(name))).toEqual([]);
  // And the gates are the ones that they should be, so two wrong ones cannot agree.
  const merge = view.approvals.find(one => one.taskId === "seam-merge")!.action;
  expect({ approve: found[`Approve: ${merge}`], reject: found[`Reject: ${merge}`], pause: found["Pause Flint"], resume: found["Resume Rowan"], limit: found["Let them go on"],
    resolve: found[`Resolve hold: ${task(view, "demo-1").title}`] }).toMatchObject(checks);
});

test("rule 2: a button that is off says why in words once, and opens nothing", async () => {
  const { sent } = await open(hidden(), stricterSent);
  const row = item("Start merge work for “Merge the seam fix”");
  await user.click(button(/^Approve: /, row));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(seen(row).match(/Only at the machine\. Part of this request is hidden/g)).toHaveLength(1);
  await user.click(button(/^Reject: /, row));
  expect(dialog()).toHaveAccessibleName("Reject this request");
  expect(sent).toEqual([]);
});

test("rule 1: approving goes through the dialog of the full page, with its proof said before", async () => {
  const { sent } = await open(busy());
  await user.click(button("Approve: Start merge work for “Merge the seam fix”"));
  expect(dialog()).toHaveAccessibleName("Approve this request");
  expect(dialog()).toHaveTextContent("This needs your passkey");
  await user.keyboard("{Escape}");
  await user.click(button("Reject: Start merge work for “Merge the seam fix”"));
  await user.click(button("Reject", dialog()));
  expect(sent).toEqual([expect.objectContaining({ kind: "decide", approved: false, taskId: "seam-merge" })]);
});

test("rule 5: the order for a reader and the keyboard is the one on the screen", async () => {
  const view = busy();
  view.frozen = true;
  view.omitted = { tasks: 3, messages: 0 };
  Object.assign(task(view, "seam-fix"), { phase: "failed", changedAt: view.now - 3 * day });
  view.messages.push(message(view, "iris", 5));
  await open(view, plainSent, lost);
  const main = screen.getByRole("main"), text = main.textContent!;
  const places = ["Old data.", "Everything was frozen", "needed you at", "older tasks are left out", "Conflicting instructions", "A limit stopped", "Written to you", "1 failure older than a day", "Rowan is paused.", "All pages"].map(part => text.indexOf(part));
  expect(places.filter(place => place < 0)).toEqual([]);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  // Nothing takes a place of its own in the row of the keyboard.
  expect([...main.querySelectorAll("[tabindex]")].filter(one => one !== main && (one as HTMLElement).tabIndex > 0)).toEqual([]);
});

test("rule 5: each thing is an entry of the list with a heading, and each button names its thing", async () => {
  await open(busy());
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nine things need you");
  expect(items()).toHaveLength(9);
  for (const row of items()) {
    const title = within(row).getByRole("heading", { level: 2 }).textContent!, name = title.split(" ")[0]!;
    for (const one of within(row).getAllByRole("button")) expect(one.getAttribute("aria-label"), title).toContain(one.textContent!.startsWith("Extend") || /^(Pause|Resume)$/.test(one.textContent!) ? name : title);
  }
  const names = within(screen.getByRole("main")).getAllByRole("button").map(one => one.getAttribute("aria-label") ?? one.textContent);
  expect(new Set(names).size).toBe(names.length);
});

function message(view: WorkspaceView, sender: string, ago: number, extra: Partial<Message> = {}): Message {
  return { id: `new-${sender}-${ago}`, sender, kind: "message", to: { kind: "agent", id: "operator" }, text: `From ${sender}`, at: view.now - ago * minute, taskId: null, replyTo: null, ackRequested: false, deliveries: [], ...extra };
}

test("rule 6: a dialog stays when its row goes away, says so, and the focus lands on the page", async () => {
  const start = busy(), page = await open(start);
  // Each way to open one, and what takes its row away.
  const ways: [string, string, (view: WorkspaceView) => void][] = [
    ["Approve: Start merge work for “Merge the seam fix”", "This request is no longer waiting.", view => { view.approvals = view.approvals.filter(one => one.taskId !== "seam-merge"); }],
    [`Resolve hold: ${task(start, "demo-1").title}`, "This no longer fits the task.", view => { Object.assign(task(view, "demo-1"), { phase: "completed", hold: null, version: 99 }); }],
    [`Reconcile outcome: ${task(start, "canyon-terrain").title}`, "This no longer fits the task.", view => { Object.assign(task(view, "canyon-terrain"), { phase: "completed", activeRevision: null, version: 99 }); }],
    ["Extend the working session of Sable", "Extend the working session of Sable", view => { agent(view, "sable").session!.expires = view.now + day; }],
    ["Pause Flint", "Pause Flint", view => { agent(view, "flint").state = "working"; }],
    ["Resume Rowan", "Resume Rowan", view => { agent(view, "rowan").session!.paused = false; }],
    ["Let them go on", "Let agents go on writing", view => { view.chains!.ended = []; view.waitingFromAfar = 0; }]
  ];
  const read: string[] = [];
  for (const [name, says, takeAway] of ways) {
    await page.show(start);
    await user.click(button(name));
    expect(dialog(), name).toBeVisible();
    const next = structuredClone(start);
    takeAway(next);
    await page.show(next);
    expect(dialog(), name).toBeVisible();
    // A dialog shows the view that it was opened with until he asks for the newest state.
    const latest = within(dialog()).queryByRole("button", { name: "Review the latest state" });
    if (latest) {
      await user.click(latest);
      expect(dialog(), name).toHaveTextContent(says);
      read.push(name);
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name }), `${name} is still there`).toBeNull();
    await waitFor(() => expect(document.activeElement, name).toBe(screen.getByRole("main")));
  }
  // Pausing asks for no newer state, and an outcome only once one is chosen.
  expect(read).toEqual(ways.map(([name]) => name).filter(name => !/^(Reconcile|Pause)/.test(name)));
});

test("rule 6: closed while its row stands, a dialog gives the focus back to its button", async () => {
  await open(busy());
  for (const name of ["Approve: Start merge work for “Merge the seam fix”", "Extend the working session of Sable", "Pause Flint", "Let them go on"]) {
    await user.click(button(name));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement, name).toBe(button(name)));
  }
});

test("rule 6: going to a page and back lands on the page and not on nothing", async () => {
  const { workspace } = await open(busy());
  await user.click(button("Open: Start merge work for “Merge the seam fix”"));
  expect(workspace()).toMatchObject({ section: "Approvals", compact: false, selection: { approval: expect.anything() } });
  expect(document.activeElement).not.toBe(document.body);
  await act(async () => { (document.activeElement as HTMLElement).blur(); workspace().openCompact(); });
  expect(document.activeElement).toBe(screen.getByRole("main"));
  expect(screen.getByRole("main")).toHaveAccessibleName("Needs you");
});

test("rule 9: what is not known is said, never counted as none", async () => {
  const view = quiet();
  delete view.waitingFromAfar;
  const page = await open(view), limit = () => screen.getByRole("region", { name: "Limit on messages" });
  expect(seen(limit())).toContain("This page does not know how many of your messages wait");
  expect(screen.queryByText(/Nothing needs you/)).toBeNull();
  // The view keeps its name for a reader when it has no heading to show.
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Needs you");
  // Also while the button has another reason to be off.
  await page.connect(lost);
  expect(seen(limit())).toContain("This page does not know how many of your messages wait.");
  await page.connect({ state: "online" });
  view.waitingFromAfar = 0;
  delete view.chains;
  await page.show(view);
  expect(limit()).toHaveTextContent("This page does not know whether a limit stopped messages of agents.");
  view.chains = { limit: 50, mostLimit: 200, ended: [] };
  await page.show(view);
  expect(screen.queryByRole("region", { name: "Limit on messages" })).toBeNull();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needs you now.");
});

test("rule 9: rows that the view leaves out are said beside the heading, with the way to the rest", async () => {
  const view = quiet(), page = await open(view), said = () => screen.getByRole("heading", { level: 1 }).parentElement!;
  expect(said()).not.toHaveTextContent("left out");
  for (const [omitted, text] of [
    [{ tasks: 3, messages: 0 }, "3 older tasks are left out of this view, so an old failure can be missing here."],
    [{ tasks: 0, messages: 1 }, "1 older message is left out of this view, so an old message can be missing here."],
    [{ tasks: 1, messages: 2 }, "1 older task and 2 older messages are left out of this view, so an old failure or an old message can be missing here."]
  ] as const) {
    await page.show({ ...view, omitted });
    expect(said()).toHaveTextContent(text);
  }
  await user.click(button("Open History", said()));
  expect(page.workspace()).toMatchObject({ section: "History", compact: false });
});

test("rule 9: old data is told in the past, and its times stand still", async () => {
  const page = await open(busy());
  expect(items()[0]).toHaveTextContent(/ago/);
  await page.connect(lost);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Nine things needed you at \d\d:\d\d$/);
  for (const row of items()) expect(row).not.toHaveTextContent(/ago\b/);
  expect(screen.getByText("Old data.")).toBeVisible();
});

test("nothing waits: the sentence, its time and all pages", async () => {
  const page = await open(quiet());
  const main = screen.getByRole("main");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needs you now.");
  expect(main).toHaveTextContent(/This is as of \d\d:\d\d\./);
  expect(screen.queryByRole("list", { name: /What needs you/ })).toBeNull();
  const pages = screen.getByRole("navigation", { name: "Sections" });
  expect(within(pages).getAllByRole("button").map(one => one.firstChild!.textContent)).toEqual(["Overview", "Agents", "Tasks", "Messages", "Approvals", "Machines", "History", "Settings"]);
  await user.click(button(/^Tasks/, pages));
  expect(page.workspace()).toMatchObject({ section: "Tasks", compact: false });
});

test("messages stand as plain text, cut at a word, at most three, and never in the heading", async () => {
  const view = quiet();
  const long = `<b>Look</b> ${"terrain ".repeat(60)}`;
  view.messages.push(message(view, "iris", 1, { text: long }), message(view, "flint", 2), message(view, "sable", 3), message(view, "moss", 4), message(view, "wren", 5));
  const { workspace } = await open(view), part = screen.getByRole("region", { name: "Written to you" });
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needs you now.");
  expect(within(part).getAllByRole("listitem")).toHaveLength(3);
  const text = part.querySelector(".compact-text")!;
  expect(text.textContent).toMatch(/^<b>Look<\/b> terrain.* terrain$/);
  expect(text.textContent!.length).toBeLessThanOrEqual(240);
  expect(part).toHaveTextContent("The message goes on in Messages.");
  expect(part).toHaveTextContent("2 more agents have written to you.");
  await user.click(button("Open message from Iris", part));
  expect(workspace()).toMatchObject({ section: "Messages", selection: { message: "new-iris-1" } });
});

test("failures older than a day stand in one line until he asks for them", async () => {
  const view = quiet();
  for (const id of ["demo-1", "canyon-terrain"]) Object.assign(task(view, id), { phase: "failed", changedAt: view.now - 2 * day });
  const { workspace } = await open(view), part = screen.getByRole("region", { name: "Failures older than a day" });
  expect(part).toHaveTextContent("2 failures older than a day");
  expect(within(part).queryAllByRole("listitem")).toEqual([]);
  await user.click(button("Show the failures older than a day", part));
  expect(within(part).getAllByRole("listitem")).toHaveLength(2);
  expect(button("Hide the failures older than a day", part)).toHaveAttribute("aria-expanded", "true");
  await user.click(button(/^See what failed: /, within(part).getAllByRole("listitem")[0]!));
  expect(workspace()).toMatchObject({ section: "Tasks", compact: false });
});

test("a failure to draw keeps to the view, and the bar above it goes on", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = quiet();
  const page = await open(view);
  // Stands for a fault of the page. Nothing but the model sorts messages in this way.
  const spy = vi.spyOn(Array.prototype, "toSorted").mockImplementation(() => { throw Error("made up"); });
  await page.show(structuredClone(view));
  spy.mockRestore();
  expect(screen.getByRole("alert")).toHaveTextContent("This view failed to draw.");
  await user.click(button("Draw it again"));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needs you now.");
});

test("a freeze says only what is so, with nothing, one and many", async () => {
  const view = { ...quiet(), frozen: true }, page = await open(view), said = () => screen.getByRole("region", { name: "Everything is frozen" }).querySelector("p")!.textContent;
  expect(said()).toBe("No task is in flight. No task is held back.");
  const count = async (flying: number, held: number) => {
    const next = structuredClone(view), rows = next.tasks.slice(0, flying + held);
    expect(rows).toHaveLength(flying + held);
    rows.forEach((row, index) => Object.assign(row, { hold: null, pending: null, requires: [], evidence: null }, index < flying ? { phase: "running", activeRevision: row.revision, owner: "flint" } : { phase: "accepted", activeRevision: null, owner: "flint" }));
    await page.show(next);
    return said();
  };
  expect(await count(1, 1)).toBe("1 task is in flight, not interrupted. 1 task is held back until you resume.");
  expect(await count(2, 3)).toBe("2 tasks are in flight, not interrupted. 3 tasks are held back until you resume.");
  expect(await count(0, 2)).toBe("No task is in flight. 2 tasks are held back until you resume.");
  expect(await count(2, 0)).toBe("2 tasks are in flight, not interrupted. No task is held back.");
});

test("beside “Nothing needs you now.” the pages say quietly what their numbers count", async () => {
  const view = quiet();
  // Between two agents, so he has nothing to do about it.
  view.messages.push(message(view, "iris", 5, { to: { kind: "agent", id: "flint" }, deliveries: [{ agent: "flint", state: "failed", reason: null }] }));
  const page = await open(view), pages = () => within(screen.getByRole("navigation", { name: "Sections" }));
  const failed = view.messages.filter(one => one.deliveries.some(({ state }) => state === "failed" || state === "unknown")).length;
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needs you now.");
  expect(pages().getByRole("button", { name: /^Messages/ })).toHaveAccessibleName(`Messages ${failed} failed or not known`);
  expect(screen.getByRole("main")).not.toHaveTextContent("need attention");
  // The colour of an alarm belongs to this class.
  expect(screen.getByRole("main").querySelector(".count")).toBeNull();
  await page.show(busy());
  const other = busy(), names = pages().getAllByRole("button").map(one => one.textContent);
  expect(names).toContain(`Approvals ${other.approvals.length} waiting`);
  expect(names).toContain("Tasks 2 on hold or to settle");
  const changed = structuredClone(view);
  changed.machines.find(({ host }) => !host)!.trust = "changed";
  await page.show(changed);
  expect(pages().getByRole("button", { name: /^Machines/ })).toHaveAccessibleName("Machines 1 where another key was shown");
});

test("a row that stays for its dialog follows the agent as it is now, and leaves no empty list", async () => {
  const start = busy(), page = await open(start), name = "Extend the working session of Sable";
  await user.click(button(name));
  await user.keyboard("{Escape}");
  expect(gateOf(button(name))).toBe("on");
  const gone = structuredClone(start);
  agent(gone, "sable").session = null;
  await page.show(gone);
  expect(gateOf(button(name))).toBe("Sable has no working session. Start a new one for it in Agents.");
  await page.show(quiet());
  expect(document.querySelectorAll("li[hidden]")).toHaveLength(1);
  expect(screen.queryByRole("list", { name: /What needs you/ })).toBeNull();
});

test("while the view is updating it offers here only what it has, and says where the rest is", async () => {
  const page = await open(busy(), plainSent, updating), said = () => document.querySelector(".stale")!;
  expect(said()).toHaveTextContent("You can already freeze all work and reject a request here, pause an agent in Agents and revoke a working session in Machines. Everything else waits for the view of now.");
  await page.connect({ state: "online" });
  expect(said()).toBeNull();
});
