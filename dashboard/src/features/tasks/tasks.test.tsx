import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { OverlayRoot } from "../../components/overlay";
import type { Connection, Intent, Scenario, WorkspaceView } from "../../contracts";
import { previewSource } from "../../preview/source";
import { notKnown } from "../../shared/elsewhere";
import type { PreviewSource } from "../../shared/preview";
import { sectionComponent } from "../../shared/registry";
import { useWorkspace, WorkspaceProvider } from "../../shared/workspace";
import { App } from "../../shell/app";
import { Notices } from "../../shell/notices";
import { NewTaskForm, TaskBoard, TaskDetail, TaskFilterBar, TaskTable, Tasks, sections } from "./index";

const sources: PreviewSource[] = [];
beforeEach(() => { location.hash = "#/A/tasks"; });
afterEach(() => {
  cleanup();
  for (const source of sources.splice(0)) source.close();
});
// Focus moves a tick or two after a change. On a busy machine 20 ms can be over before
// those ticks ran, so some follow.
const settle = () => act(async () => {
  for (const ms of [20, 0, 0, 0, 0]) await new Promise(done => setTimeout(done, ms));
});

// The whole preview: shell, registry and the synthetic service.
async function openPreview(scenario: Scenario) {
  const source = previewSource(scenario);
  sources.push(source);
  render(<App source={source} />);
  await screen.findByRole("heading", { name: "Tasks", level: 1 });
  return { source, user: userEvent.setup() };
}

// Only this feature, on a view that the test controls.
async function openSection(scenario: Scenario, change: (view: WorkspaceView) => WorkspaceView = view => view) {
  const source = previewSource(scenario);
  sources.push(source);
  const first = change(await source.snapshot());
  let api!: ReturnType<typeof useWorkspace>;
  function Grab() { api = useWorkspace(); return null; }
  function Live() {
    const [view, setView] = useState(first);
    const [connection, setConnection] = useState<Connection>({ state: "online" });
    useEffect(() => {
      const stops = [source.subscribe(next => setView(change(next))), source.watchConnection(setConnection)];
      return () => stops.forEach(stop => stop());
    }, []);
    return <WorkspaceProvider source={source} view={view} connection={connection}>
      <OverlayRoot><Grab /><main id="content" tabIndex={-1}><Tasks /></main><Notices /></OverlayRoot>
    </WorkspaceProvider>;
  }
  render(<Live />);
  return { source, user: userEvent.setup(), api: () => api };
}

const card = (title: string) => screen.getByRole("button", { name: title });
const detail = (title: string) => screen.getByRole("region", { name: `Task: ${title}` });
const actionsOf = (title: string) => within(within(detail(title)).getByRole("group", { name: `Actions for ${title}` }))
  .getAllByRole("button").map(button => button.textContent);
const dialog = () => screen.getByRole("dialog");
const results = () => screen.getByRole("region", { name: "Results of your actions" });
const section = (name: string) => within(screen.getByRole("navigation", { name: "Sections" }))
  .getByRole("button", { name: new RegExp(`^${name}`) });
const design = (letter: string) => within(screen.getByRole("group", { name: "Design" }))
  .getByRole("radio", { name: new RegExp(`^${letter}`) });

test("the feature fills the Tasks slot and exports the parts that the designs place", () => {
  expect(sectionComponent("Tasks")).toBe(Tasks);
  expect(sections).toEqual({ Tasks });
  for (const part of [TaskBoard, TaskTable, TaskDetail, TaskFilterBar, NewTaskForm]) expect(part).toBeTypeOf("function");
});

test("board and table share one set of filters, kept with the selection across layout, design and section", async () => {
  const { user } = await openPreview("Normal day");
  const filters = within(screen.getByRole("search", { name: "Filter tasks" }));
  expect(filters.getByRole("status")).toHaveTextContent("14 tasks");
  expect(screen.getByRole("list", { name: /^In progress/ })).toHaveTextContent("Package the canyon map");

  await user.selectOptions(filters.getByLabelText("Repository"), "website");
  await user.type(filters.getByLabelText("Search"), "launch");
  expect(filters.getByRole("status")).toHaveTextContent("2 of 14 tasks match");
  expect(screen.queryByRole("button", { name: "Package the canyon map" })).toBeNull();
  await user.click(card("Publish the launch page"));
  expect(detail("Publish the launch page")).toBeVisible();

  await user.click(screen.getByRole("radio", { name: "Table" }));
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows).toHaveLength(3);
  expect(within(rows[1]!).getByRole("button", { name: "Publish the launch page" })).toHaveAttribute("aria-current", "true");
  expect(within(rows[1]!).getByRole("button", { name: "Actions for Publish the launch page" })).toBeVisible();

  await user.click(design("B"));
  await user.click(section("Messages"));
  expect(screen.queryByRole("table")).toBeNull();
  await user.click(section("Tasks"));
  const back = within(screen.getByRole("search", { name: "Filter tasks" }));
  expect(back.getByLabelText("Repository")).toHaveValue("website");
  expect(back.getByLabelText("Search")).toHaveValue("launch");
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(3);
  expect(detail("Publish the launch page")).toBeVisible();

  await user.click(back.getByRole("button", { name: "Clear filters" }));
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(15);
  expect(back.getByRole("button", { name: "Clear filters" })).toHaveAccessibleDescription("No filter is set.");
  await user.type(back.getByLabelText("Search"), "no such task");
  expect(screen.getByText("No task matches these filters.")).toBeVisible();
});

test("cards and rows work by keyboard alone, and focus follows the task", async () => {
  const { user } = await openPreview("Normal day");
  card("Package the canyon map").focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(detail("Package the canyon map")).toHaveFocus();
  expect(card("Package the canyon map")).toHaveAttribute("aria-current", "true");

  within(detail("Package the canyon map")).getByRole("button", { name: "Close task detail" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(screen.queryByRole("region", { name: /^Task:/ })).toBeNull();
  expect(card("Package the canyon map")).toHaveFocus();

  // The menu of a card offers what the detail offers.
  await user.keyboard("{Enter}");
  await settle();
  const offeredInDetail = actionsOf("Package the canyon map");
  expect(offeredInDetail).toEqual(["Interrupt", "Change instruction", "Ask to stop"]);
  const more = screen.getByRole("button", { name: "Actions for Package the canyon map" });
  more.focus();
  await user.keyboard("{Enter}");
  expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map(item => item.textContent)).toEqual(offeredInDetail);
  await user.keyboard("{Enter}");
  await settle();
  expect(dialog()).toHaveAccessibleName("Interrupt · Package the canyon map");
  expect(dialog()).toHaveTextContent("Nothing can be retried until you reconcile the outcome with evidence.");
  await user.keyboard("{Escape}");
  await settle();
  expect(more).toHaveFocus();

  // A confirmed action moves the card. Focus goes with it, not to the top of the section.
  await user.keyboard("{Enter}{Enter}");
  await settle();
  await user.click(within(dialog()).getByRole("button", { name: "Interrupt" }));
  await settle();
  expect(screen.getByRole("list", { name: /^Needs attention/ })).toHaveTextContent("Package the canyon map");
  expect(card("Package the canyon map")).toHaveFocus();

  await user.click(screen.getByRole("radio", { name: "Table" }));
  const row = screen.getByRole("row", { name: /Find the cause of the loading stall/ });
  within(row).getByRole("button", { name: "Find the cause of the loading stall" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(detail("Find the cause of the loading stall")).toHaveFocus();
  expect(within(row).getByRole("button", { name: "Actions for Find the cause of the loading stall" })).toBeVisible();
});

test("the detail tells revisions, people, prerequisites, resources, check, result and evidence", async () => {
  const { user, api } = await openSection("Build failure");
  await user.click(card("Fix tile seams in the map exporter"));
  const seam = within(detail("Fix tile seams in the map exporter"));
  expect(seam.getByText("Remove the gap without larger tiles. The package ran out of memory.")).toBeVisible();
  expect(seam.getByText("Revision 2 is current. Revision 1 is still active and may have effects.")).toBeVisible();
  expect(seam.getByText(/Reconcile its outcome first. Then Flint must acknowledge revision 2/)).toBeVisible();
  expect(seam.getByText("No result reported for revision 2")).toBeVisible();
  expect(seam.getByText("Review. The directing agent or you check the result.")).toBeVisible();
  expect(seam.getByText("exporter-code")).toBeVisible();
  // Revision 1 may still be running, so silence is not "Not running".
  expect(seam.getByText("Progress not reported")).toBeVisible();
  expect(seam.queryByText("Not running")).toBeNull();
  expect(actionsOf("Fix tile seams in the map exporter")).toEqual(["Reconcile outcome", "Change instruction", "Ask to stop"]);
  await user.click(seam.getByRole("button", { name: "Flint" }));
  expect(api()).toMatchObject({ section: "Agents", selection: { agent: "flint", task: "seam-fix" } });
  act(() => api().go("Tasks"));

  // A blocked task says why, and a prerequisite shows its own state and opens.
  await user.click(card("Upload the playtest build"));
  const upload = within(detail("Upload the playtest build"));
  expect(upload.getByText(/No work can start until you resolve the hold/)).toBeVisible();
  expect(upload.getByText("Recorded reason: Waits for a canyon package. The last build failed.")).toBeVisible();
  expect(upload.getByText(/Waits for a prerequisite/)).toBeVisible();
  expect(upload.getByText("No owner yet", { selector: ".text-unknown" })).toBeVisible();
  expect(actionsOf("Upload the playtest build")).toEqual(["Resolve hold", "Change instruction", "Cancel task", "Close task"]);
  const required = upload.getByRole("button", { name: "Package the canyon map" }).closest("li")!;
  expect(required).toHaveTextContent("Failed");
  await user.click(within(required).getByRole("button"));

  // Closed states are plain: what happened, why, and nothing left to do.
  const failed = within(detail("Package the canyon map"));
  expect(failed.getByText(/Recorded reason: Packaging ran out of memory twice/)).toBeVisible();
  expect(failed.queryByRole("group")).toBeNull();
  await user.click(card("Try a round minimap"));
  const replaced = within(detail("Try a round minimap"));
  expect(replaced.getByText(/This task is closed. Nothing runs under it/)).toBeVisible();
  expect(replaced.getByText("Recorded reason: The square minimap tested better.")).toBeVisible();
  expect(replaced.queryByRole("group")).toBeNull();
  expect(screen.queryByRole("button", { name: "Actions for Try a round minimap" })).toBeNull();
});

test("an unknown outcome must be reconciled with evidence before anything else, then it can be handed off", async () => {
  const { user } = await openPreview("Laptop offline");
  await user.click(card("Package the canyon map"));
  const task = within(detail("Package the canyon map"));
  expect(task.getByText(/Revision 1 may or may not have taken effect. Reconcile the outcome with evidence before any retry/)).toBeVisible();
  expect(actionsOf("Package the canyon map")).toEqual(["Reconcile outcome", "Ask to stop"]);

  await user.click(task.getByRole("button", { name: "Reconcile outcome" }));
  const confirm = () => within(dialog()).getByRole("button", { name: "Reconcile outcome" });
  expect(within(dialog()).getAllByRole("radio")).toHaveLength(4);
  expect(confirm()).toHaveAccessibleDescription("Complete the required fields first.");
  await user.click(within(dialog()).getByRole("radio", { name: /^Nothing happened/ }));
  expect(confirm()).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm());
  expect(dialog()).toBeVisible();
  await user.type(within(dialog()).getByLabelText(/^Evidence/), "The output folder is empty.");
  await user.click(confirm());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(results()).getByText("Confirmed that “Package the canyon map” had no effect.")).toBeVisible();
  await settle();
  expect(detail("Package the canyon map")).toHaveFocus();
  expect(task.getByText("Revision 1. No attempt is active.")).toBeVisible();
  expect(task.getByText("The output folder is empty.")).toBeVisible();
  expect(actionsOf("Package the canyon map")).toEqual(["Change instruction", "Hand off", "Cancel task", "Close task"]);

  await user.click(task.getByRole("button", { name: "Hand off" }));
  expect(dialog()).toHaveTextContent("Moves “Package the canyon map” from Flint to the builder you choose.");
  const owners = within(dialog()).getByLabelText(/^New owner/);
  expect(within(owners).getAllByRole("option").map(option => option.textContent))
    .toEqual(["Choose a builder", "Sable · Working · Studio Mac", "Moss · Available · Design PC"]);
  await user.selectOptions(owners, "moss");
  expect(dialog()).toHaveTextContent("Moves “Package the canyon map” from Flint to Moss.");
  await user.type(within(dialog()).getByLabelText(/^Why you hand it over/), "The laptop is offline.");
  await user.click(within(dialog()).getByRole("button", { name: "Hand off" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(task.getByText(/Moss has not acknowledged revision 1 yet. No work continues before that/)).toBeVisible();
  expect(task.getByRole("button", { name: "Moss" })).toBeVisible();
});

test("a correction keeps its text, shows the impact and then waits for the owner's acknowledgment", async () => {
  const { user } = await openPreview("Normal day");
  await user.click(card("Merge the seam fix"));
  const task = within(detail("Merge the seam fix"));
  await user.click(task.getByRole("button", { name: "Change instruction" }));
  const text = () => within(dialog()).getByLabelText(/^New instruction, revision 2/);
  const confirm = () => within(dialog()).getByRole("button", { name: "Change instruction" });
  expect(text()).toHaveValue("Merge the checked exporter fix to the main branch.");
  expect(confirm()).toHaveAttribute("aria-disabled", "true");
  expect(dialog()).toHaveTextContent("Flint must acknowledge revision 2 before any work continues.");
  expect(dialog()).toHaveTextContent("Approvals already given for this task are asked again.");
  await user.clear(text());
  await user.type(text(), "Merge the fix after the package is checked.");
  await user.keyboard("{Escape}");
  expect(task.getByText("Merge the checked exporter fix to the main branch.")).toBeVisible();

  await user.click(task.getByRole("button", { name: "Change instruction" }));
  expect(text()).toHaveValue("Merge the fix after the package is checked.");
  await user.click(confirm());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(task.getByText("Instruction · revision 2")).toBeVisible();
  expect(task.getByText("Merge the fix after the package is checked.")).toBeVisible();
  expect(task.getByText(/Flint has not acknowledged revision 2 yet. No work continues before that/)).toBeVisible();
  expect(task.getAllByText("Changed, awaiting owner")[0]).toBeVisible();
});

test("a conflict shows both instructions and resolving says which one stands", async () => {
  const { user } = await openPreview("Conflicting instructions");
  await user.click(card("Package the canyon map"));
  const task = within(detail("Package the canyon map"));
  expect(task.getByText("Package the canyon map from the merged revision with compressed textures.")).toBeVisible();
  expect(task.getByRole("heading", { name: "Competing instruction" })).toBeVisible();
  expect(task.getByText("Package the canyon map with full quality textures for the press.")).toBeVisible();
  expect(task.getByText(/Recorded reason: Iris asks for compressed textures/)).toBeVisible();
  expect(actionsOf("Package the canyon map")).toEqual(["Resolve hold", "Change instruction", "Cancel task", "Close task"]);

  // The competing text can become the instruction before the hold is removed.
  await user.click(task.getByRole("button", { name: "Change instruction" }));
  await user.click(within(dialog()).getByRole("button", { name: "Use the competing text" }));
  expect(within(dialog()).getByLabelText(/^New instruction/)).toHaveValue("Package the canyon map with full quality textures for the press.");
  expect(dialog()).toHaveTextContent("The hold “Conflicting instructions” stays. Resolve it separately.");
  await user.keyboard("{Escape}");

  await user.click(task.getByRole("button", { name: "Resolve hold" }));
  expect(dialog()).toHaveTextContent("The current instruction, revision 1, stands.");
  expect(dialog()).toHaveTextContent("The competing instruction is dropped.");
  await user.type(within(dialog()).getByLabelText(/^What you decided/), "Compressed textures. The press build comes later.");
  await user.click(within(dialog()).getByRole("button", { name: "Resolve hold" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(task.queryByRole("heading", { name: "Competing instruction" })).toBeNull();
  expect(task.getAllByText("Accepted")[0]).toBeVisible();

  // Partly done stays an open outcome. It cannot be reported as partly done again.
  await user.click(card("Bake the canyon lighting"));
  expect(actionsOf("Bake the canyon lighting")).toEqual(["Reconcile outcome", "Ask to stop"]);
  await user.click(within(detail("Bake the canyon lighting")).getByRole("button", { name: "Reconcile outcome" }));
  expect(within(dialog()).getAllByRole("radio").map(radio => (radio as HTMLInputElement).value))
    .toEqual(["no_effect", "effect_observed", "stopped"]);
});

test("the dialog that sends a task says when the kind of the primary builder is not known", async () => {
  const kindOf = (known: boolean) => (view: WorkspaceView) => ({ ...view, agents: view.agents.map(agent => agent.id === "flint"
    ? { ...agent, kind: known ? "guest" as const : undefined, claims: null, state: "offline" as const, messaging: { available: true } as const } : agent) });
  for (const known of [false, true]) {
    const { user } = await openSection("Normal day", kindOf(known));
    await user.click(card("Review who can read save files"));
    await user.click(within(detail("Review who can read save files")).getByRole("button", { name: "Send to builder" }));
    expect(dialog()).toHaveTextContent("Flint is “Offline” now and may not answer soon.");
    if (known) expect(dialog()).not.toHaveTextContent(notKnown);
    else expect(dialog()).toHaveTextContent(notKnown);
    cleanup();
  }
});

test("stale, refused and lost answers stay visible and are never shown as done", async () => {
  const { user, source } = await openPreview("Normal day");
  await user.click(card("Review who can read save files"));
  const task = within(detail("Review who can read save files"));

  source.failNext("version_conflict");
  await user.click(task.getByRole("button", { name: "Send to builder" }));
  expect(dialog()).toHaveTextContent("Offers “Review who can read save files”, revision 1, to Flint, the primary builder.");
  await user.click(within(dialog()).getByRole("button", { name: "Send to builder" }));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent(/Not done.*changed after you opened it/);
  expect(task.getAllByText("Not sent")[0]).toBeVisible();
  expect(within(results()).getByText("Not done")).toBeVisible();
  await user.click(within(dialog()).getByRole("button", { name: "Review the latest state" }));
  expect(within(dialog()).queryByRole("alert")).toBeNull();

  // Somebody freezes the workspace while the dialog is open.
  await act(async () => { await source.submit({ kind: "freeze", enabled: true, policyVersion: 7, operationId: "elsewhere", expectedVersion: 1 }); });
  await user.click(within(dialog()).getByRole("button", { name: "Send to builder" }));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Not done. Everything is frozen.");
  await user.click(within(dialog()).getByRole("button", { name: "Keep as is" }));
  expect(task.getByRole("button", { name: "Send to builder" })).toHaveAccessibleDescription(/Everything is frozen/);
  expect(task.getAllByText("Not sent")[0]).toBeVisible();

  source.failNext("lost_reply");
  await user.click(task.getByRole("button", { name: "Cancel task" }));
  await user.click(within(dialog()).getByRole("button", { name: "Cancel task" }));
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(within(dialog()).queryByRole("button", { name: "Cancel task" })).toBeNull();
  expect(within(results()).queryByText("Confirmed")).toBeNull();
  expect(within(results()).getByRole("button", { name: "Retry same request" })).toBeVisible();
});

test("an action that stopped fitting the task says so instead of sending", async () => {
  const { user, source } = await openPreview("Normal day");
  await user.click(card("Review who can read save files"));
  const task = within(detail("Review who can read save files"));
  source.failNext("version_conflict");
  await user.click(task.getByRole("button", { name: "Send to builder" }));
  await user.click(within(dialog()).getByRole("button", { name: "Send to builder" }));
  const seen = await source.snapshot();
  const current = seen.tasks.find(item => item.id === "save-review")!;
  await act(async () => { await source.submit({ kind: "deliver", taskId: current.id, taskVersion: current.version, operationId: "elsewhere", expectedVersion: seen.version }); });
  await user.click(within(dialog()).getByRole("button", { name: "Review the latest state" }));
  expect(dialog()).toHaveTextContent("This no longer fits the task. It is now “Offered”.");
  expect(within(dialog()).getByRole("button", { name: "Send to builder" })).toHaveAttribute("aria-disabled", "true");
});

test("waiting for approval explains the locked action, links to the approval and takes the human check", async () => {
  const { user, api } = await openSection("Approvals pending");
  await user.click(card("Collect the press kit images"));
  const kit = within(detail("Collect the press kit images"));
  expect(kit.getByText("Assignment needs your approval.")).toBeVisible();
  expect(kit.getByRole("button", { name: "Send to builder" })).toHaveAccessibleDescription("Approve the assignment first. It waits in Approvals.");
  await user.click(kit.getByRole("button", { name: "Send to builder" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(kit.getByRole("button", { name: "Open the approval" }));
  const approval = api().view.approvals.find(item => item.taskId === "press-kit")!;
  expect(api()).toMatchObject({ section: "Approvals", selection: { approval: approval.id, task: "press-kit" } });

  act(() => api().go("Tasks"));
  await user.click(card("Publish the launch page"));
  const publish = within(detail("Publish the launch page"));
  expect(publish.getByText("Result needs your check.")).toBeVisible();
  expect(publish.getByText("The page is live. Please open it and check the images.")).toBeVisible();
  await user.click(publish.getByRole("button", { name: "Confirm result" }));
  expect(dialog()).toHaveTextContent("Your check. Only you can confirm the result.");
  expect(dialog()).toHaveTextContent("The page is live. Please open it and check the images.");
  await user.type(within(dialog()).getByLabelText(/^What you checked/), "Opened the page on a phone.");
  await user.click(within(dialog()).getByRole("button", { name: "Confirm result" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(publish.getByText(/The result was checked. This task is closed/)).toBeVisible();
  expect(publish.queryByRole("group")).toBeNull();
});

test("a disconnected workspace keeps every action focusable and says why it is unavailable", async () => {
  const { user, source } = await openPreview("Normal day");
  await user.click(card("Package the canyon map"));
  act(() => source.setService(false));
  const buttons = within(detail("Package the canyon map")).getAllByRole("button", { name: /Interrupt|Change instruction|Ask to stop/ });
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(/Not connected to the workspace service/);
  }
  await user.click(buttons[0]!);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "New task" })).toHaveAccessibleDescription(/Not connected/);
});

test("a new task keeps its draft across sections, explains what is missing and opens when created", async () => {
  const { user } = await openPreview("Normal day");
  await user.click(card("Merge the seam fix"));
  await user.click(screen.getByRole("button", { name: "New task" }));
  await settle();
  const form = () => within(screen.getByRole("form", { name: "New task" }));
  const review = () => form().getByRole("button", { name: "Review and create" });
  // The form opens beside the selected task and takes the keyboard.
  expect(form().getByLabelText("Title")).toHaveFocus();
  expect(detail("Merge the seam fix")).toBeVisible();
  expect(review()).toHaveAccessibleDescription("Enter a title.");
  await user.type(form().getByLabelText("Title"), "Test the river crossing");
  await user.type(form().getByLabelText(/^Instruction/), "Walk the crossing in the packaged map.");
  await user.selectOptions(form().getByLabelText("Kind of work"), "build");
  expect(review()).toHaveAccessibleDescription("Name at least one resource that the build reserves.");
  await user.click(review());
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.type(form().getByLabelText(/^Reserved resources/), "River Cache");
  expect(review()).toHaveAccessibleDescription(/Resource names use small letters/);

  await user.click(section("History"));
  await user.click(design("C"));
  await user.click(section("Tasks"));
  await settle();
  expect(section("Tasks")).toHaveFocus();
  expect(form().getByLabelText("Title")).toHaveValue("Test the river crossing");
  expect(form().getByLabelText(/^Instruction/)).toHaveValue("Walk the crossing in the packaged map.");

  await user.clear(form().getByLabelText(/^Reserved resources/));
  await user.type(form().getByLabelText(/^Reserved resources/), "river-cache, canyon-map");
  await user.selectOptions(form().getByLabelText("Priority"), "2");
  await user.click(form().getByRole("checkbox", { name: /^Shape the canyon terrain/ }));
  // Tasks of another directing agent cannot be required.
  expect(form().queryByRole("checkbox", { name: /^Publish the launch page/ })).toBeNull();
  await user.click(review());
  expect(dialog()).toHaveTextContent("Creates “Test the river crossing” as revision 1, directed by Iris, the primary orchestrator.");
  expect(dialog()).toHaveTextContent("While it runs it reserves: river-cache, canyon-map.");
  expect(dialog()).toHaveTextContent("Work cannot start before these are done: “Shape the canyon terrain”.");
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(detail("Test the river crossing")).toHaveFocus());

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("form", { name: "New task" })).toBeNull();
  const created = detail("Test the river crossing");
  expect(within(created).getByText("Revision 1. No attempt is active.")).toBeVisible();
  expect(within(created).getByText("Build check. The directing agent checks the build.")).toBeVisible();
  expect(actionsOf("Test the river crossing")).toEqual(["Send to builder", "Change instruction", "Cancel task", "Close task"]);
  expect(screen.getByRole("list", { name: /^Not sent/ })).toHaveTextContent("Test the river crossing");
  await user.click(screen.getByRole("button", { name: "New task" }));
  expect(form().getByLabelText("Title")).toHaveValue("");
});

test("omitted rows are counted, and a selected task outside the view is said to be missing", async () => {
  const { user, api } = await openSection("Normal day", view => ({ ...view, omitted: { tasks: 3, messages: 0 } }));
  const filters = within(screen.getByRole("search", { name: "Filter tasks" }));
  expect(filters.getByRole("status")).toHaveTextContent("14 tasks · 3 older tasks are left out of this view.");
  act(() => api().select({ task: "task-from-last-year" }));
  const missing = screen.getByRole("region", { name: "Selected task" });
  expect(missing).toHaveTextContent("It may be one of 3 older tasks that are left out.");
  await user.click(within(missing).getByRole("button", { name: "Close task detail" }));
  expect(screen.queryByRole("region", { name: "Selected task" })).toBeNull();
  await user.click(card("Merge the seam fix"));
  expect(detail("Merge the seam fix")).toHaveTextContent("3 older tasks are left out of this view, so a prerequisite can be missing here.");
  await user.click(filters.getByRole("button", { name: "Read them in History" }));
  expect(api().section).toBe("History");
});

test("what was not reported is named as such and never shown as zero", async () => {
  const { user } = await openSection("Normal day", view => ({ ...view, tasks: view.tasks.map(task =>
    task.id === "demo-1" ? { ...task, progress: null, origin: null, repository: null } : task) }));
  expect(within(screen.getByRole("list", { name: /^In progress/ })).getAllByText("Progress not reported")).toHaveLength(1);
  await user.click(card("Package the canyon map"));
  const task = within(detail("Package the canyon map"));
  expect(task.getByText("Progress not reported")).toBeVisible();
  expect(task.getByText("Not reported")).toHaveClass("text-unknown");
  expect(task.getByText("Not set")).toHaveClass("text-unknown");
  expect(task.queryByText("0%")).toBeNull();
  await user.click(card("Merge the seam fix"));
  expect(within(detail("Merge the seam fix")).getByText("Not running")).toBeVisible();
});

test("a held task that is cancelled reads as closed and asks for nothing", async () => {
  const { user } = await openPreview("Build failure");
  await user.click(card("Upload the playtest build"));
  const task = within(detail("Upload the playtest build"));
  await user.click(task.getByRole("button", { name: "Cancel task" }));
  await user.click(within(dialog()).getByRole("button", { name: "Cancel task" }));
  await settle();
  expect(task.getByText("Cancelled.", { selector: "strong" })).toBeVisible();
  expect(task.queryByText("Blocked.", { selector: "strong" })).toBeNull();
  expect(task.getByText("Cancelled", { selector: ".chip" })).toBeVisible();
  expect(screen.getByRole("list", { name: /^Closed/ })).not.toHaveTextContent("Blocked");
  expect(task.queryByText(/until you resolve the hold/)).toBeNull();
  expect(task.queryByRole("group")).toBeNull();
  expect(screen.queryByRole("button", { name: "Actions for Upload the playtest build" })).toBeNull();
});

test("an unknown outcome is never shown as not running", async () => {
  const { user } = await openPreview("Laptop offline");
  await user.click(screen.getByRole("radio", { name: "Table" }));
  const row = screen.getByRole("row", { name: /Package the canyon map/ });
  expect(row).toHaveTextContent("Outcome unknown");
  expect(row).toHaveTextContent("Progress not reported");
  expect(row).not.toHaveTextContent("Not running");
});

const newTask = () => within(screen.getByRole("form", { name: "New task" }));
async function writeTask(user: ReturnType<typeof userEvent.setup>, title: string, instruction: string) {
  await user.click(screen.getByRole("button", { name: "New task" }));
  await settle();
  await user.type(newTask().getByLabelText("Title"), title);
  await user.type(newTask().getByLabelText(/^Instruction/), instruction);
}
async function loseCreate(user: ReturnType<typeof userEvent.setup>, source: PreviewSource) {
  source.failNext("lost_reply");
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(within(results()).getByText("No answer. It may have happened.")).toBeVisible();
}
// Holds every answer until it is released, and records what was sent.
function slow(source: PreviewSource) {
  const real = source.submit.bind(source);
  const sent: Intent[] = [];
  let release!: () => void;
  const answer = new Promise<void>(done => { release = done; });
  source.submit = async intent => {
    sent.push(intent);
    const outcome = await real(intent);
    await answer;
    return outcome;
  };
  return { sent, release: async () => { release(); await settle(); } };
}
async function sendCreate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await settle();
}
const titled = async (source: PreviewSource, title: string) =>
  (await source.snapshot()).tasks.filter(task => task.title === title);

test("after a lost answer the form repeats the same create, so no second task appears", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await loseCreate(user, source);
  expect(newTask().queryByRole("button", { name: "Review and create" })).toBeNull();
  expect(newTask().getByRole("status")).toHaveTextContent(/No answer yet about “Test the river crossing”.*cannot create a second task/);
  expect(newTask().getByRole("button", { name: "Retry same request" })).toHaveFocus();

  // Neither dismissing the notice nor leaving the section forgets the operation.
  await user.click(within(results()).getByRole("button", { name: /^Dismiss/ }));
  await user.click(section("History"));
  await user.click(section("Tasks"));
  await user.click(newTask().getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(detail("Test the river crossing")).toHaveFocus());
  expect(await titled(source, "Test the river crossing")).toHaveLength(1);
  expect(screen.queryByRole("form", { name: "New task" })).toBeNull();
});

test("a retry from the notice settles the form too, and later text is kept", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await loseCreate(user, source);
  await user.type(newTask().getByLabelText("Title"), " again");
  await user.click(within(results()).getByRole("button", { name: "Retry same request" }));
  await settle();
  expect(await titled(source, "Test the river crossing")).toHaveLength(1);
  expect(newTask().getByLabelText("Title")).toHaveValue("Test the river crossing again");
  expect(newTask().getByRole("button", { name: "Review and create" })).not.toHaveAttribute("aria-disabled");
});

test("clearing the form gives up on a lost answer", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await loseCreate(user, source);
  await user.click(newTask().getByRole("button", { name: "Clear form" }));
  expect(newTask().getByLabelText("Title")).toHaveValue("");
  expect(newTask().getByRole("button", { name: "Review and create" })).toHaveAccessibleDescription("Enter a title.");
});

test("a task with the same title from elsewhere is never taken for the new one", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  const version = (await source.snapshot()).version;
  await act(async () => { await source.submit({ kind: "create", operationId: "elsewhere", expectedVersion: version, task: {
    title: "Test the river crossing", instruction: "Swim it.", work: "edit", repository: null, milestone: null,
    priority: null, requires: [], resources: []
  } }); });
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await settle();
  expect(await titled(source, "Test the river crossing")).toHaveLength(2);
  expect(within(detail("Test the river crossing")).getByText("Walk the crossing.")).toBeVisible();
});

test("two equal new tasks select neither", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  const version = (await source.snapshot()).version;
  await act(async () => { await source.submit({ kind: "create", operationId: "elsewhere", expectedVersion: version, task: {
    title: "Test the river crossing", instruction: "Walk the crossing.", work: "edit", repository: null, milestone: null,
    priority: null, requires: [], resources: []
  } }); });
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await settle();
  expect(screen.queryByRole("form", { name: "New task" })).toBeNull();
  expect(screen.queryByRole("region", { name: /^Task:/ })).toBeNull();
  expect(document.body).not.toHaveFocus();
});

test("controls that remove themselves hand the keyboard on", async () => {
  const { user } = await openPreview("Normal day");
  await user.click(screen.getByRole("button", { name: "New task" }));
  await settle();
  newTask().getByRole("button", { name: "Close" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(screen.getByRole("button", { name: "New task" })).toHaveFocus();

  const search = within(screen.getByRole("search", { name: "Filter tasks" })).getByLabelText("Search");
  await user.type(search, "no such task");
  const empty = screen.getByText("No task matches these filters.").parentElement!;
  within(empty).getByRole("button", { name: "Clear filters" }).focus();
  await user.keyboard("{Enter}");
  await settle();
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
});

test("a finding that no longer fits after a review of the latest state is not sent", async () => {
  const { user, source } = await openPreview("Laptop offline");
  await user.click(card("Package the canyon map"));
  await user.click(within(detail("Package the canyon map")).getByRole("button", { name: "Reconcile outcome" }));
  await user.click(within(dialog()).getByRole("radio", { name: /^It is partly done/ }));
  await user.type(within(dialog()).getByLabelText(/^Evidence/), "Half of the files are there.");
  const seen = await source.snapshot();
  const task = seen.tasks.find(item => item.title === "Package the canyon map")!;
  await act(async () => { await source.submit({ kind: "reconcile", outcome: "partial", evidence: "Seen elsewhere.",
    taskId: task.id, taskVersion: task.version, operationId: "elsewhere", expectedVersion: seen.version }); });
  const confirm = () => within(dialog()).getByRole("button", { name: "Reconcile outcome" });
  await user.click(confirm());
  await user.click(within(dialog()).getByRole("button", { name: "Review the latest state" }));
  expect(within(dialog()).queryByRole("radio", { name: /^It is partly done/ })).toBeNull();
  expect(confirm()).toHaveAttribute("aria-disabled", "true");
});

test("handing over a merge that was sent at tier B says that a builder at tier C still needs an approval", async () => {
  const { user, source } = await openPreview("Normal day");
  const seen = await source.snapshot();
  const task = seen.tasks.find(item => item.title === "Merge the seam fix")!;
  expect([seen.agents.find(agent => agent.id === task.owner)!.tier, task.under]).toEqual(["B", { assign: "B", work: "B" }]);
  for (const [at, agentId] of ["moss", task.origin!].entries()) await act(async () => {
    const now = await source.snapshot();
    await source.submit({ kind: "tier", agentId, tier: "C", confirmed: true, policyVersion: now.policyVersion, operationId: `raise-${at}`, expectedVersion: now.version });
  });
  await act(async () => {
    const now = await source.snapshot();
    await source.submit({ kind: "route", from: "orchestrator", to: "builder", tier: null, policyVersion: now.policyVersion, operationId: "limit", expectedVersion: now.version });
  });
  // Its own builder is still at tier B, and nothing else holds the new one back.
  expect((await source.snapshot()).routes.some(rule => rule.from === "orchestrator" && rule.to === "builder")).toBe(false);
  await user.click(card("Merge the seam fix"));
  await user.click(within(detail("Merge the seam fix")).getByRole("button", { name: "Hand off" }));
  await user.selectOptions(within(dialog()).getByLabelText(/^New owner/), "moss");
  // Its own builder is at B, so today's tiers ask as well. Raised, only the earlier one does.
  expect(within(dialog()).getByText("Moss needs your approval before it starts this merge work.")).toBeVisible();
  await user.click(within(dialog()).getByRole("button", { name: "Keep as is" }));
  const reason = "A stricter tier applied to this task before (tier B), so it still asks you.";
  expect(detail("Merge the seam fix")).not.toHaveTextContent(reason);
  await act(async () => {
    const now = await source.snapshot();
    await source.submit({ kind: "tier", agentId: task.owner!, tier: "C", confirmed: true, policyVersion: now.policyVersion, operationId: "raise-owner", expectedVersion: now.version });
  });
  expect(detail("Merge the seam fix")).toHaveTextContent(reason);
});

test("a hand-off target that left the list is not sent", async () => {
  const { user, source } = await openPreview("Normal day");
  await user.click(card("Merge the seam fix"));
  await user.click(within(detail("Merge the seam fix")).getByRole("button", { name: "Hand off" }));
  await user.selectOptions(within(dialog()).getByLabelText(/^New owner/), "moss");
  await user.type(within(dialog()).getByLabelText(/^Why you hand it over/), "Moss knows it.");
  const seen = await source.snapshot();
  await act(async () => { await source.submit({ kind: "revoke", agentId: "moss", policyVersion: seen.policyVersion,
    operationId: "elsewhere", expectedVersion: seen.version }); });
  source.failNext("version_conflict");
  const confirm = () => within(dialog()).getByRole("button", { name: "Hand off" });
  await user.click(confirm());
  await user.click(within(dialog()).getByRole("button", { name: "Review the latest state" }));
  expect(within(dialog()).queryByRole("option", { name: /^Moss/ })).toBeNull();
  expect(confirm()).toHaveAttribute("aria-disabled", "true");
});

test("the match count announces no link, and the side panel keeps the tab order", async () => {
  await openSection("Normal day", view => ({ ...view, omitted: { tasks: 3, messages: 0 } }));
  const filters = within(screen.getByRole("search", { name: "Filter tasks" }));
  expect(within(filters.getByRole("status")).queryByRole("button")).toBeNull();
  expect(filters.getByRole("button", { name: "Read them in History" })).toBeVisible();
  expect(readFileSync("src/features/tasks/tasks.css", "utf8")).not.toMatch(/[\s{;]order:/);
});

test("a create answered as lost in another section is only ever repeated, also without its notice", async () => {
  const { user, source } = await openPreview("Normal day");
  const { sent, release } = slow(source);
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  source.failNext("lost_reply");
  await sendCreate(user);
  await user.click(section("History"));
  await release();
  await user.click(within(results()).getByRole("button", { name: /^Dismiss/ }));
  await user.click(section("Tasks"));
  expect(newTask().queryByRole("button", { name: "Review and create" })).toBeNull();
  await user.click(newTask().getByRole("button", { name: "Retry same request" }));
  await waitFor(() => expect(detail("Test the river crossing")).toHaveFocus());
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await titled(source, "Test the river crossing")).toHaveLength(1);
});

test("while a create is pending a second press does nothing, here or after a visit elsewhere", async () => {
  const { user, source } = await openPreview("Normal day");
  const { sent, release } = slow(source);
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await sendCreate(user);
  const waiting = () => newTask().getByRole("button", { name: "Waiting for confirmation" });
  expect(waiting()).toHaveAccessibleDescription("Wait for the answer to this request.");
  await user.click(waiting());
  await user.type(newTask().getByLabelText("Title"), "{Enter}");
  await user.click(section("History"));
  await user.click(section("Tasks"));
  await user.click(waiting());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sent).toHaveLength(1);
  await release();
  await waitFor(() => expect(screen.queryByRole("form", { name: "New task" })).toBeNull());
  expect(detail("Test the river crossing")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(await titled(source, "Test the river crossing")).toHaveLength(1);
});

test.each(["pending", "lost"])("a reset abandons a %s create and never sends it again", async state => {
  const { user, source } = await openPreview("Normal day");
  const { sent, release } = slow(source);
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  source.failNext("lost_reply");
  await sendCreate(user);
  if (state === "lost") await release();
  await user.click(screen.getByRole("button", { name: /^Reset/ }));
  await release();
  expect(screen.queryByRole("form", { name: "New task" })).toBeNull();
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  expect(newTask().getByRole("button", { name: "Review and create" })).not.toHaveAttribute("aria-disabled");
  expect(sent).toHaveLength(1);
  expect(await titled(source, "Test the river crossing")).toHaveLength(0);
  await sendCreate(user);
  expect(sent).toHaveLength(2);
  expect(sent[1]!.operationId).not.toBe(sent[0]!.operationId);
});

test("a refused create says why in the form and can be reviewed again", async () => {
  const { user, source } = await openPreview("Normal day");
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  const seen = await source.snapshot();
  await act(async () => { await source.submit({ kind: "freeze", enabled: true, policyVersion: seen.policyVersion,
    operationId: "elsewhere", expectedVersion: seen.version }); });
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await settle();
  expect(newTask().getByRole("alert")).toHaveTextContent("Not done. Everything is frozen.");
  expect(newTask().getByLabelText("Title")).toHaveValue("Test the river crossing");
  expect(newTask().getByRole("button", { name: "Review and create" })).toBeVisible();
  expect(await titled(source, "Test the river crossing")).toHaveLength(0);
});

test("a refusal that was dismissed in another section is still known to the form", async () => {
  const { user, source } = await openPreview("Normal day");
  const { release } = slow(source);
  await writeTask(user, "Test the river crossing", "Walk the crossing.");
  await user.click(newTask().getByRole("button", { name: "Review and create" }));
  const seen = await source.snapshot();
  void source.submit({ kind: "freeze", enabled: true, policyVersion: seen.policyVersion,
    operationId: "elsewhere", expectedVersion: seen.version });
  await settle();
  await user.click(within(dialog()).getByRole("button", { name: "Create task" }));
  await user.click(section("History"));
  await release();
  await user.click(within(results()).getByRole("button", { name: "Dismiss: Not done" }));
  await user.click(section("Tasks"));
  expect(newTask().getByRole("alert")).toHaveTextContent("Not done. Everything is frozen.");
  expect(newTask().queryByText(/No answer yet/)).toBeNull();
  expect(newTask().queryByRole("button", { name: "Retry same request" })).toBeNull();
});

test("a correction never sends a text that the view cut for its size", async () => {
  const cut = "Pack the canyon… [180 more characters are not shown]";
  const { user, source } = await openSection("Conflicting instructions", view => ({ ...view,
    tasks: view.tasks.map(task => task.id === "demo-1" ? { ...task, instruction: cut, alternative: cut } : task) }));
  const sent: Intent[] = [];
  const real = source.submit.bind(source);
  source.submit = intent => { sent.push(intent); return real(intent); };
  const { title } = (await source.snapshot()).tasks.find(task => task.id === "demo-1")!;
  await user.click(card(title));
  await user.click(within(detail(title)).getByRole("button", { name: /^(Correct|Change)/ }));
  const box = () => within(dialog()).getByRole("textbox", { name: /^New instruction/ });
  expect(box()).toHaveValue("");
  expect(dialog()).toHaveTextContent("The current instruction is longer than this view can show");
  expect(within(dialog()).getByRole("button", { name: "Use the competing text" })).toHaveAccessibleDescription(/not complete here/);
  const confirm = within(dialog()).getAllByRole("button").at(-1)!;
  // Pasted from the page, it is still a cut text.
  await user.click(box());
  await user.paste(`${cut} Then stop.`);
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  expect(within(dialog()).getByRole("alert")).toHaveTextContent("Remove the whole mark");
  // A mark with a letter missing is still a mark.
  for (const rest of ["Pack the canyon… [180 more charcters are not shown]", "Pack the canyon [180 more characters]", "Pack it. are not shown]"]) {
    await user.clear(box());
    await user.click(box());
    await user.paste(rest);
    expect(confirm).toHaveAttribute("aria-disabled", "true");
  }
  await user.clear(box());
  await user.type(box(), "Pack all of it again.");
  await user.click(confirm);
  await settle();
  expect(sent).toMatchObject([{ kind: "correct", instruction: "Pack all of it again." }]);
});
