import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { scenarios, sections, type Scenario, type WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { deriveAlerts, type Alert } from "../../features/notifications/alerts";
import { isOpen } from "../../shared/format";
import { previewSource } from "../../preview/source";
import { App } from "../../shell/app";
import { chain, currentWork, isUnsettled, live, needs } from "./model";

beforeEach(() => { location.hash = "#/A/overview"; });
afterEach(cleanup);

async function open(scenario: Scenario = "Normal day") {
  const user = userEvent.setup();
  const source = previewSource(scenario);
  render(<App source={source} />);
  await screen.findByRole("tree");
  return { user, source };
}
const panel = (name: string) => screen.getByRole("region", { name });
const agent = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name},`) });
const task = (title: string) => screen.getByRole("option", { name: new RegExp(`^${title},`) });
const nav = () => screen.getByRole("navigation", { name: "Sections" });
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

test.each(scenarios)("%s shows every agent, every open task once and every alert", async scenario => {
  await open(scenario);
  const view = fixture(scenario);
  expect(screen.queryByText(/failed to draw/)).toBeNull();
  expect(screen.getAllByRole("treeitem")).toHaveLength(view.agents.length);
  const found = needs(view);
  const alerts = Object.values(found).flat();
  expect(within(panel("Needs you")).getByRole("heading", { name: "Needs you" }).parentElement)
    .toHaveTextContent(`${alerts.length} items`);
  for (const alert of alerts) expect(within(panel("Needs you")).getAllByText(alert.title).length).toBeGreaterThan(0);
  const listed = within(panel("Live operations")).queryAllByRole("option").map(row => row.dataset.task);
  const wanted = view.tasks.filter(item => isOpen(item) && !isUnsettled(item)).map(item => item.id);
  expect([...listed].sort()).toEqual([...wanted].sort());
});

test("sections open from the rail and keep the workspace status in sight", async () => {
  const { user } = await open();
  for (const section of sections) {
    within(nav()).getByRole("button", { name: new RegExp(`^${section}`) }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("main", { name: section })).toBeInTheDocument();
    expect(panel("Workspace status")).toHaveTextContent("Running2");
  }
});

test("urgent decisions come first and one step opens where each is decided", async () => {
  const { user } = await open("Conflicting instructions");
  const headings = within(panel("Needs you")).getAllByRole("heading", { level: 3 }).map(item => item.textContent);
  expect(headings).toEqual(["Decide first", "Outcome unknown", "Held until you act", "Last closed"]);
  expect(before(panel("Needs you"), panel("Chain of command"))).toBe(true);
  await user.click(within(panel("Needs you")).getByRole("button", { name: /Conflicting instructions.*Package the canyon map/ }));
  expect(screen.getByRole("main", { name: "Tasks" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Task: Package the canyon map" })).toBeInTheDocument();
});

test("an unknown outcome stands apart from active work, also when it arises now", async () => {
  const { source } = await open();
  expect(task("Package the canyon map")).toHaveAccessibleName(/Working, 62%/);
  expect(panel("Workspace status")).toHaveTextContent("Unknown0");
  act(() => source.setMachineConnected("mobile", false));
  expect(screen.queryByRole("option", { name: /^Package the canyon map,/ })).toBeNull();
  expect(screen.getByRole("list", { name: "Outcome unknown" })).toHaveTextContent("Package the canyon map");
  expect(panel("Live operations")).toHaveTextContent("1 task has an unknown outcome and is not listed here");
  expect(panel("Workspace status")).toHaveTextContent("Unknown1");
  expect(agent("Flint")).toHaveAccessibleName(/Offline.*Outcome unknown/);
});

test("a stop that is not confirmed and an unsettled earlier attempt are not active work", () => {
  for (const [scenario, id] of [["Conflicting instructions", "load-stall"], ["Build failure", "seam-fix"]] as const) {
    const view = fixture(scenario);
    expect(Object.values(live(view)).flat().map(item => item.id)).not.toContain(id);
    expect(needs(view).unknown.map(item => item.target.selection.task)).toContain(id);
  }
});

test.each(scenarios)("%s keeps the shared alert order, except for a stop that is not confirmed", scenario => {
  const settled = (alert: Alert) => !alert.key.startsWith("stopping:");
  const view = fixture(scenario);
  expect(Object.values(needs(view)).flat().filter(settled)).toEqual(deriveAlerts(view).filter(settled));
});

test("the group of unknown outcomes never claims that the work has ended", async () => {
  const { source } = await open("Conflicting instructions");
  const group = screen.getByRole("list", { name: "Outcome unknown" }).parentElement!;
  expect(group).toHaveTextContent("Stop not confirmed");
  expect(group).toHaveTextContent("It may still run or have effects. Settle before any retry.");
  expect(panel("Live operations")).toHaveTextContent("No task is reported as running.");
  act(() => source.load("Laptop offline"));
  for (const part of ["Needs you", "Live operations"]) {
    expect(panel(part)).not.toHaveTextContent(/not running|nothing is running/i);
  }
});

test("a failed task asks for a decision and is not listed as closed quietly", async () => {
  await open("Build failure");
  expect(screen.getByRole("list", { name: "Failed or interrupted" })).toHaveTextContent("Package the canyon map");
  expect(screen.getByRole("list", { name: "Last closed" })).not.toHaveTextContent("Package the canyon map");
});

test("arrow keys walk the chain of command and the inspector follows", async () => {
  const { user } = await open();
  expect(screen.getAllByRole("treeitem").filter(row => row.tabIndex === 0)).toEqual([agent("Iris")]);
  agent("Iris").focus();
  await user.keyboard("{ArrowRight}");
  expect(agent("Rowan")).toHaveFocus();
  expect(agent("Rowan")).toHaveAttribute("aria-selected", "true");
  expect(within(panel("Inspector")).getByRole("heading", { name: "Rowan" })).toBeInTheDocument();
  await user.keyboard("{ArrowRight}{ArrowDown}");
  expect(agent("Moss")).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(agent("Moss")).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(agent("Rowan")).toHaveFocus();
  await user.keyboard("{End}");
  expect(screen.getAllByRole("treeitem").at(-1)).toHaveFocus();
  await user.keyboard("{Home}{ArrowUp}");
  expect(agent("Iris")).toHaveFocus();
});

test("arrow keys walk live work across its groups and the inspector follows", async () => {
  const { user } = await open();
  const rows = within(panel("Live operations")).getAllByRole("option");
  expect(rows.filter(row => row.tabIndex === 0)).toEqual([rows[0]]);
  rows[0]!.focus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(rows[2]).toHaveFocus();
  expect(rows[2]).toBe(task("Merge the seam fix"));
  expect(rows[2]).toHaveAttribute("aria-selected", "true");
  expect(within(panel("Inspector")).getByRole("heading", { name: "Merge the seam fix" })).toBeInTheDocument();
  await user.keyboard("{End}");
  expect(rows.at(-1)).toHaveFocus();
  await user.keyboard("{Home}");
  expect(rows[0]).toHaveFocus();
});

test("arrow keys walk Needs you across its groups without opening anything", async () => {
  const { user } = await open("Conflicting instructions");
  const items = within(panel("Needs you")).getAllByRole("button");
  items[0]!.focus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(items[2]).toHaveFocus();
  expect(items[2]).toHaveTextContent("Bake the canyon lighting");
  await user.keyboard("{End}{ArrowUp}");
  expect(items.at(-2)).toHaveFocus();
  expect(screen.getByRole("main", { name: "Overview" })).toBeInTheDocument();
});

test("an agent chosen after a task takes over the inspector", async () => {
  const { user } = await open();
  await user.click(task("Package the canyon map"));
  await user.click(agent("Flint"));
  expect(within(panel("Inspector")).getByRole("heading", { name: "Flint" })).toBeInTheDocument();
  expect(agent("Flint")).toHaveAttribute("aria-selected", "true");
  expect(task("Package the canyon map")).toHaveAttribute("aria-selected", "false");
});

test("a task chosen elsewhere after an agent was inspected is shown on return", async () => {
  const { user } = await open();
  await user.click(agent("Flint"));
  await user.click(within(nav()).getByRole("button", { name: /^Tasks/ }));
  await user.click(within(screen.getByRole("main")).getByRole("button", { name: "Package the canyon map" }));
  await user.click(within(nav()).getByRole("button", { name: "Overview" }));
  expect(within(panel("Inspector")).getByRole("heading", { name: "Package the canyon map" })).toBeInTheDocument();
});

test("a machine alert opens that machine, whatever was looked at before", async () => {
  const { user } = await open("Conflicting instructions");
  await user.click(within(panel("Needs you")).getByRole("button", { name: /Render box/ }));
  await user.click(within(nav()).getByRole("button", { name: "Overview" }));
  await user.click(agent("Flint"));
  await user.click(within(panel("Needs you")).getByRole("button", { name: /Render box/ }));
  expect(screen.getByRole("heading", { name: "Render box", level: 2 })).toBeInTheDocument();
});

test("Enter goes to the actions of the row and Escape returns to it", async () => {
  const { user } = await open();
  agent("Iris").focus();
  await user.keyboard("{ArrowDown}{Enter}");
  await waitFor(() => expect(panel("Inspector")).toHaveFocus());
  await user.tab();
  expect(screen.getByRole("button", { name: "Open in Agents" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(agent("Rowan")).toHaveFocus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(panel("Inspector")).toHaveFocus());
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("main", { name: "Agents" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Details of Rowan" })).toBeInTheDocument();
});

test("a live row offers its actions, and closing a dialog stays in the inspector", async () => {
  const { user } = await open();
  task("Package the canyon map").focus();
  await user.keyboard(" ");
  await waitFor(() => expect(panel("Inspector")).toHaveFocus());
  const interrupt = within(panel("Inspector")).getByRole("button", { name: "Interrupt" });
  interrupt.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: /Interrupt/ })).toBeVisible();
  // Its Escape closes the dialog only. The page behind it is inert, so a wrong
  // attempt to leave the inspector shows in the call and not in the focus.
  const left = vi.spyOn(screen.getByRole("option", { name: /^Package the canyon map,/, hidden: true }), "focus");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(interrupt).toHaveFocus());
  expect(left).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(task("Package the canyon map")).toHaveFocus();
});

test("an interrupted task leaves live work only after the service confirms", async () => {
  const { user } = await open();
  await user.click(task("Package the canyon map"));
  await user.click(within(panel("Inspector")).getByRole("button", { name: "Interrupt" }));
  // The open dialog hides the page behind it from assistive technology.
  expect(screen.getByRole("option", { name: /^Package the canyon map,/, hidden: true })).toBeInTheDocument();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Interrupt" }));
  await waitFor(() => expect(screen.queryByRole("option", { name: /^Package the canyon map,/ })).toBeNull());
  expect(screen.getByRole("list", { name: "Outcome unknown" })).toHaveTextContent("Package the canyon map");
});

test.each([
  ["version_conflict", "Not done"], ["lost_reply", "No answer. It may have happened."]
] as const)("%s stays visible as “%s”", async (failure, title) => {
  const { user, source } = await open();
  source.failNext(failure);
  await user.click(task("Package the canyon map"));
  await user.click(within(panel("Inspector")).getByRole("button", { name: "Interrupt" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Interrupt" }));
  const results = await screen.findByRole("region", { name: "Results of your actions" });
  await waitFor(() => expect(results).toHaveTextContent(title));
  expect(results).not.toHaveTextContent("Confirmed");
});

test("what is inspected survives another design and another section", async () => {
  const { user } = await open();
  await user.click(task("Find the cause of the loading stall"));
  await user.click(screen.getByRole("radio", { name: /^B/ }));
  expect(screen.queryByRole("region", { name: "Inspector" })).toBeNull();
  await user.click(screen.getByRole("radio", { name: /^A/ }));
  expect(within(panel("Inspector")).getByRole("heading", { name: "Find the cause of the loading stall" })).toBeInTheDocument();
  expect(task("Find the cause of the loading stall")).toHaveAttribute("aria-selected", "true");
  await user.click(within(nav()).getByRole("button", { name: /^Tasks/ }));
  expect(screen.getByRole("region", { name: "Task: Find the cause of the loading stall" })).toBeInTheDocument();
});

test("a freeze and a stopped service are said, and controls explain themselves", async () => {
  const { user, source } = await open();
  await user.click(screen.getByRole("button", { name: "Freeze all" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Freeze all" }));
  await waitFor(() => expect(panel("Workspace status")).toHaveTextContent("DispatchFrozen"));
  expect(panel("Live operations")).toHaveTextContent("Nothing new starts");
  act(() => source.setService(false));
  expect(panel("Workspace status")).toHaveTextContent("This viewMay be old");
  const pause = within(panel("Inspector")).getByRole("button", { name: "Pause Iris" });
  expect(pause).toHaveAttribute("aria-disabled", "true");
  expect(pause).toHaveAccessibleDescription(/not connected/i);
});

test("missing reports read as not reported", async () => {
  await open();
  expect(agent("Heron")).toHaveTextContent("Model not reported");
  expect(agent("Heron")).toHaveAccessibleName(/model not reported.*Usage not reported/);
  const view = fixture("Normal day");
  view.tasks.find(item => item.id === "demo-1")!.progress = null;
  const flint = view.agents.find(item => item.id === "flint")!;
  expect(currentWork(view, flint)?.note).toBe("Working, progress not reported");
});

test("long names stay whole for assistive technology and in the inspector", async () => {
  const source = previewSource("Normal day");
  const machine = "Build laptop in the upstairs workshop by the window";
  const title = "Package canyon_map_compressed_textures_final_v2x";
  const rename = (view: WorkspaceView): WorkspaceView => ({ ...view,
    machines: view.machines.map(item => item.id === "mobile" ? { ...item, name: machine } : item),
    tasks: view.tasks.map(item => item.id === "demo-1" ? { ...item, title } : item) });
  const { snapshot } = source;
  source.snapshot = async () => rename(await snapshot());
  render(<App source={source} />);
  await screen.findByRole("tree");
  expect(within(panel("Workspace status")).getByRole("button", { name: new RegExp(machine) }))
    .toHaveAttribute("title", expect.stringContaining(machine));
  expect(agent("Flint")).toHaveAccessibleName(expect.stringContaining(machine));
  expect(agent("Flint")).toHaveAccessibleName(expect.stringContaining(title));
  await userEvent.click(task(title));
  expect(within(panel("Inspector")).getByRole("heading", { name: title })).toBeInTheDocument();
  expect(within(panel("Inspector")).getByText(machine)).toBeInTheDocument();
});

// The test runner has no layout. This guards the rules that were measured in a browser.
test("long names are shortened or wrapped by every part that shows them", () => {
  const css = readFileSync("src/variants/a/command.css", "utf8");
  const rule = (selector: string) => css.split("\n").filter(line => line.includes(selector)).join("\n");
  for (const part of [".cc-machines b {", ".cc-machines .text-muted {", ".cc-clip {", ".cc-cell > * {"]) {
    expect(rule(part), part).toMatch(/overflow: hidden.*text-overflow: ellipsis/);
  }
  for (const part of [".cc-need strong {", ".cc-need-detail {", ".cc-inspector :is(.agent-panel, .task-detail) {"]) {
    expect(rule(part), part).toContain("overflow-wrap: anywhere");
  }
});

test("the lines of the hierarchy follow its branches", () => {
  const links = chain(fixture("Normal day"));
  const shape = (id: string) => links.find(link => link.agent.id === id)!;
  expect(shape("iris")).toMatchObject({ level: 1, rails: [], boss: null });
  expect(shape("rowan")).toMatchObject({ level: 2, rails: [true] });
  expect(shape("moss").rails).toEqual([true, false]);
  expect(shape("wren").rails).toEqual([false]);
  expect(shape("heron").rails).toEqual([false, false]);
});

test("theme colours keep AA contrast on every ground", () => {
  const css = readFileSync("src/variants/a/command.css", "utf8");
  const token = (name: string) => css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
  const light = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0);
  const contrast = (a: string, b: string) => {
    const [high, low] = [light(token(a)), light(token(b))].sort((x, y) => y - x);
    return (high! + .05) / (low! + .05);
  };
  for (const ground of ["bg", "surface", "raised"]) {
    for (const text of ["text", "muted", "accent", "active", "ok", "warn", "danger", "unknown"]) {
      expect(contrast(text, ground), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(contrast("on-accent", "accent")).toBeGreaterThanOrEqual(4.5);
});

test("the strip says that another key was shown, also while the machine is connected", async () => {
  const { user, source } = await open();
  const strip = () => within(panel("Workspace status"));
  const laptop = () => strip().getByRole("button", { name: /Build laptop/ });
  expect(laptop()).toHaveTextContent("Connected, 2 agents");
  act(() => source.presentOtherKey!("mobile"));
  expect(laptop()).toHaveTextContent("Another key was shown, 2 agents");
  expect(within(laptop()).getByText(/Another key was shown/)).toHaveAttribute("data-tone", "warn");
  expect(laptop()).toHaveAttribute("title", expect.stringMatching(/approved connection goes on\. Connected\.$/));
  await user.click(laptop());
  expect(screen.getByRole("main", { name: "Machines" })).toBeInTheDocument();
});
