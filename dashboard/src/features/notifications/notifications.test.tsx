import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, type Scenario, type WorkspaceSource, type WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { fixture } from "../../fixtures";
import { createPreview } from "../../preview";
import { useWorkspace, WorkspaceProvider } from "../../shared/workspace";
import { App } from "../../shell/app";
import { AlertBell, AlertList, deriveAlerts, globals, NotificationPreferences } from "./index";
import { savePreferences } from "./settings";

const storageKey = "agentrelay.notifications";
const night = { enabled: true, start: "22:00", end: "07:00" };
const at = (hour: number, minute = 0) => new Date(2026, 8, 14, hour, minute);
const stored = () => JSON.parse(localStorage.getItem(storageKey) ?? "null");

// The bell never asks its source for anything. Alerts come from the view.
const never = vi.fn(() => { throw Error("Alerts must come from the view alone"); });
const source = { snapshot: never, subscribe: never, watchConnection: never, submit: never, history: never,
  close: never } as unknown as WorkspaceSource;

// Stands in for the browser. Records what would reach the desktop.
function desktop(permission: NotificationPermission, answer = permission) {
  let current = permission;
  const shown: { title: string; body: string }[] = [];
  const options: NotificationOptions[] = [];
  const request = vi.fn(async () => current = answer);
  vi.stubGlobal("Notification", class {
    static get permission() { return current; }
    static requestPermission = request;
    constructor(title: string, given: NotificationOptions = {}) {
      shown.push({ title, body: given.body ?? "" });
      options.push(given);
    }
    close() {}
  });
  return { shown, options, request };
}

function Where() {
  const { section, selection } = useWorkspace();
  const chosen = Object.entries(selection).filter(([, id]) => id !== null).map(([kind, id]) => `${kind}=${id}`);
  return <output>{section} {chosen.join(" ")}</output>;
}
function show(view: WorkspaceView, clock = () => at(12)) {
  const page = (next: WorkspaceView) =>
    <WorkspaceProvider source={source} view={next} connection={{ state: "online" }}>
      <OverlayRoot><AlertBell clock={clock} /><main id="content" tabIndex={-1}><Where /></main></OverlayRoot>
    </WorkspaceProvider>;
  const drawn = render(page(view));
  return (next: WorkspaceView) => drawn.rerender(page(next));
}
// The same workspace a moment later, with a change.
function later(view: WorkspaceView, change: (next: WorkspaceView) => void = () => {}) {
  const next = structuredClone(view);
  next.version++;
  next.now += 5_000;
  change(next);
  return next;
}
const conflict = (id: string) => (view: WorkspaceView) => {
  Object.assign(view.tasks.find(task => task.id === id)!, { hold: "conflict", changedAt: view.now });
};
const spoken = () => document.querySelector("[aria-live=polite]")!;
const bell = () => screen.getByRole("button", { name: /^Alerts/ });

beforeEach(() => {
  location.hash = "";
  localStorage.clear();
  never.mockClear();
});
afterEach(() => {
  cleanup();
  expect(never).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the shell gets the bell as its only global control", () => {
  expect(globals).toEqual([AlertBell]);
});

test.each(scenarios)("%s shows its alerts in the bell, most urgent first", async scenario => {
  const user = userEvent.setup();
  const view = fixture(scenario);
  const alerts = deriveAlerts(view);
  show(view);
  expect(bell()).toHaveAccessibleName(alerts.length ? new RegExp(`${alerts.length} need attention`)
    : /nothing needs attention/);
  await user.click(bell());
  const panel = screen.getByRole("dialog", { name: "Alerts" });
  if (!alerts.length) {
    expect(within(panel).getByText("Nothing needs your attention.")).toBeVisible();
    expect(within(panel).queryByRole("list", { name: /most urgent/ })).toBeNull();
  } else {
    const rows = within(within(panel).getByRole("list", { name: "Alerts, most urgent first" })).getAllByRole("button");
    expect(rows.map(row => row.querySelector("strong")!.textContent)).toEqual(alerts.map(alert => alert.title));
    rows.forEach((row, index) => expect(row).toHaveTextContent(alerts[index]!.label));
  }
  // Finished work is there, but it is not counted and not styled as an alert.
  const done = view.tasks.filter(task => task.phase === "completed");
  const finished = within(panel).getByRole("list", { name: "Finished work" });
  expect(within(finished).getAllByRole("button")).toHaveLength(Math.min(3, done.length));
  expect(finished.querySelector(".alert-item")).toBeNull();
});

test("the list works by keyboard and every alert leads to its cause", async () => {
  const user = userEvent.setup();
  show(fixture("Conflicting instructions"));
  await user.tab();
  expect(bell()).toHaveFocus();
  await user.keyboard("{Enter}");
  const panel = screen.getByRole("dialog", { name: "Alerts" });
  const rows = within(panel).getAllByRole("button");
  await waitFor(() => expect(rows[0]).toHaveFocus());
  expect(rows[0]).toHaveAccessibleName(/Conflicting instructions.*Package the canyon map.*Open in Tasks/);
  // Focus stays inside the open list.
  for (let index = 1; index < rows.length; index++) {
    await user.tab();
    expect(rows[index]).toHaveFocus();
  }
  await user.tab();
  expect(rows[0]).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(bell()).toHaveFocus());

  const targets: [RegExp, string][] = [[/Fix tile seams/, "Tasks task=seam-fix"], [/Render box/, "Machines task=seam-fix machine=render"]];
  for (const [name, place] of targets) {
    bell().focus();
    await user.keyboard("{Enter}");
    const row = within(screen.getByRole("dialog")).getByRole("button", { name });
    row.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent(place);
    expect(screen.queryByRole("dialog")).toBeNull();
    // The operator continues where the alert led, not back at the bell.
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
  }
  bell().focus();
  await user.keyboard("{Enter}");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Notification settings" }));
  expect(screen.getByRole("status")).toHaveTextContent("Settings");
});

test("an alert about a machine opens that machine, whatever was looked at before", async () => {
  const user = userEvent.setup();
  location.hash = "#/A/machines/conflicting-instructions";
  render(<App source={createPreview(location.hash)} />);
  const shown = (name: string) => screen.findByRole("heading", { name, level: 2 });
  await screen.findByText(/synthetic data/i);
  await user.click(screen.getByRole("button", { name: /^Render box/ }));
  await shown("Render box");
  // The selection still names the machine when an agent elsewhere is chosen.
  const nav = within(screen.getByRole("navigation", { name: "Sections" }));
  await user.click(nav.getByRole("button", { name: /^Agents/ }));
  await user.click(screen.getAllByRole("button", { name: /^Flint/ })[0]!);
  await user.click(bell());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Render box/ }));
  expect(screen.getByRole("main", { name: "Machines" })).toBeVisible();
  await shown("Render box");
  expect(screen.queryByRole("heading", { name: "Build laptop", level: 2 })).toBeNull();
});

test("alert times follow the view clock, not the browser clock", async () => {
  const user = userEvent.setup();
  vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2031, 0, 1));
  const view = fixture("Conflicting instructions");
  const update = show(view);
  await user.click(bell());
  const row = () => within(screen.getByRole("dialog")).getByRole("button", { name: /Package the canyon map/ });
  expect(row()).toHaveTextContent("47 min ago");
  update({ ...structuredClone(view), now: view.now + 13 * 60_000 });
  expect(row()).toHaveTextContent("1 h ago");
  vi.restoreAllMocks();
});

test("an embedded list can be short and still says how much is left out", async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<WorkspaceProvider source={source} view={fixture("Approvals pending")} connection={{ state: "online" }}>
    <AlertList limit={2} onNavigate={done} clock={() => at(12)} /><Where /></WorkspaceProvider>);
  const rows = within(screen.getByRole("list", { name: "Alerts, most urgent first" })).getAllByRole("button");
  expect(rows).toHaveLength(2);
  expect(screen.getByText("3 more in the alert list of the top bar.")).toBeVisible();
  await user.click(rows[0]!);
  expect(screen.getByRole("status")).toHaveTextContent("Approvals task=load-stall approval=gate-load-stall-5");
  expect(done).toHaveBeenCalledOnce();
});

test("quiet hours keep urgent alerts on top and send nothing to the desktop", async () => {
  vi.useFakeTimers();
  const { shown } = desktop("granted");
  savePreferences({ desktop: true, quiet: night });
  let now = at(23, 30);
  const view = fixture("Conflicting instructions");
  const update = show(view, () => now);
  // Four urgent alerts. The changed identity waits.
  expect(bell()).toHaveAccessibleName(/4 need attention, quiet hours/);
  act(() => bell().click());
  const panel = screen.getByRole("dialog", { name: "Alerts" });
  expect(within(panel).getByText(/Quiet hours until 07:00/)).toBeVisible();
  expect(within(within(panel).getByRole("list", { name: "Alerts, most urgent first" })).getAllByRole("button")).toHaveLength(4);
  const held = within(panel).getByRole("list", { name: "Waiting until quiet hours end" });
  expect(within(held).getByRole("button")).toHaveTextContent("Render box");
  fireEvent.keyDown(panel, { key: "Escape" });

  // A new urgent cause shows at once, without a desktop notification.
  const next = later(view, change => { change.tasks.find(task => task.id === "save-review")!.phase = "failed"; });
  update(next);
  expect(bell()).toHaveAccessibleName(/5 need attention/);
  expect(shown).toEqual([]);
  // More views in quiet hours do not queue more.
  update(later(next));
  act(() => { vi.advanceTimersByTime(180_000); });
  expect(shown).toEqual([]);

  // Quiet hours end. What arose meanwhile is announced once.
  now = at(7, 0);
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(bell()).toHaveAccessibleName(/6 need attention$/);
  act(() => bell().click());
  expect(within(screen.getByRole("list", { name: "Alerts, most urgent first" })).getAllByRole("button")).toHaveLength(6);
  expect(screen.queryByRole("list", { name: "Waiting until quiet hours end" })).toBeNull();
  expect(shown).toEqual([{ title: "AgentRelay preview", body: "1 new alert needs your attention." }]);
  act(() => { vi.advanceTimersByTime(600_000); });
  expect(shown).toHaveLength(1);
});

test("one desktop notification for each new cause, with nothing private in it", () => {
  const { shown, request } = desktop("granted");
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  const first = fixture("Normal day");
  const update = show(first);
  // What was there when the dashboard opened is not news.
  expect(shown).toEqual([]);
  // The same cause in a new view, with a new approval id.
  let view = later(first, next => {
    next.tasks.find(task => task.id === "seam-merge")!.version++;
    next.approvals[0]!.taskVersion++;
    next.approvals[0]!.id = "gate-seam-merge-4";
  });
  update(view);
  expect(shown).toEqual([]);

  update(view = later(view, conflict("demo-1")));
  expect(shown).toEqual([{ title: "AgentRelay preview", body: "1 new alert needs your attention." }]);
  for (let count = 0; count < 4; count++) update(view = later(view));
  expect(shown).toHaveLength(1);

  // Two causes at once are one notification.
  update(view = later(view, next => {
    conflict("load-stall")(next);
    next.machines[1]!.trust = "changed";
  }));
  expect(shown).toHaveLength(2);
  expect(shown[1]!.body).toBe("2 new alerts need your attention.");

  // A cause that went away and came back is new again.
  update(view = later(view, next => { next.tasks.find(task => task.id === "demo-1")!.hold = null; }));
  expect(shown).toHaveLength(2);
  update(view = later(view, conflict("demo-1")));
  expect(shown).toHaveLength(3);

  // A live workspace is not called a preview.
  update(later({ ...view, mode: "live" }, conflict("seam-merge")));
  expect(shown[3]!.title).toBe("AgentRelay");

  const text = shown.map(note => `${note.title} ${note.body}`).join(" ");
  const secrets = [view.id, view.name, ...view.tasks.flatMap(task => [task.id, task.title, task.instruction, task.evidence]),
    ...view.agents.flatMap(agent => [agent.id, agent.name]), ...view.machines.flatMap(machine => [machine.id, machine.name]),
    ...view.messages.flatMap(message => [message.id, message.text])];
  for (const secret of secrets) if (secret) expect(text).not.toContain(secret);
  expect(request).not.toHaveBeenCalled();
});

test("a lost instruction of the operator reaches the desktop once, without its text", () => {
  const { shown, options } = desktop("granted");
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  let view = fixture("Normal day");
  const update = show(view);
  const lose = (sender: string, id: string) => (next: WorkspaceView) => {
    next.messages.push({ ...next.messages[0]!, id, sender, text: "Private words",
      deliveries: [{ agent: "flint", state: "unknown", reason: null }] });
  };
  update(view = later(view, lose("iris", "m-agent")));
  expect(shown).toEqual([]);
  update(view = later(view, lose("operator", "m-own")));
  update(view = later(view, next => { next.messages.at(-1)!.deliveries[0]!.state = "failed"; }));
  expect(shown).toEqual([{ title: "AgentRelay preview", body: "1 new alert needs your attention." }]);
  // It takes the place of the last one, and must still be noticed.
  expect(options[0]).toMatchObject({ tag: "agentrelay-alerts", renotify: true });
});

test("a new alert is spoken once, never on load and not again with every view", () => {
  vi.useFakeTimers();
  let view = fixture("Normal day");
  const update = show(view);
  const region = spoken();
  expect(region).toBeEmptyDOMElement();
  update(view = later(view));
  expect(region).toBeEmptyDOMElement();
  update(view = later(view, conflict("demo-1")));
  expect(region).toHaveTextContent("1 new alert needs your attention.");
  const first = region.firstChild;
  update(view = later(view));
  expect(region.firstChild).toBe(first);
  // The same words for another cause are a change, so they are spoken too.
  update(view = later(view, conflict("load-stall")));
  expect(region).toHaveTextContent("1 new alert needs your attention.");
  expect(region.firstChild).not.toBe(first);
  // An open list hides the rest of the page from a screen reader, but not this.
  act(() => bell().click());
  expect(region.closest("[aria-hidden=true]")).toBeNull();
  // Views that keep coming do not keep the words there.
  for (let count = 0; count < 5; count++) {
    act(() => { vi.advanceTimersByTime(2_000); });
    update(view = later(view));
  }
  expect(region).toBeEmptyDOMElement();
  expect(spoken()).toBe(region);
});

test("in quiet hours only urgent alerts are spoken, and the others when they end", () => {
  vi.useFakeTimers();
  savePreferences({ desktop: false, quiet: night });
  let now = at(23);
  let view = fixture("Normal day");
  const update = show(view, () => now);
  update(view = later(view, next => { next.machines[1]!.trust = "changed"; }));
  expect(spoken()).toBeEmptyDOMElement();
  update(view = later(view, conflict("demo-1")));
  expect(spoken()).toHaveTextContent("1 new alert needs your attention.");
  act(() => { vi.advanceTimersByTime(20_000); });
  now = at(7);
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(spoken()).toHaveTextContent("1 new alert needs your attention.");
});

test("another scenario or a reset is a new start, not news", async () => {
  const user = userEvent.setup();
  const { shown } = desktop("granted");
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  const source = createPreview("");
  render(<App source={source} />);
  await screen.findByText(/synthetic data/i);
  await user.selectOptions(screen.getByLabelText("Scenario"), "Build failure" satisfies Scenario);
  expect(bell()).toHaveAccessibleName(/5 need attention/);
  expect(shown).toEqual([]);
  // One cause is settled. The reset brings it back.
  const view = await source.snapshot();
  const task = view.tasks.find(item => item.id === "canyon-lights")!;
  await act(async () => { await source.submit({ kind: "reconcile", operationId: "one", expectedVersion: view.version,
    taskId: task.id, taskVersion: task.version, outcome: "no_effect", evidence: "Nothing was written." }); });
  expect(bell()).toHaveAccessibleName(/4 need attention/);
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(bell()).toHaveAccessibleName(/5 need attention/);
  expect(shown).toEqual([]);
});

test("a live service that starts again still tells what is new", () => {
  const { shown } = desktop("granted");
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  const view: WorkspaceView = { ...fixture("Normal day"), mode: "live" };
  const update = show(view);
  update({ ...later(view, conflict("demo-1")), version: 1 });
  expect(shown).toEqual([{ title: "AgentRelay", body: "1 new alert needs your attention." }]);
});

test("nothing is sent before the operator opts in, also with permission given earlier", () => {
  const { shown, request } = desktop("granted");
  const view = fixture("Normal day");
  const update = show(view);
  update(later(view, conflict("demo-1")));
  expect(shown).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

test("the browser is asked only after a click on the opt-in, never on load", async () => {
  const user = userEvent.setup();
  const { shown, request } = desktop("default", "granted");
  show(fixture("Build failure"));
  render(<NotificationPreferences clock={() => at(12)} />);
  await user.click(bell());
  await user.keyboard("{Escape}");
  await user.click(screen.getByLabelText("Use quiet hours"));
  expect(request).not.toHaveBeenCalled();
  expect(shown).toEqual([]);

  await user.click(screen.getByRole("button", { name: "Turn on desktop notifications" }));
  expect(request).toHaveBeenCalledOnce();
  expect(stored().desktop).toBe(true);
  // The confirmation shows that it works, and it is as neutral as the rest.
  expect(shown).toEqual([{ title: "AgentRelay", body: "Desktop notifications are on for this browser." }]);
  expect(screen.getByText(/^On\./)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Turn off desktop notifications" }));
  expect(stored().desktop).toBe(false);
  expect(request).toHaveBeenCalledOnce();
  expect(screen.getByText(/^Off\./)).toBeVisible();
});

test("a refused permission is said plainly and the dashboard list keeps working", async () => {
  const user = userEvent.setup();
  const { shown, request } = desktop("default", "denied");
  const view = fixture("Build failure");
  const update = show(view);
  render(<NotificationPreferences clock={() => at(12)} />);
  await user.click(screen.getByRole("button", { name: "Turn on desktop notifications" }));
  expect(request).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent(/browser blocks notifications.*Alerts still appear in the dashboard/);
  expect(stored()?.desktop ?? false).toBe(false);
  expect(screen.getByRole("button", { name: "Turn on desktop notifications" })).toBeVisible();
  expect(screen.queryByText(/^On\./)).toBeNull();

  update(later(view, conflict("compass-icons")));
  expect(shown).toEqual([]);
  expect(bell()).toHaveAccessibleName(/6 need attention/);
  await user.click(bell());
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: /Redraw the compass icons/ })).toBeVisible();
});

test("a prompt that is closed without an answer leaves it off", async () => {
  const user = userEvent.setup();
  desktop("default", "default");
  render(<NotificationPreferences />);
  await user.click(screen.getByRole("button", { name: "Turn on desktop notifications" }));
  expect(screen.getByRole("alert")).toHaveTextContent("The browser did not give permission, so this stays off.");
  expect(stored()?.desktop ?? false).toBe(false);
});

test("permission that the browser took back turns the notifications off honestly", () => {
  const { shown } = desktop("denied");
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  const view = fixture("Normal day");
  const update = show(view);
  render(<NotificationPreferences />);
  expect(screen.getByText(/Turned on here, but the browser does not allow it now/)).toBeVisible();
  expect(screen.getByText(/browser blocks notifications for this page/)).toBeVisible();
  update(later(view, conflict("demo-1")));
  expect(shown).toEqual([]);
  expect(bell()).toHaveAccessibleName(/2 need attention/);
});

test("a browser without desktop notifications explains its control and keeps the list", async () => {
  const user = userEvent.setup();
  expect("Notification" in globalThis).toBe(false);
  savePreferences({ desktop: true, quiet: { ...night, enabled: false } });
  const view = fixture("Normal day");
  const update = show(view);
  render(<NotificationPreferences />);
  const control = screen.getByRole("button", { name: "Turn on desktop notifications" });
  expect(control).toHaveAttribute("aria-disabled", "true");
  expect(control).toHaveAccessibleDescription("This browser cannot show desktop notifications.");
  control.focus();
  expect(control).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByText(/cannot show desktop notifications\. Alerts still appear in the dashboard/)).toBeVisible();
  update(later(view, conflict("demo-1")));
  expect(bell()).toHaveAccessibleName(/2 need attention/);
});

test("a browser that grants but cannot show a notification is not reported as on", async () => {
  const user = userEvent.setup();
  const request = vi.fn(async () => "granted" as const);
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    static requestPermission = request;
    constructor() { throw new TypeError("Illegal constructor"); }
  });
  render(<NotificationPreferences />);
  await user.click(screen.getByRole("button", { name: "Turn on desktop notifications" }));
  expect(screen.getByRole("alert")).toHaveTextContent(/cannot show a notification from this page/);
  expect(stored()?.desktop ?? false).toBe(false);
});

test("quiet hours are set by keyboard and say whether they apply now", async () => {
  const user = userEvent.setup();
  let now = at(23, 30);
  render(<NotificationPreferences clock={() => now} />);
  expect(screen.getByText("Quiet hours are off.")).toBeVisible();
  await user.tab();
  expect(screen.getByRole("button", { name: "Turn on desktop notifications" })).toHaveFocus();
  await user.tab();
  expect(screen.getByLabelText("Use quiet hours")).toHaveFocus();
  await user.keyboard(" ");
  expect(screen.getByText("Quiet now, until 07:00.")).toBeVisible();
  expect(stored().quiet).toEqual(night);
  await user.tab();
  expect(screen.getByLabelText("From")).toHaveFocus();
  await user.clear(screen.getByLabelText("Until"));
  expect(stored().quiet.end).toBe("07:00");
  await user.type(screen.getByLabelText("Until"), "23:00");
  expect(stored().quiet).toEqual({ enabled: true, start: "22:00", end: "23:00" });
  expect(screen.getByText("Not quiet now. Quiet hours start at 22:00.")).toBeVisible();
  await user.clear(screen.getByLabelText("From"));
  await user.type(screen.getByLabelText("From"), "23:00");
  expect(screen.getByText("Start and end are the same, so quiet hours never apply.")).toBeVisible();
  now = at(12);
});

test("preferences stay in this browser: no request, and a reset or another scenario keeps them", async () => {
  const user = userEvent.setup();
  const network = vi.fn(() => { throw Error("Preferences must not leave the browser"); });
  for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) vi.stubGlobal(name, network);
  const { request } = desktop("default", "granted");
  render(<App source={createPreview("")} />);
  render(<NotificationPreferences />);
  await screen.findByText(/synthetic data/i);
  await user.click(screen.getByLabelText("Use quiet hours"));
  await user.click(screen.getByRole("button", { name: "Turn on desktop notifications" }));
  const saved = localStorage.getItem(storageKey);
  expect(JSON.parse(saved!)).toMatchObject({ desktop: true, quiet: { enabled: true } });

  await user.click(screen.getByRole("button", { name: "Reset" }));
  await user.selectOptions(screen.getByLabelText("Scenario"), "Completed" satisfies Scenario);
  expect(bell()).toHaveAccessibleName(/nothing needs attention/);
  expect(localStorage.getItem(storageKey)).toBe(saved);
  expect(screen.getByLabelText("Use quiet hours")).toBeChecked();
  expect(screen.getByRole("button", { name: "Turn off desktop notifications" })).toBeVisible();
  expect(Object.keys(localStorage)).toEqual([storageKey]);
  expect(request).toHaveBeenCalledOnce();
  expect(network).not.toHaveBeenCalled();
});

test("a change in another tab of this browser arrives without a reload", () => {
  render(<NotificationPreferences clock={() => at(23)} />);
  expect(screen.getByLabelText("Use quiet hours")).not.toBeChecked();
  act(() => {
    localStorage.setItem(storageKey, JSON.stringify({ desktop: false, quiet: night }));
    dispatchEvent(new StorageEvent("storage", { key: storageKey }));
  });
  expect(screen.getByLabelText("Use quiet hours")).toBeChecked();
  expect(screen.getByText("Quiet now, until 07:00.")).toBeVisible();
});
