import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test } from "vitest";
import { scenarios, sections, type Scenario, type WorkspaceView } from "../../contracts";
import { alertKinds, deriveAlerts } from "../../features/notifications";
import { previewSource } from "../../preview/source";
import type { PreviewSource } from "../../shared/preview";
import { findDesign } from "../../shared/registry";
import { App } from "../../shell/app";
import { describeNeed, groupWork, headline, machinesText, restText, summary, team, waitingText } from "./model";
import { design } from "./index";

const sources: PreviewSource[] = [];
beforeEach(() => { location.hash = "#/B/overview"; });
afterEach(() => {
  cleanup();
  for (const source of sources.splice(0)) source.close();
});
function preview(scenario: Scenario) {
  const source = previewSource(scenario);
  sources.push(source);
  return source;
}
const viewOf = (scenario: Scenario) => preview(scenario).snapshot();

// Only what reaches the page is changed. The synthetic service stays as it is.
async function open(scenario: Scenario, change?: (view: WorkspaceView) => WorkspaceView) {
  const source = preview(scenario);
  const shown: PreviewSource = change ? Object.assign(Object.create(source), {
    snapshot: async () => change(await source.snapshot()),
    subscribe: (call: (view: WorkspaceView) => void) => source.subscribe(view => call(change(view)))
  }) : source;
  render(<App source={shown} />);
  // The page that waits for the view has a heading too, so wait for the section.
  await screen.findByRole("main", { name: "Overview" });
  return { source, user: userEvent.setup() };
}
const region = (name: string) => screen.getByRole("region", { name });
const needs = () => within(within(region("Needs you")).getByRole("list")).getAllByRole("listitem");
const main = (name: string) => screen.getByRole("main", { name });
const nav = () => within(screen.getByRole("navigation", { name: "Sections" }));
const radio = (letter: string) => within(screen.getByRole("group", { name: "Design" }))
  .getByRole("radio", { name: new RegExp(`^${letter}`) });

test("the shell finds the design by its letter", () => {
  expect(findDesign("B")).toBe(design);
  expect(design.theme).toBe("theme-b");
});

test.each(scenarios)("%s: every alert is on the page in the shared order and no task is told twice", async scenario => {
  await open(scenario);
  const view = await sources[0]!.snapshot();
  const alerts = deriveAlerts(view);
  const work = groupWork(view, alerts);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(headline(view, alerts, true));
  if (alerts.length) {
    const items = needs();
    expect(items).toHaveLength(alerts.length);
    alerts.forEach((alert, index) => {
      expect(items[index]).toHaveTextContent(describeNeed(view, alert).title);
      expect(items[index]).toHaveTextContent(alert.label);
    });
  } else expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  const listed = [...work.active, ...work.waiting].map(task => task.id);
  const asked = alerts.flatMap(alert => alert.target.selection.task ?? []);
  expect(listed.filter(id => asked.includes(id))).toEqual([]);
  // Nothing open is left out of both.
  const unclosed = view.tasks.filter(task => !["completed", "cancelled", "failed", "superseded"].includes(task.phase));
  expect(unclosed.filter(task => !listed.includes(task.id) && !asked.includes(task.id))).toEqual([]);
});

test("the navigation has one control per section and opens each by keyboard", async () => {
  const { user } = await open("Approvals pending");
  expect(nav().getAllByRole("button")).toHaveLength(sections.length);
  for (const section of sections) {
    nav().getByRole("button", { name: new RegExp(`^${section}`) }).focus();
    await user.keyboard("{Enter}");
    expect(main(section)).toBeInTheDocument();
    expect(nav().getByRole("button", { name: new RegExp(`^${section}`) })).toHaveAttribute("aria-current", "page");
  }
});

test("an unknown outcome leads the page and never counts as active work", async () => {
  await open("Laptop offline");
  const [first] = needs();
  expect(first).toHaveTextContent("Outcome unknown");
  expect(first).toHaveTextContent("Package the canyon map");
  const active = region("In progress");
  expect(within(active).getAllByRole("listitem")).toHaveLength(1);
  expect(active).not.toHaveTextContent("Package the canyon map");
  expect(active).toHaveTextContent("The outcome of one task is not confirmed, so it is not counted here.");
});

test("each item opens its own section with that item selected, and focus follows", async () => {
  const { user } = await open("Approvals pending");
  await user.click(screen.getByRole("button", { name: /Merge the seam fix.*asks to start this merge work/ }));
  expect(main("Approvals")).toHaveFocus();
  expect(screen.getByRole("article", { name: "Start merge work for “Merge the seam fix”" })).toBeVisible();

  await user.click(nav().getByRole("button", { name: "Overview" }));
  within(region("Waiting")).getByRole("button", { name: /Bake the canyon lighting/ }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("region", { name: "Task: Bake the canyon lighting" })).toBeVisible();

  await user.click(nav().getByRole("button", { name: "Overview" }));
  await user.click(screen.getByRole("button", { name: "Moss, builder" }));
  expect(main("Agents")).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Moss" })).toBeVisible();
});

test("a message of the operator that failed opens in Messages", async () => {
  const { user } = await open("Normal day", view => ({ ...view, messages: view.messages.map(message =>
    message.sender === "operator" ? { ...message, deliveries: message.deliveries.map(item =>
      ({ ...item, state: "failed" as const, reason: "The machine refused it." })) } : message) }));
  const [first] = needs();
  expect(first).toHaveTextContent("Delivery failed");
  await user.click(within(first!).getByRole("button", { name: /^Open message/ }));
  expect(main("Messages")).toHaveTextContent("The machine refused it.");
});

test("needs beyond the rows are counted, one step away and open in full together", async () => {
  const { user } = await open("Approvals pending", view => ({ ...view, approvals: [...view.approvals,
    ...["x", "y"].map(id => ({ ...view.approvals[0]!, id, taskId: id, action: `Extra ${id}`, requestedAt: 0 }))] }));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Seven decisions wait for you");
  const inFull = () => within(screen.getByRole("list", { name: "Needs you, most urgent first" })).getAllByRole("listitem");
  expect(inFull()).toHaveLength(5);
  expect(within(region("Needs you")).getByRole("heading", { name: "Two more need you" })).toBeVisible();
  screen.getByRole("button", { name: "Show all 7 in full" }).focus();
  await user.keyboard("{Enter}");
  expect(inFull()).toHaveLength(7);
  expect(screen.queryByRole("heading", { name: "Two more need you" })).toBeNull();
  expect(screen.getByRole("button", { name: "Show fewer in full" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: /^Extra y ?, / }));
  expect(screen.getByRole("article", { name: "Extra y" })).toBeVisible();
});

test("every outcome that is not confirmed is counted, also a stop", async () => {
  await open("Conflicting instructions");
  const view = await sources[0]!.snapshot();
  const { unsettled } = groupWork(view, deriveAlerts(view));
  expect(unsettled.map(task => task.phase).sort()).toEqual(["cancelling", "uncertain"]);
  for (const task of unsettled) expect(region("Needs you")).toHaveTextContent(task.title);
  expect(region("In progress")).toHaveTextContent("The outcome of two tasks is not confirmed, so they are not counted here.");
  expect(main("Overview")).toHaveTextContent("No agent reports work in progress. The outcome of two tasks is not confirmed, six");
});

test("a held task whose attempt may still have effects says so while it waits", async () => {
  const view = await viewOf("Quota exhausted");
  const task = view.tasks.find(item => item.id === "demo-1")!;
  expect(waitingText(view, { ...task, activeRevision: 1 })).toMatch(/^On hold\. An earlier attempt may still have effects\. The weekly/);
});

test("the tasks that are not listed are counted by what they wait for", async () => {
  const view = await viewOf("Quota exhausted");
  const { waiting } = groupWork(view, deriveAlerts(view));
  expect(restText(view, waiting.slice(3))).toBe("one on hold, one waiting for another task, two not sent yet and one with a builder");
  await open("Quota exhausted");
  expect(region("Waiting")).toHaveTextContent("Five more: one on hold, one waiting for another task");
});

test("selection, filters and drafts survive another design and back", async () => {
  const { user } = await open("Normal day");
  await user.click(within(region("In progress")).getByRole("button", { name: /Package the canyon map/ }));
  await user.type(screen.getByLabelText("Search"), "canyon");
  await user.click(nav().getByRole("button", { name: /^Messages/ }));
  await user.type(screen.getByLabelText("Message"), "Hold on");
  await user.click(radio("C"));
  await user.click(radio("B"));
  expect(screen.getByLabelText("Message")).toHaveValue("Hold on");
  await user.click(nav().getByRole("button", { name: "Tasks" }));
  expect(screen.getByLabelText("Search")).toHaveValue("canyon");
  expect(screen.getByRole("region", { name: "Task: Package the canyon map" })).toBeVisible();
});

async function decide(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Review request: Merge the seam fix" }));
  await user.click(within(main("Approvals")).getByRole("button", { name: "Approve" }));
  await user.type(screen.getByLabelText(/^What you checked/), "Read the change.");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Approve" }));
}

test("a refused decision is visible and the request still waits on the page", async () => {
  const { source, user } = await open("Normal day");
  source.failNext("version_conflict");
  await decide(user);
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Not done.");
  await user.click(screen.getByRole("button", { name: "Keep as is" }));
  await user.click(nav().getByRole("button", { name: "Overview" }));
  expect(needs()[0]).toHaveTextContent("Merge the seam fix");
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent("Not done");
});

test("a lost answer is never shown as success", async () => {
  const { source, user } = await open("Normal day");
  source.failNext("lost_reply");
  await decide(user);
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("It may have happened");
  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(nav().getByRole("button", { name: "Overview" }));
  const results = within(screen.getByRole("region", { name: "Results of your actions" }));
  expect(results.getByRole("button", { name: "Retry same request" })).toBeVisible();
  expect(results.queryByText("Confirmed")).toBeNull();
});

test("a frozen or stopped workspace says so above everything else", async () => {
  const { source } = await open("Completed", view => ({ ...view, frozen: true }));
  expect(main("Overview")).toHaveTextContent("Work is frozen.");
  act(() => source.setService(false));
  expect(main("Overview")).toHaveTextContent("This page may be out of date.");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Nothing needed you when this page last heard");
});

test("an empty workspace claims nothing", async () => {
  await open("Normal day", view => ({ ...view, tasks: [], agents: [], machines: [], approvals: [], messages: [] }));
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("No tasks yet");
  expect(region("People")).toHaveTextContent("No agent has a working session yet.");
  expect(region("People")).toHaveTextContent("No machine is paired.");
});

test("what is not reported is said to be unknown", async () => {
  const view = await viewOf("Overnight");
  expect(machinesText(view)).toBe("The connection of Design PC is not known. Render box needs your decision.");
  expect(team(view).shown.find(item => item.agent.name === "Rowan")).toMatchObject({ text: "Status unknown", tone: "unknown" });
  expect(summary(view, groupWork(view, deriveAlerts(view)))).toMatch(/^No agent reports work in progress\./);

  await open("Normal day", old => ({ ...old,
    tasks: old.tasks.map(task => task.id === "demo-1" ? { ...task, progress: null } : task),
    machines: old.machines.map(machine => machine.id === "mobile" ? { ...machine, connected: null } : machine) }));
  const row = within(region("In progress")).getByRole("button", { name: /Package the canyon map/ });
  expect(row).toHaveTextContent("Progress not reported");
  expect(row).toHaveTextContent("Connection not confirmed");
});

test("waiting work says what it waits for", async () => {
  const view = await viewOf("Quota exhausted");
  const text = (id: string) => waitingText(view, view.tasks.find(task => task.id === id)!);
  expect(text("demo-1")).toMatch(/^On hold\. The weekly quota of Flint/);
  expect(text("site-publish")).toBe("Waits for “Write the canyon launch page”.");
  expect(text("compass-icons")).toBe("Offered. No builder has accepted it yet.");
  expect(text("launch-page")).toBe("Sable accepted it and has not started.");
  expect(text("save-review")).toBe("Ready to send to a builder.");
});

test("every kind of alert names an action", async () => {
  for (const scenario of scenarios) {
    const view = await viewOf(scenario);
    for (const alert of deriveAlerts(view)) {
      expect(alertKinds).toContain(alert.kind);
      expect(describeNeed(view, alert).open).toMatch(/^[A-Z][a-z]+ /);
    }
  }
});

test("the theme keeps text at 4.5 to 1 on its page, surface and tint", () => {
  const css = readFileSync("src/variants/b/b.css", "utf8");
  const token = (name: string) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
  const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
    .reduce((sum, part, at) => sum + part * [.2126, .7152, .0722][at]!, 0);
  const ratio = (a: string, b: string) => {
    const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y);
    return (bright! + .05) / (dark! + .05);
  };
  for (const text of ["text", "muted", "accent", "active", "ok", "warn", "danger", "unknown"]) {
    for (const ground of ["bg", "surface", "b-tint"]) {
      expect(ratio(token(text), token(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(ratio(token("on-accent"), token("accent"))).toBeGreaterThanOrEqual(4.5);
});

test("a refused key, a changed identity and an approval to repeat are told apart", async () => {
  const view = await viewOf("Normal day");
  const machine = view.machines.find(item => item.id === "mobile")!;
  const told = () => describeNeed(view, deriveAlerts(view).find(item => item.kind === "identity")!).title;
  machine.identityWarning = { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: view.now, lastAt: view.now };
  machine.presentedFingerprint = "aaaa-bbbb-cccc";
  expect(told()).toBe("Another key was shown for Build laptop");
  expect(machinesText(view)).toBe("All three paired machines are connected. Build laptop needs your decision.");
  Object.assign(machine, { trust: "changed", connected: false });
  expect(told()).toBe("The identity of Build laptop changed");
  expect(machinesText(view)).toBe("All two paired machines are connected. Build laptop needs your decision.");
  machine.presentedFingerprint = machine.fingerprint;
  expect(told()).toBe("Another key was shown for Build laptop");
  machine.identityWarning = null;
  expect(told()).toBe("Build laptop needs approval again");
});

test("a failed transfer leads to its line with words of its own", async () => {
  const { user } = await open("Files on the way");
  const item = needs().find(found => found.textContent!.includes("Arrived. Nothing to do here.zip"))!;
  await user.click(within(item).getByRole("button", { name: /^See the transfer/ }));
  expect(await screen.findByRole("main", { name: "Files" })).toBeVisible();
});

test("an alert about the received folder names no transfer, so its button opens Files", async () => {
  const view = structuredClone(await viewOf("Your own computers"));
  view.received!.state = "blocked";
  const found = deriveAlerts(view).filter(alert => alert.target.section === "Files");
  expect(found.map(alert => alert.key).sort()).toEqual(["received:blocked", "unnamed:part-tools"]);
  for (const alert of found) expect(describeNeed(view, alert).open, alert.key).toBe("Open Files");
  const failed = await viewOf("Files on the way"), one = deriveAlerts(failed).find(alert => alert.target.section === "Files")!;
  expect(describeNeed(failed, one).open).toBe("See the transfer");
});
