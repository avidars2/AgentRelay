import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { Connection, Intent, Scenario, WorkspaceView } from "../../contracts";
import { OverlayRoot } from "../../components/overlay";
import { previewSource } from "../../preview/source";
import { tierText } from "../../shared/format";
import type { PreviewSource } from "../../shared/preview";
import { useWorkspace, WorkspaceProvider } from "../../shared/workspace";
import { App } from "../../shell/app";
import { Notices } from "../../shell/notices";
import { AgentDetail, AgentList, sections } from "./index";

const Agents = sections!.Agents!;
const sources: PreviewSource[] = [];
afterEach(() => {
  cleanup();
  sources.splice(0).forEach(source => source.close());
});

function Place() {
  const { section, selection } = useWorkspace();
  return <output data-testid="place">{[section, selection.agent, selection.task, selection.machine].join(" ")}</output>;
}

// The provider and overlay of the shell, without its navigation.
function Harness({ source, children }: { source: PreviewSource; children: ReactNode }) {
  const [view, setView] = useState<WorkspaceView>();
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  useEffect(() => {
    const offView = source.subscribe(setView);
    const offConnection = source.watchConnection(setConnection);
    void source.snapshot().then(next => setView(old => old ?? next));
    return () => { offView(); offConnection(); };
  }, [source]);
  return view ? <WorkspaceProvider source={source} view={view} connection={connection}>
    <OverlayRoot><main id="content" tabIndex={-1}>{children}</main><Place /><Notices /></OverlayRoot>
  </WorkspaceProvider> : null;
}

async function open(scenario: Scenario = "Normal day", children: ReactNode = <Agents />) {
  location.hash = "#/A/agents";
  const source = previewSource(scenario);
  sources.push(source);
  const submit = vi.spyOn(source, "submit");
  render(<Harness source={source}>{children}</Harness>);
  await screen.findAllByRole("button", { name: /^Iris/ });
  const view = () => source.snapshot();
  return {
    source, submit, view, user: userEvent.setup(),
    agent: async (id: string) => (await view()).agents.find(item => item.id === id)!,
    owner: async (id: string) => (await view()).tasks.find(item => item.id === id)!.owner
  };
}

const tree = () => within(screen.getByRole("region", { name: "Delegation hierarchy" }));
const card = (name: string) =>
  tree().getByRole("button", { name: new RegExp(`^${name}`) }).closest<HTMLElement>(".agent-card")!;
const details = (name: string) => within(screen.getByRole("region", { name: `Details of ${name}` }));
const preview = () => within(within(screen.getByRole("dialog")).getByRole("region", { name: "What changes" }));
const pick = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(tree().getByRole("button", { name: new RegExp(`^${name}`) }));
async function choose(user: ReturnType<typeof userEvent.setup>, agent: string, item: RegExp | string) {
  await user.click(tree().getByRole("button", { name: `Actions for ${agent}` }));
  await user.click(screen.getByRole("menuitem", { name: item }));
  return screen.findByRole("dialog");
}
const drag = { dataTransfer: { setData() {}, effectAllowed: "", dropEffect: "" } };
function drop(agent: string, target: Element) {
  fireEvent.dragStart(card(agent), drag);
  fireEvent.dragOver(target, drag);
  fireEvent.drop(target, drag);
}
const settle = () => act(() => new Promise(done => setTimeout(done, 20)));

test("the shell shows agents as hierarchy, list and detail", async () => {
  location.hash = "#/A/agents/overnight";
  const source = previewSource("Overnight");
  sources.push(source);
  const user = userEvent.setup();
  render(<App source={source} />);
  const main = within(await screen.findByRole("main", { name: "Agents" }));
  expect(within(main.getByRole("region", { name: "Delegation hierarchy" })).getAllByRole("listitem")).toHaveLength(7);
  expect(main.getByRole("region", { name: "Details of Iris" })).toBeVisible();
  await user.click(main.getByRole("radio", { name: "List" }));
  const list = within(main.getByRole("region", { name: "Agent list" }));
  expect(list.getAllByRole("listitem")).toHaveLength(7);
  expect(list.getByText(/Design PC · Codex · gpt-6.3 · Usage not reported · 0 open tasks/)).toBeVisible();
  expect(list.getAllByText(/Studio Mac · Claude · Model not reported/)).toHaveLength(2);
  expect(list.getAllByText("Status unknown")).toHaveLength(2);
  await user.click(list.getByRole("button", { name: /^Sable/ }));
  expect(main.getByRole("region", { name: "Details of Sable" })).toHaveTextContent("Working session expired");
});

test("the detail shows what is reported and says what is not", async () => {
  const { user } = await open();
  const iris = details("Iris");
  expect(iris.getByText("Studio Mac, macOS")).toBeVisible();
  expect(iris.getByText("Primary orchestrator")).toBeVisible();
  expect(iris.getByText("Top of the hierarchy")).toBeVisible();
  expect(iris.getByText("Claude")).toBeVisible();
  expect(iris.getByText("Not reported")).toBeVisible();
  expect(iris.getByText("41 of 100 % of the weekly quota")).toBeVisible();
  expect(iris.getByText(/Tier B/)).toBeVisible();
  expect(iris.getByText(/5 h 40 min left/)).toBeVisible();

  await pick(user, "Rowan");
  const rowan = details("Rowan");
  expect(rowan.getByText("gpt-6.3")).toBeVisible();
  expect(rowan.getByText("Usage not reported")).toBeVisible();
  expect(rowan.getByText(/Reports to/)).toHaveTextContent("Reports to Iris");

  await pick(user, "Sable");
  expect(details("Sable").getByText("212 requests used, limit not reported")).toBeVisible();
  expect(details("Sable").getByText("Reset time not reported")).toBeVisible();
  expect(details("Sable").queryByRole("progressbar", { name: /usage/ })).toBeNull();

  await pick(user, "Heron");
  expect(details("Heron").getAllByText("Not reported")).toHaveLength(2);
  expect(details("Heron").getByText(/cannot receive messages/)).toBeVisible();
});

test("an unknown connection and an ended session are not shown as fine", async () => {
  const { user } = await open("Overnight");
  await pick(user, "Rowan");
  expect(details("Rowan").getByText("Connection not known")).toBeVisible();
  expect(details("Rowan").getByText(/not known whether its machine is connected/)).toBeVisible();
  await pick(user, "Sable");
  expect(details("Sable").getByText(/expired, ended at/)).toBeVisible();
  // Its accepted work stays with it.
  expect(details("Sable").getByText("Write the canyon launch page")).toBeVisible();
  expect(card("Sable")).toHaveAttribute("draggable", "false");
  await user.click(tree().getByRole("button", { name: "Actions for Sable" }));
  const promote = screen.getByRole("menuitem", { name: /Make primary builder/ });
  expect(promote).toHaveAttribute("aria-disabled", "true");
  expect(promote).toHaveTextContent("The working session of Sable has ended. Extend it in Machines first.");
  await user.click(promote);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("current work links to its verification evidence, and tier and session to their owners", async () => {
  const { user } = await open();
  await pick(user, "Flint");
  const flint = details("Flint");
  expect(flint.getByText("Package the canyon map")).toBeVisible();
  expect(flint.getByRole("progressbar", { name: "Progress of Package the canyon map" })).toHaveAttribute("value", "62");
  expect(flint.getByText(/Tiles now meet at every zoom level/)).toBeVisible();
  await user.click(flint.getByRole("button", { name: "Verification evidence for Package the canyon map" }));
  expect(screen.getByTestId("place")).toHaveTextContent("Tasks flint demo-1");
  await user.click(flint.getByRole("button", { name: "Change tier in Approvals" }));
  expect(screen.getByTestId("place")).toHaveTextContent("Approvals flint");
  await user.click(flint.getByRole("button", { name: "Extend or revoke in Machines" }));
  expect(screen.getByTestId("place")).toHaveTextContent("Machines flint");
  await user.click(flint.getByRole("button", { name: "Open in Machines" }));
  expect(screen.getByTestId("place")).toHaveTextContent("Machines flint demo-1 mobile");
});

test("the menu and a drag open the same preview, and accepted work stays with its owner", async () => {
  const { user, submit, agent, owner } = await open();
  const dialog = await choose(user, "Moss", "Make primary builder");
  expect(dialog).toHaveAccessibleName("Change the role of Moss");
  const seen = preview().getByText(/becomes primary builder/).closest("section")!.textContent;
  expect(seen).toContain("Flint stops being primary builder and becomes supporting.");
  expect(seen).toContain("Flint keeps 2 open tasks");
  expect(seen).toContain("Package the canyon map");
  expect(seen).toContain("Merge the seam fix");
  expect(seen).toContain("Moss keeps 1 open task");
  expect(seen).toContain("Offered work that Moss accepts from now on");
  await user.click(screen.getByRole("button", { name: "Keep as is" }));
  expect(submit).not.toHaveBeenCalled();

  drop("Moss", screen.getByRole("group", { name: "primary builder" }));
  expect(await screen.findByRole("dialog", { name: "Change the role of Moss" })).toBeVisible();
  expect(preview().getByText(/becomes primary builder/).closest("section")!.textContent).toBe(seen);
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Make Moss primary builder" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[0]![0]).toMatchObject(
    { kind: "role", agentId: "moss", role: "builder", primary: true, policyVersion: 9 });
  expect(await agent("moss")).toMatchObject({ primary: true });
  expect(await agent("flint")).toMatchObject({ primary: false, role: "builder" });
  expect([await owner("demo-1"), await owner("seam-merge"), await owner("load-stall")]).toEqual(["flint", "flint", "moss"]);
});

test("a drag can change the role, and only places that take the agent are marked", async () => {
  const { user, submit, agent, owner } = await open();
  fireEvent.dragStart(card("Moss"), drag);
  expect(screen.getByRole("group", { name: "supporting builder" })).not.toHaveAttribute("data-drop");
  expect(screen.getByRole("group", { name: "supporting reviewer" })).toHaveAttribute("data-drop", "ready");
  expect(card("Flint")).toHaveAttribute("data-drop", "ready");
  expect(card("Wren")).not.toHaveAttribute("data-drop");
  fireEvent.drop(card("Wren"), drag);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.dragEnd(card("Moss"), drag);
  expect(card("Flint")).not.toHaveAttribute("data-drop");

  drop("Moss", screen.getByRole("group", { name: "supporting reviewer" }));
  await screen.findByRole("dialog", { name: "Change the role of Moss" });
  expect(screen.getByLabelText("Role")).toHaveValue("reviewer");
  expect(screen.getByLabelText("Position")).toHaveValue("supporting");
  expect(preview().getByText("Moss keeps 1 open task")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Make Moss supporting reviewer" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit).toHaveBeenCalledOnce();
  expect(await agent("moss")).toMatchObject({ role: "reviewer", primary: false });
  expect(await owner("load-stall")).toBe("moss");
});

test("taking a primary out of its position promotes nobody", async () => {
  const { user, view } = await open();
  await choose(user, "Flint", "Make supporting builder");
  expect(preview().getByText("No agent becomes primary builder in its place.")).toBeVisible();
  expect(preview().getByText(/Nobody is promoted automatically/)).toBeVisible();
  expect(preview().getByText("Offered work that waits for a primary builder")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Make Flint supporting builder" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect((await view()).agents.filter(item => item.role === "builder" && item.primary)).toEqual([]);
  expect(within(screen.getByRole("group", { name: "primary builder" })).getByText("No primary")).toBeVisible();
});

test("a role dialog sends nothing while nothing would change", async () => {
  const { user, submit } = await open();
  await choose(user, "Moss", "Change role or position");
  expect(screen.getByText(/Moss already is supporting builder/)).toBeVisible();
  const confirm = screen.getByRole("button", { name: "Make Moss supporting builder" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(submit).not.toHaveBeenCalled();
  await user.selectOptions(screen.getByLabelText("Role"), "orchestrator");
  expect(preview().getByText("Moss becomes supporting orchestrator.")).toBeVisible();
});

test("dropping an agent on another of its role previews a replacement that moves only listed tasks", async () => {
  const { user, submit, agent, owner, view } = await open();
  drop("Moss", card("Flint"));
  const dialog = within(await screen.findByRole("dialog", { name: "Replace Flint" }));
  expect(dialog.getByLabelText(/^Replacement/)).toHaveValue("moss");
  expect(preview().getByText("Moss becomes primary builder.")).toBeVisible();
  expect(preview().getByText(/Flint stops being primary and becomes supporting/)).toBeVisible();
  const boxes = preview().getAllByRole("checkbox");
  expect(boxes).toHaveLength(2);
  for (const box of boxes) expect(box).not.toBeChecked();
  expect(preview().getByText("No task moves. Flint keeps all 2 open tasks.")).toBeVisible();
  expect(preview().getByText(/May still have effects/)).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Replace Flint with Moss" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(preview().getByRole("checkbox", { name: /Merge the seam fix/ }));
  expect(preview().getByText(/1 of 2 open tasks will move to Moss/)).toBeVisible();
  await user.type(dialog.getByLabelText(/Why you replace Flint/), "Flint is needed elsewhere.");
  const version = (await view()).tasks.find(task => task.id === "seam-merge")!.version;
  await user.click(confirm);
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[0]![0]).toMatchObject({
    kind: "replace", agentId: "flint", replacementId: "moss", evidence: "Flint is needed elsewhere.",
    tasks: [{ taskId: "seam-merge", taskVersion: version }]
  });
  expect(await agent("moss")).toMatchObject({ primary: true });
  expect(await agent("flint")).toMatchObject({ primary: false });
  expect([await owner("seam-merge"), await owner("demo-1")]).toEqual(["moss", "flint"]);
});

test("a replacement from the menu lists no task by default and never changes a primary unasked", async () => {
  const { user, submit, agent, owner } = await open();
  const dialog = within(await choose(user, "Sable", "Replace Sable"));
  const confirm = dialog.getByRole("button", { name: "Replace Sable" });
  await user.type(dialog.getByLabelText(/Why you replace Sable/), "Sable is slow today.");
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "moss");
  expect(preview().getByText("The primary builder does not change.")).toBeVisible();
  expect(preview().getByText(/Flint stays primary. Moss takes over only the tasks you list/)).toBeVisible();
  expect(preview().getByText("Choose at least one task. Otherwise nothing would change.")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Replace Sable with Moss" }));
  expect(submit).not.toHaveBeenCalled();
  await user.click(preview().getByRole("checkbox", { name: /Write the canyon launch page/ }));
  await user.click(dialog.getByRole("button", { name: "Replace Sable with Moss" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(await agent("flint")).toMatchObject({ primary: true });
  expect(await agent("moss")).toMatchObject({ primary: false });
  expect([await owner("launch-page"), await owner("canyon-lights")]).toEqual(["moss", "sable"]);
});

const change = (source: PreviewSource, body: object) => act(async () => {
  const { policyVersion } = await source.snapshot();
  expect(await source.submit({ operationId: crypto.randomUUID(), expectedVersion: 1, policyVersion, ...body } as Intent))
    .toMatchObject({ status: "confirmed" });
});

test("a replacement in a role without a primary promotes nobody and says so", async () => {
  const { user, source, view } = await open();
  await change(source, { kind: "role", agentId: "flint", role: "builder", primary: false });
  const dialog = within(await choose(user, "Sable", "Replace Sable"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "moss");
  expect(preview().getByText("No agent becomes primary builder.")).toBeVisible();
  expect(preview().queryByText(/becomes primary builder\.$/, { selector: "p" })).toBeNull();
  await user.type(dialog.getByLabelText(/Why you replace Sable/), "Rest.");
  const confirm = dialog.getByRole("button", { name: "Replace Sable with Moss" });
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(preview().getByRole("checkbox", { name: /Write the canyon launch page/ }));
  await user.click(confirm);
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect((await view()).agents.filter(item => item.role === "builder" && item.primary)).toEqual([]);
});

test("replacing a revoked agent says that its position may move, and the answer tells", async () => {
  const { user, source, agent } = await open();
  await change(source, { kind: "revoke", agentId: "flint" });
  await change(source, { kind: "revoke", agentId: "moss" });
  await pick(user, "Moss");
  expect(details("Moss").getByText("Cannot receive messages without a working session")).toBeVisible();
  let dialog = within(await choose(user, "Moss", "Replace Moss"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "sable");
  expect(preview().getByText("Sable becomes primary builder only if Moss was primary builder when its access ended.")).toBeVisible();
  expect(preview().getByText(/If Moss was not primary builder, the service refuses this/)).toBeVisible();
  await user.type(dialog.getByLabelText(/Why you replace Moss/), "It left.");
  await user.click(dialog.getByRole("button", { name: "Replace Moss with Sable" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("There is nothing to move. Moss is not primary");
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  dialog = within(await choose(user, "Flint", "Replace Flint"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "sable");
  await user.type(dialog.getByLabelText(/Why you replace Flint/), "It left.");
  await user.click(dialog.getByRole("button", { name: "Replace Flint with Sable" }));
  expect(await screen.findByText(/Sable replaced Flint as primary builder/)).toBeVisible();
  expect(await agent("sable")).toMatchObject({ primary: true });
});

test("the tasks of an agent that left the orchestrator role can be moved from its menu", async () => {
  const { user, source, view } = await open();
  await choose(user, "Iris", "Change role or position");
  await user.selectOptions(screen.getByLabelText("Role"), "reviewer");
  expect(preview().getByText(/no task can be created/)).toBeVisible();
  expect(preview().getByText(/Iris can no longer send or\s+change the tasks it directs/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Keep as is" }));
  await change(source, { kind: "role", agentId: "iris", role: "reviewer", primary: false });
  const dialog = within(await choose(user, "Iris", "Replace Iris"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "wren");
  expect(preview().getByText("A reviewer takes over no tasks.")).toBeVisible();
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "rowan");
  await user.click(preview().getByRole("checkbox", { name: /Review who can read save files/ }));
  await user.type(dialog.getByLabelText(/Why you replace Iris/), "Iris reviews now.");
  await user.click(dialog.getByRole("button", { name: "Replace Iris with Rowan" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect((await view()).tasks.find(task => task.id === "save-review")!.origin).toBe("rowan");
});

test("replacing a builder and handing over one task say whether the new builder may start without an approval", async () => {
  const { user, source } = await open();
  const set = (body: { kind: "tier"; agentId: string } | { kind: "route" }, at: number) => act(async () => {
    const { version, policyVersion } = await source.snapshot();
    const shared = { policyVersion, operationId: `rule-${at}`, expectedVersion: version };
    await source.submit(body.kind === "tier" ? { ...body, ...shared, tier: "C", confirmed: true }
      : { ...body, ...shared, from: "orchestrator", to: "builder", tier: null });
  });
  await set({ kind: "tier", agentId: "iris" }, 1);
  await set({ kind: "tier", agentId: "moss" }, 2);
  await set({ kind: "route" }, 3);
  const asks = "Moss needs your approval before it starts this merge work.";
  const dialog = within(await choose(user, "Flint", "Replace Flint"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "moss");
  expect(dialog.queryByText(asks)).toBeNull();
  await user.click(dialog.getByRole("checkbox", { name: /^Merge the seam fix/ }));
  expect(dialog.getByText(asks)).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  const single = within(await choose(user, "Moss", "Hand a task to Moss"));
  await user.selectOptions(single.getByLabelText("Task"), "seam-merge");
  expect(preview().getByText(`A work approval given earlier ends. ${asks}`)).toBeVisible();
});

test("a role change says before it happens that tier C ends", async () => {
  const { user, source, agent } = await open();
  await change(source, { kind: "tier", agentId: "moss", tier: "C", confirmed: true });
  await choose(user, "Moss", "Change role or position");
  await user.selectOptions(screen.getByLabelText("Role"), "reviewer");
  await user.selectOptions(screen.getByLabelText("Position"), "primary");
  expect(preview().getByText(/Its tier goes from C to B/)).toBeVisible();
  expect(preview().getByText(/^Moss works at tier B/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Make Moss primary reviewer" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(await agent("moss")).toMatchObject({ role: "reviewer", tier: "B" });
});

test("one agent can be paused and resumed without losing its work", async () => {
  const { user, agent, owner } = await open();
  await pick(user, "Flint");
  await user.click(details("Flint").getByRole("button", { name: "Pause Flint" }));
  expect(await screen.findByRole("dialog", { name: "Pause Flint" })).toBeVisible();
  expect(preview().getByText("Flint takes no new work.")).toBeVisible();
  expect(preview().getByText(/Nobody is promoted in its place, so offered work is not accepted meanwhile/)).toBeVisible();
  expect(preview().getByText("Flint keeps 2 open tasks")).toBeVisible();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Pause Flint" }));
  expect(await details("Flint").findByText(/You paused it/)).toBeVisible();
  await settle();
  expect(details("Flint").getByRole("button", { name: "Resume Flint" })).toHaveFocus();
  expect((await agent("flint")).session).toMatchObject({ paused: true });
  expect(await agent("flint")).toMatchObject({ primary: true });
  expect(await owner("demo-1")).toBe("flint");

  await user.click(details("Flint").getByRole("button", { name: "Resume Flint" }));
  expect(preview().getByText("Flint can take work again.")).toBeVisible();
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Resume Flint" }));
  expect(await details("Flint").findByText("It has running work.")).toBeVisible();
  expect((await agent("flint")).session).toMatchObject({ paused: false });
});

test("a refused handoff is shown as not done, and a confirmed one moves exactly one task", async () => {
  const { user, submit, owner } = await open();
  await pick(user, "Flint");
  await user.click(details("Flint").getByRole("button", { name: "Hand over Package the canyon map" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Hand over “Package the canyon map”" }));
  await user.selectOptions(dialog.getByLabelText(/^New owner/), "moss");
  expect(preview().getByText("“Package the canyon map” moves from Flint to Moss.")).toBeVisible();
  expect(preview().getByText(/May still have effects/)).toBeVisible();
  await user.type(dialog.getByLabelText(/What you checked/), "Flint stopped answering.");
  await user.click(dialog.getByRole("button", { name: "Hand over to Moss" }));
  const refusal = await dialog.findByRole("alert");
  expect(refusal).toHaveTextContent("Not done.");
  expect(refusal).toHaveTextContent(/may still have effects. Settle its outcome first/);
  expect(screen.queryByText("Confirmed")).toBeNull();
  expect(await owner("demo-1")).toBe("flint");
  await user.click(dialog.getByRole("button", { name: "Keep as is" }));
  expect(screen.getByRole("region", { name: "Results of your actions" })).toHaveTextContent("Not done");

  const second = within(await choose(user, "Moss", "Hand a task to Moss"));
  await user.selectOptions(second.getByLabelText("Task"), "seam-merge");
  expect(preview().getByText("Flint keeps 1 other open task")).toBeVisible();
  await user.type(second.getByLabelText(/What you checked/), "Moss has time for the merge.");
  await user.click(second.getByRole("button", { name: "Hand over to Moss" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[1]![0]).toMatchObject(
    { kind: "handoff", taskId: "seam-merge", target: "moss", evidence: "Moss has time for the merge." });
  expect([await owner("seam-merge"), await owner("demo-1")]).toEqual(["moss", "flint"]);
});

test("a target that changed first is refused, reviewed again and only then confirmed", async () => {
  const { user, source, submit, agent } = await open("Conflicting instructions");
  await pick(user, "Rowan");
  await user.click(details("Rowan").getByRole("button", { name: "Resume Rowan" }));
  const dialog = within(await screen.findByRole("dialog"));
  source.failNext("version_conflict");
  await user.click(dialog.getByRole("button", { name: "Resume Rowan" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(/Not done.*access rules changed/);
  expect((await agent("rowan")).session).toMatchObject({ paused: true });
  expect(screen.queryByText("Confirmed")).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Review the latest state" }));
  await user.click(dialog.getByRole("button", { name: "Resume Rowan" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[1]![0]).toMatchObject({ policyVersion: 10 });
  expect((await agent("rowan")).session).toMatchObject({ paused: false });
});

test("a pause only takes authority away, so older rules never stop or warn about it", async () => {
  const { user, source, submit, agent } = await open();
  await pick(user, "Flint");
  await user.click(details("Flint").getByRole("button", { name: "Pause Flint" }));
  const dialog = within(await screen.findByRole("dialog"));
  await act(async () => { await source.submit({ kind: "freeze", enabled: true, policyVersion: 9,
    operationId: "elsewhere", expectedVersion: 1 }); });
  expect(dialog.queryByRole("status")).toBeNull();
  source.failNext("version_conflict");
  await user.click(dialog.getByRole("button", { name: "Pause Flint" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls.at(-1)![0]).toMatchObject({ kind: "pause", paused: true, policyVersion: 9 });
  expect((await agent("flint")).session).toMatchObject({ paused: true });
});

test("a preview says when the state it shows is no longer current", async () => {
  const { user, source } = await open();
  await choose(user, "Moss", "Make primary builder");
  expect(screen.queryByText(/changed after you opened this/)).toBeNull();
  await act(async () => { await source.submit({ kind: "freeze", enabled: true, policyVersion: 9,
    operationId: "elsewhere", expectedVersion: 1 }); });
  expect(within(screen.getByRole("dialog")).getByRole("status"))
    .toHaveTextContent("The access rules changed after you opened this.");
  await user.click(screen.getByRole("button", { name: "Make Moss primary builder" }));
  expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent("Not done.");
});

test("a lost reply is never shown as success and stays marked until it is settled", async () => {
  const { user, source, submit } = await open();
  await pick(user, "Flint");
  await user.click(details("Flint").getByRole("button", { name: "Pause Flint" }));
  const dialog = within(await screen.findByRole("dialog"));
  source.failNext("lost_reply");
  await user.click(dialog.getByRole("button", { name: "Pause Flint" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  expect(dialog.queryByRole("button", { name: "Pause Flint" })).toBeNull();
  expect(screen.queryByText("Confirmed")).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Close" }));
  expect(screen.getByText(/No answer arrived for 1 action/).closest("div")).toHaveTextContent("Pause Flint");
  expect(within(card("Flint")).getByText("Unconfirmed change")).toBeVisible();
  expect(details("Flint").getByText("Unconfirmed change")).toBeVisible();
  expect(within(card("Moss")).queryByText("Unconfirmed change")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Retry same request" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[1]![0]).toEqual(submit.mock.calls[0]![0]);
  expect(screen.queryByText(/No answer arrived/)).toBeNull();
  expect(screen.queryByText("Unconfirmed change")).toBeNull();
});

test("a connected client gets a working session, and tier C needs its own confirmation", async () => {
  const { user, submit, agent, view } = await open();
  const waiting = within(screen.getByRole("region", { name: "Clients without a working session" }));
  expect(waiting.getByText("c62e-0f94-ab71")).toBeVisible();
  await user.click(waiting.getByRole("button", { name: /Start a working session/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "Start a working session" }));
  const confirm = dialog.getByRole("button", { name: "Start working session" });
  expect(dialog.getByLabelText("Permission tier")).toHaveValue("B");
  expect(dialog.getByLabelText("Working session length")).toHaveValue("28800000");
  expect(dialog.queryByRole("checkbox")).toBeNull();
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.type(dialog.getByLabelText("Name"), "Aspen");
  expect(preview().getByText("Aspen starts as supporting builder.")).toBeVisible();
  expect(preview().getByText(/Flint stays primary builder/)).toBeVisible();
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "C");
  await user.selectOptions(dialog.getByLabelText("Working session length"), "8 h");
  await user.click(confirm);
  expect(submit).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("checkbox", { name: /I confirm tier C for Aspen/ }));
  await user.click(confirm);
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[0]![0]).toMatchObject({
    kind: "grant", clientId: "client-aspen", name: "Aspen", role: "builder", tier: "C", confirmed: true,
    durationMs: 28_800_000, policyVersion: 9
  });
  expect(await agent("aspen")).toMatchObject({ role: "builder", primary: false, tier: "C" });
  expect((await view()).clients).toEqual([]);
  expect(waiting.getByText("No connected client waits for a working session.")).toBeVisible();
  expect(tree().getByRole("button", { name: /^Aspen/ })).toBeVisible();
});

test("a new agent is told when it would become primary at once", async () => {
  const { user } = await open("Overnight");
  await user.click(screen.getByRole("button", { name: /Start a working session/ }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByLabelText("Role"), "reviewer");
  expect(preview().getByText("This client starts as primary reviewer.")).toBeVisible();
  expect(preview().getByText(/No reviewer is primary with an active working session.*Wren stops being primary/))
    .toBeVisible();
});

test("without the service every control stays reachable and says why it cannot act", async () => {
  const { user, source, submit } = await open();
  await pick(user, "Flint");
  act(() => source.setService(false));
  const pause = details("Flint").getByRole("button", { name: "Pause Flint" });
  expect(pause).toHaveAttribute("aria-disabled", "true");
  expect(pause).toHaveAccessibleDescription(/Not connected to the workspace service/);
  pause.focus();
  expect(pause).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  const start = screen.getByRole("button", { name: /Start a working session/ });
  expect(start).toHaveAccessibleDescription(/Not connected/);
  await user.click(tree().getByRole("button", { name: "Actions for Moss" }));
  for (const item of screen.getAllByRole("menuitem")) expect(item).toHaveAttribute("aria-disabled", "true");
  // A drop still opens the preview, which explains why it cannot be sent.
  await user.keyboard("{Escape}");
  drop("Moss", screen.getByRole("group", { name: "primary builder" }));
  const confirm = await screen.findByRole("button", { name: "Make Moss primary builder" });
  expect(confirm).toHaveAccessibleDescription(/Not connected/);
  await user.click(confirm);
  expect(submit).not.toHaveBeenCalled();
});

test("the keyboard reaches the same dialog through the menu and focus returns to it", async () => {
  const { user } = await open();
  const menu = tree().getByRole("button", { name: "Actions for Moss" });
  menu.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("menuitem", { name: "Make primary builder" })).toHaveFocus();
  await user.keyboard("{Enter}");
  await settle();
  expect(screen.getByRole("dialog", { name: "Change the role of Moss" })).toBeVisible();
  await user.keyboard("{Escape}");
  await settle();
  expect(menu).toHaveFocus();
  // A second action from the same place starts with a fresh form.
  await user.keyboard("{Enter}{ArrowDown}{Enter}");
  await settle();
  expect(screen.getByLabelText("Position")).toHaveValue("supporting");
});

test("the parts work alone in a design and follow the shared selection", async () => {
  const { user } = await open("Normal day", <><AgentList /><AgentDetail /></>);
  expect(screen.getByText(/Select an agent to see/)).toBeVisible();
  const list = within(screen.getByRole("region", { name: "Agent list" }));
  await user.click(list.getByRole("button", { name: /^Wren/ }));
  expect(screen.getByTestId("place")).toHaveTextContent("Agents wren");
  await user.click(details("Wren").getByRole("button", { name: "Pause Wren" }));
  expect(await screen.findByRole("dialog", { name: "Pause Wren" })).toBeVisible();
});

test("the tier C confirmation belongs to the final choice and clears when that changes", async () => {
  const { user, submit } = await open();
  await user.click(screen.getByRole("button", { name: /Start a working session/ }));
  const dialog = within(await screen.findByRole("dialog"));
  const confirm = dialog.getByRole("button", { name: "Start working session" });
  const box = () => dialog.getByRole("checkbox", { name: /I confirm tier C/ });
  await user.type(dialog.getByLabelText("Name"), "Aspen");
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "C");
  // The words that explain tier C everywhere else.
  expect(box()).toHaveAccessibleName(expect.stringContaining(tierText.C.slice("Ask ".length)));
  await user.click(box());
  expect(box()).toBeChecked();
  expect(confirm).not.toHaveAttribute("aria-disabled");

  await user.selectOptions(dialog.getByLabelText("Role"), "reviewer");
  expect(box()).not.toBeChecked();
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(box());

  await user.selectOptions(dialog.getByLabelText("Permission tier"), "B");
  await user.selectOptions(dialog.getByLabelText("Role"), "orchestrator");
  await user.selectOptions(dialog.getByLabelText("Permission tier"), "C");
  expect(box()).not.toBeChecked();
  expect(box()).toHaveAccessibleName(/Aspen as supporting orchestrator/);
  expect(confirm).toHaveAttribute("aria-disabled", "true");
  await user.click(confirm);
  expect(submit).not.toHaveBeenCalled();

  await user.click(box());
  await user.type(dialog.getByLabelText("Name"), "2");
  expect(box()).not.toBeChecked();
  await user.click(box());
  await user.selectOptions(dialog.getByLabelText("Working session length"), "2 h");
  expect(box()).not.toBeChecked();
  await user.click(confirm);
  expect(submit).not.toHaveBeenCalled();
  await user.click(box());
  await user.click(confirm);
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls[0]![0]).toMatchObject(
    { kind: "grant", name: "Aspen2", role: "orchestrator", tier: "C", confirmed: true, durationMs: 7_200_000 });
});

test("after a review of the latest state, a listed task that changed must be chosen again", async () => {
  const { user, source, submit, owner, view } = await open();
  const dialog = within(await choose(user, "Flint", "Replace Flint"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "moss");
  await user.click(preview().getByRole("checkbox", { name: /Merge the seam fix/ }));
  await user.type(dialog.getByLabelText(/Why you replace Flint/), "Flint is offline.");
  const before = (await view()).tasks.find(task => task.id === "seam-merge")!.version;
  await act(async () => { await source.submit({ kind: "correct", taskId: "seam-merge", taskVersion: before,
    instruction: "Merge only after the build passes.", operationId: "elsewhere", expectedVersion: 1 }); });
  expect(dialog.getByRole("status")).toHaveTextContent("A listed task changed after you opened this.");
  await user.click(dialog.getByRole("button", { name: "Replace Flint with Moss" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(/Not done.*changed after you opened it/);
  expect(await owner("seam-merge")).toBe("flint");

  await user.click(dialog.getByRole("button", { name: "Review the latest state" }));
  expect(preview().getByRole("checkbox", { name: /Merge the seam fix/ })).not.toBeChecked();
  expect(preview().getByRole("checkbox", { name: /Merge the seam fix.*changed since you chose it/ })).toBeVisible();
  expect(preview().getByText("No task moves. Flint keeps all 2 open tasks.")).toBeVisible();
  await user.click(dialog.getByRole("button", { name: "Replace Flint with Moss" }));
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(submit.mock.calls.at(-1)![0]).toMatchObject({ kind: "replace", tasks: [] });
  expect(await owner("seam-merge")).toBe("flint");
});

test("an agent whose machine is not reported is counted as unknown, never as no machine", async () => {
  const { source } = await open();
  expect(screen.getByText(/^7 agents on 3 machines/)).toBeVisible();
  const device = (action: "revoke" | "forget") => act(async () => { await source.submit({ kind: "device",
    machineId: "mobile", action, fingerprint: null, operationId: action, expectedVersion: 1 }); });
  await device("revoke");
  await device("forget");
  // Heron had no work and left the list. Flint stays for its tasks.
  expect(screen.getByText(/^6 agents on 2 machines, machine not reported for 1/)).toBeVisible();
  await userEvent.setup().click(screen.getByRole("radio", { name: "List" }));
  expect(screen.getAllByText(/^Machine not reported · /)).toHaveLength(1);
});

test("replacing an orchestrator passes on only the listed work it directs, and a lost reply marks both agents", async () => {
  const { user, source, agent, view } = await open();
  const dialog = within(await choose(user, "Iris", "Replace Iris"));
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "rowan");
  expect(preview().getByText("Rowan becomes primary orchestrator.")).toBeVisible();
  expect(preview().getByText(/Rowan works at tier B/)).toBeVisible();
  expect(preview().getByRole("group", { name: "Tasks that Rowan directs from now on" })).toBeVisible();
  for (const box of preview().getAllByRole("checkbox")) expect(box).not.toBeChecked();
  await user.click(preview().getByRole("checkbox", { name: /Merge the seam fix/ }));
  await user.type(dialog.getByLabelText(/Why you replace Iris/), "Iris is out of quota soon.");
  source.failNext("lost_reply");
  await user.click(dialog.getByRole("button", { name: "Replace Iris with Rowan" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("No answer. It may have happened.");
  await user.click(dialog.getByRole("button", { name: "Close" }));
  expect(screen.getByText(/No answer arrived for 1 action/).closest("div")).toHaveTextContent("Replace Iris with Rowan");
  expect(within(card("Iris")).getByText("Unconfirmed change")).toBeVisible();
  expect(within(card("Rowan")).getByText("Unconfirmed change")).toBeVisible();
  expect(within(card("Flint")).queryByText("Unconfirmed change")).toBeNull();
  expect(screen.queryByText("Confirmed")).toBeNull();
  expect(await agent("rowan")).toMatchObject({ primary: true });
  const origin = (id: string) => view().then(now => now.tasks.find(task => task.id === id)!.origin);
  expect([await origin("seam-merge"), await origin("demo-1")]).toEqual(["rowan", "iris"]);
});

test("a refused grant starts no session and leaves the client waiting", async () => {
  const { user, source, view } = await open();
  await user.click(screen.getByRole("button", { name: /Start a working session/ }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Name"), "Aspen");
  source.failNext("version_conflict");
  await user.click(dialog.getByRole("button", { name: "Start working session" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent(/Not done.*access rules changed/);
  expect(screen.queryByText("Confirmed")).toBeNull();
  expect((await view()).clients).toHaveLength(1);
  expect((await view()).agents).toHaveLength(7);
});

test("a replacement works with the keyboard alone", async () => {
  const { user, agent, owner } = await open();
  tree().getByRole("button", { name: "Actions for Flint" }).focus();
  await user.keyboard("{Enter}{ArrowDown}{ArrowDown}{Enter}");
  await settle();
  const dialog = within(screen.getByRole("dialog", { name: "Replace Flint" }));
  expect(dialog.getByLabelText(/^Replacement/)).toHaveFocus();
  await user.selectOptions(dialog.getByLabelText(/^Replacement/), "moss");
  await user.tab();
  expect(preview().getByRole("checkbox", { name: /Package the canyon map/ })).toHaveFocus();
  await user.tab();
  await user.keyboard(" ");
  expect(preview().getByRole("checkbox", { name: /Merge the seam fix/ })).toBeChecked();
  await user.tab();
  await user.keyboard("Moss takes the merge.");
  await user.tab();
  await user.tab();
  expect(dialog.getByRole("button", { name: "Replace Flint with Moss" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByText("Confirmed")).toBeVisible();
  expect(await agent("moss")).toMatchObject({ primary: true });
  expect([await owner("seam-merge"), await owner("demo-1")]).toEqual(["moss", "flint"]);
});

test("observed states of the integrated contract are never shown as available", async () => {
  location.hash = "#/A/agents";
  const source = previewSource("Normal day");
  sources.push(source);
  const patch = (view: WorkspaceView): WorkspaceView => ({ ...view, agents: view.agents.map(item =>
    item.id === "moss" ? { ...item, state: "unresponsive" }
      : item.id === "sable" ? { ...item, state: "busy externally" } : item) });
  const observed: PreviewSource = Object.assign(Object.create(source) as PreviewSource, {
    snapshot: async () => patch(await source.snapshot()),
    subscribe: (call: (view: WorkspaceView) => void) => source.subscribe(view => call(patch(view)))
  });
  const user = userEvent.setup();
  render(<Harness source={observed}><Agents /></Harness>);
  await screen.findAllByRole("button", { name: /^Iris/ });
  expect(within(card("Moss")).getByText("Not responding")).toBeVisible();
  expect(within(card("Sable")).getByText("Busy elsewhere")).toBeVisible();
  await pick(user, "Moss");
  expect(details("Moss").getByText(/observed not answering/)).toBeVisible();
  await pick(user, "Sable");
  expect(details("Sable").getByText("It reports work outside this workspace.")).toBeVisible();
  expect(details("Sable").queryByText("It can take new work.")).toBeNull();
});

test("a new primary is told which waiting role messages move to it, and that a vacated role keeps new ones waiting", async () => {
  const { user, source } = await open();
  act(() => source.setMachineConnected("mobile", false));
  await act(async () => { await source.submit({ kind: "message", to: { kind: "role", role: "builder" },
    text: "Stop after the package.", taskId: null, replyTo: null, ackRequested: false,
    operationId: "note", expectedVersion: 1 }); });
  await choose(user, "Flint", "Make supporting builder");
  expect(preview().getByText(/Until you choose one, messages to the builder role wait and offered work is not accepted\. A message that still waits after two hours fails and is not sent/))
    .toBeVisible();
  await user.click(screen.getByRole("button", { name: "Keep as is" }));
  await choose(user, "Moss", "Make primary builder");
  expect(preview().getByText("1 waiting message for the builder role moves to Moss.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Make Moss primary builder" }));
  expect(await screen.findByText(/1 waiting message for the builder role now goes to Moss/)).toBeVisible();
});
