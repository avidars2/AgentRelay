// Tasks between two computers of the operator, as the page shows them (#64).
import "@testing-library/jest-dom/vitest";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { IntentBody } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { apply } from "../../preview/engine";
import { setConnected } from "../../preview/people";
import type { State } from "../../preview/types";
import { filesApart, noTasks, notReady, ownerChecks } from "../../shared/elsewhere";
import { closeSources, open } from "../machines/harness.test-support";
import { MachineDetail, SessionList } from "../machines";
import { TaskDetail } from "../tasks/detail";
import { sections } from "./index";
import { handoffTargets, handoffTasks, moveCaution, replacements } from "./model";

afterEach(() => { cleanup(); closeSources(); location.hash = ""; });
const Agents = sections!.Agents!;
const own = "Your own computers";
const dialog = () => within(screen.getByRole("dialog"));
let operation = 0;
const run = (state: State, body: IntentBody) =>
  apply(state, { operationId: `own-task-${++operation}`, expectedVersion: state.view.version, ...body });
function done(state: State, body: IntentBody) {
  const result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "confirmed" });
  return result.state;
}
const agent = (state: State, id: string) => state.view.agents.find(item => item.id === id)!;
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
// Linden is a builder on the Design PC. Its computer counts once it is marked here too.
const marked = () => done(seed(own), { kind: "device", machineId: "remote", action: "own", fingerprint: "2fa9-88c0-5b13" });
const give = (state: State): IntentBody => {
  const task = state.view.tasks.find(item => item.id === "compass-icons")!;
  return { kind: "handoff", taskId: task.id, taskVersion: task.version, target: "linden", evidence: "Read the notes" };
};

test("a builder of an own computer gets a task and the primary place, and a lost link stops both", () => {
  const start = marked();
  const held = done(start, give(start));
  expect(held.view.tasks.find(item => item.id === "compass-icons")).toMatchObject({ owner: "linden", phase: "correction" });
  expect(agent(done(start, { kind: "role", agentId: "linden", role: "builder", primary: true, ...rules(start) }), "linden").primary).toBe(true);
  const away = structuredClone(start);
  setConnected(away, "remote", false);
  for (const body of [give(away), { kind: "role", agentId: "linden", role: "builder", primary: true, ...rules(away) } as const]) {
    expect(run(away, body).outcome).toMatchObject({ status: "denied", code: "unavailable", message: notReady("Design PC") });
  }
  // The task goes nowhere by itself, and without the mark nothing is given.
  const over = done(held, { kind: "device", machineId: "remote", action: "disown", fingerprint: null });
  expect(over.view.tasks.find(item => item.id === "compass-icons")!.owner).toBe("linden");
  expect(agent(over, "linden").session).toBeNull();
});

test("research and documentation go to no builder of another computer, and the page says why", async () => {
  const state = marked();
  const guide = state.view.tasks.find(item => item.id === "launch-page")!;
  expect(run(state, { kind: "handoff", taskId: guide.id, taskVersion: guide.version, target: "linden", evidence: "Read the notes" }).outcome)
    .toMatchObject({ status: "denied", code: "forbidden", message: ownerChecks });
  const linden = agent(state, "linden");
  expect(handoffTargets(state.view, guide)).not.toContain(linden);
  expect(handoffTasks(state.view, linden).map(item => item.work)).not.toContain("documentation");
  expect(handoffTasks(state.view, linden).map(item => item.id)).toContain("compass-icons");
  expect(moveCaution(state.view, guide, linden)).toBe(ownerChecks);
  // One that is offered while such a builder is primary.
  const { view } = done(state, { kind: "role", agentId: "linden", role: "builder", primary: true, ...rules(state) });
  Object.assign(view.tasks.find(item => item.id === "launch-page")!, { owner: null, phase: "delivered" });
  location.hash = "#task=launch-page";
  const { workspace } = await open(view, <TaskDetail />);
  workspace().select({ task: "launch-page" });
  expect(await screen.findByText("The primary builder cannot take it.")).toBeVisible();
});

test("the page names the computer of the owner and says that files are reserved on each computer alone", async () => {
  const state = marked();
  const { view } = done(state, give(state));
  location.hash = "#task=compass-icons";
  const { workspace } = await open(view, <><TaskDetail /><SessionList agents={[view.agents.find(item => item.id === "linden")!]} /></>);
  expect(workspace().ownerOf("linden")).toBe("Linden on Design PC");
  expect(workspace().ownerOf("sable")).toBe("Sable");
  workspace().select({ task: "compass-icons" });
  const detail = within(await screen.findByRole("region", { name: /^Task: / }));
  expect(detail.getByRole("button", { name: "Linden on Design PC" })).toBeVisible();
  expect(detail.getByText(filesApart("Design PC"))).toBeVisible();
  expect(screen.getByText(/As a builder it can take tasks of this computer while the two are connected/)).toBeVisible();
});

test("the handover and the primary place say what crosses before they are confirmed", async () => {
  const user = userEvent.setup();
  const { sent } = await open(marked().view, <Agents />);
  await user.click(screen.getAllByRole("button", { name: /^Linden/ })[0]!);
  const linden = () => within(screen.getByRole("region", { name: "Details of Linden" }));
  await user.click(linden().getByRole("button", { name: "Hand a task to Linden" }));
  const list = dialog().getByLabelText<HTMLSelectElement>(/^Task/);
  await user.selectOptions(list, list.options[1]!.value);
  expect(dialog().getByText(/Linden works on Design PC\. No files go to Design PC with a task/)).toBeVisible();
  await user.keyboard("{Escape}");
  await user.click(linden().getByRole("button", { name: "Pause Linden" }));
  expect(dialog().getByText(/It cannot report either, because it is on another computer/)).toBeVisible();
  await user.keyboard("{Escape}");
  await user.click(linden().getByRole("button", { name: "Make primary builder" }));
  expect(dialog().getByText(/While Design PC is not connected they wait/)).toBeVisible();
  expect(dialog().getByText(/Messages that agents write to the role builder go to this chat on Design PC/)).toBeVisible();
  await user.click(dialog().getByRole("button", { name: "Make Linden primary builder" }));
  expect(sent[0]).toMatchObject({ kind: "role", agentId: "linden", role: "builder", primary: true });
});

test("the home of a chat shows that it works for another computer", async () => {
  const user = userEvent.setup();
  await open(own, <Agents />);
  expect(screen.getAllByText("Works for your other computer").length).toBeGreaterThan(0);
  await user.click(screen.getAllByRole("button", { name: /^Flint/ })[0]!);
  const flint = within(screen.getByRole("region", { name: "Details of Flint" }));
  expect(flint.getByText("It owns 2 open tasks of Build laptop, 1 of them running. It is the primary builder there.")).toBeVisible();
  expect(flint.getByText(/Approve, check and move them there/)).toBeVisible();
  // Known only while the other computer says it.
  const away = seed(own);
  setConnected(away, "mobile", false);
  expect(agent(away, "flint").worksAt).toBeUndefined();
});

test("a pause says that a chat of this computer reports on tasks here alone, once there is another own computer", async () => {
  const paused = (state: State, id: string) => done(state, { kind: "pause", agentId: id, paused: true, ...rules(state) });
  const note = async (state: State, id: string) => {
    await open(state.view, <SessionList agents={[agent(state, id)]} />);
    const text = document.querySelector(".session-note")!.textContent;
    cleanup();
    return text;
  };
  const alone = "It can still report on tasks of this computer, but not on tasks of another computer of yours before you resume it.";
  const both = `It takes no new work. ${alone}`;
  const flint = paused(seed(own), "flint");
  expect(await note(flint, "flint")).toContain(both);
  // The view does not say what it has there while that computer is away. The words stay true.
  setConnected(flint, "mobile", false);
  expect(await note(flint, "flint")).toContain(both);
  expect(await note(paused(marked(), "linden"), "linden")).toContain("It takes no new work, and it cannot report before you resume it.");
  expect(await note(paused(seed("Normal day"), "flint"), "flint")).toContain("It takes no new work. It can still report. ");

  // The same before he confirms, in the details and in the answer of the preview.
  const user = userEvent.setup();
  for (const [scenario, before, after, answer] of [
    [own, `Flint takes no new work. ${alone}`, `You paused it. ${both}`, `Paused Flint. ${both}`],
    ["Normal day", "Flint takes no new work. It can still report on the work it has.", "You paused it. It takes no new work but can still report.",
      "Paused Flint. It takes no new work, but it can report."]
  ] as const) {
    await open(scenario, <Agents />);
    await user.click(screen.getAllByRole("button", { name: /^Flint/ })[0]!);
    const details = within(screen.getByRole("region", { name: "Details of Flint" }));
    await user.click(details.getByRole("button", { name: "Pause Flint" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(before);
    await user.click(dialog().getByRole("button", { name: "Pause Flint" }));
    expect(await details.findByText(after)).toBeVisible();
    const state = seed(scenario);
    expect(run(state, { kind: "pause", agentId: "flint", paused: true, ...rules(state) }).outcome).toMatchObject({ status: "confirmed", summary: answer });
    cleanup();
  }
});

test("the mark names the risk with tasks, and its removal names what happens to them", async () => {
  const user = userEvent.setup();
  await open(own, <MachineDetail machineId="remote" />);
  await user.click(screen.getByRole("button", { name: "Mark Design PC as my own computer" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/report results that are not true/);
  expect(screen.getByRole("dialog")).toHaveTextContent(filesApart("Design PC"));
  cleanup();
  const state = marked();
  await open(done(state, give(state)).view, <MachineDetail machineId="remote" />);
  await user.click(screen.getByRole("button", { name: "Remove the mark of Design PC as my own computer" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/1 open task stays assigned until you move it/);
});

test("a chat of another computer takes over no directing, and none without the marks takes a task", () => {
  const state = marked();
  const linden = agent(state, "linden");
  linden.role = "orchestrator";
  expect(replacements(state.view, agent(state, "iris"))).not.toContain(linden);
  const paired = fixture("Paired computers");
  const heron = paired.agents.find(item => item.id === "heron")!;
  heron.role = "builder";
  expect(replacements(paired, paired.agents.find(item => item.id === "flint")!)).not.toContain(heron);
  expect(noTasks).toBe("Tasks do not go to a chat on another computer.");
});
