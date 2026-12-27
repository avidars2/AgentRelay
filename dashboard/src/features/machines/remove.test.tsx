// "Remove from the list": when it is offered, what stops it, what its dialog says and what it sends.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { Agent, TaskView, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { mostClosed, removal, removalBar } from "../../shared/removal";
import { plainSent, stricterSent } from "../../shared/remote-view";
import { AgentDetail } from "../agents";
import { closeSources, open } from "./harness.test-support";
import { Machines, MachineDetail } from "./index";
import { SessionList } from "./sessions";

afterEach(() => { cleanup(); closeSources(); });

const user = userEvent.setup();
const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
const label = "Remove Moss from the list";
const button = () => screen.getByRole("button", { name: label });
const dialog = () => screen.getByRole("dialog", { name: label });

// Moss is an old chat: its working session ended and it is not connected. Unless said
// otherwise it directs one open task that nobody owns.
function old(more: Partial<Agent> = {}, tasks: Partial<TaskView>[] = [{}], others: Partial<Agent> = {}) {
  const view = structuredClone(fixture("Normal day"));
  const task = view.tasks.find(item => item.phase === "running")!;
  Object.assign(agent(view, "moss"), { primary: false, state: "offline", session: { expires: view.now - 1, paused: false } }, more);
  Object.assign(agent(view, "flint"), others);
  view.tasks = tasks.map((item, index) => ({ ...task, id: `t${index}`, title: `Task ${index}`, version: index + 3, owner: null, origin: "moss",
    phase: "created", activeRevision: null, requires: [], ...item } as TaskView));
  view.approvals = [];
  return view;
}
const over = (view: WorkspaceView) => ({ session: { expires: view.now - 1, paused: false } });
const normal = fixture("Normal day");

test.each<[string, WorkspaceView, string]>([
  ["the place of a primary", old({ primary: true, role: "builder" }), removal.primary("builder")],
  ["a connected chat", old({ state: "expired" }), removal.connected],
  ["nothing that holds it", old({}, []), removal.none],
  ["more tasks than close at once", old({}, Array.from({ length: mostClosed + 1 }, () => ({}))), removal.many(mostClosed + 1)],
  ["a task that runs", old({}, [{}, { phase: "running", owner: "moss", activeRevision: 1 }]), removal.unsettled],
  ["a task with an unknown outcome", old({}, [{ phase: "uncertain", owner: "moss", activeRevision: 1 }]), removal.unsettled],
  ["a task of a chat that works", old({}, [{ owner: "flint", phase: "accepted" }]), removal.shared],
  ["a task from a chat that works", old({}, [{ owner: "moss", origin: "flint", phase: "accepted" }]), removal.shared]
])("%s keeps the button grey, and the reason is text on the page", async (_, view, reason) => {
  await open(view, <SessionList agents={[agent(view, "moss")]} />);
  expect(button()).toHaveAttribute("aria-disabled", "true");
  // Read without a hover or a focus.
  expect(screen.getByText(`Cannot be removed from the list now: ${reason}`)).toBeVisible();
  await user.click(button());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("while the working session runs there is no button, and Agents says what comes first", async () => {
  const view = old({ state: "offline", session: { expires: normal.now + 60_000, paused: false } });
  const { workspace } = await open(view, <><SessionList agents={[agent(view, "moss")]} /><AgentDetail /></>);
  act(() => workspace().select({ agent: "moss" }));
  expect(screen.queryByRole("button", { name: label })).toBeNull();
  expect(screen.getAllByText(`To remove it from the list: ${removal.runs(0)}`)).toHaveLength(1);
});

test("a working session without an end is never taken for one that is over", async () => {
  const session = { expires: null, paused: false };
  const view = old({ session });
  const { workspace } = await open(view, <><SessionList agents={[agent(view, "moss")]} /><AgentDetail /></>);
  act(() => workspace().select({ agent: "moss" }));
  expect(screen.queryByRole("button", { name: label })).toBeNull();
  expect(screen.getByText("To remove it from the list: It has a working session without an end. Revoke it first.")).toBeVisible();
  const reasons = screen.getAllByText(/It is on the list because/);
  expect(reasons.at(-1)).toHaveTextContent("It is on the list because it has a working session without an end and it directs 1 open task.");
  const bar = (next: WorkspaceView) => removalBar(next, agent(next, "moss"))?.[1];
  expect(bar(old({ session: { expires: null, paused: true } }))).toBe(removal.runs(null));
  // The other chat of a task counts as one that works, too.
  expect(bar(old({}, [{ owner: "flint", phase: "accepted" }], { session }))).toBe(removal.shared);
});

test("a chat whose partner is over as well can be removed, also after its access was revoked", () => {
  const bar = (view: WorkspaceView) => removalBar(view, agent(view, "moss"));
  expect(bar(old())).toBeNull();
  expect(bar(old({}, [{ owner: "flint", phase: "accepted" }], over(normal)))).toBeNull();
  expect(bar(old({ session: null, state: "expired" }))).toBeNull();
  expect(bar(old({}, Array.from({ length: mostClosed }, () => ({}))))).toBeNull();
  // At the same moment the service counts the working session as over.
  expect(bar(old({ session: { expires: normal.now, paused: false } }))).toBeNull();
});

test("the dialog names every task, what can never start, and the messages that fail, and sends just that", async () => {
  const view = old({ textsEnding: 2 }, [{ title: "Draw the legend" }, { title: "Test the legend", owner: "moss", phase: "accepted" },
    { title: "Print the map", origin: "iris", requires: ["t0"] }, { title: "Pack the box", origin: "iris" },
    { title: "Send the draft", owner: "moss", phase: "completed" }]);
  const { sent } = await open(view, <SessionList agents={[agent(view, "moss")]} />);
  await user.click(button());
  expect(dialog()).toHaveTextContent("2 open tasks close as replaced:");
  expect(within(within(dialog()).getByRole("list", { name: "Tasks that close" })).getAllByRole("listitem").map(item => item.textContent))
    .toEqual(["“Draw the legend”, which it directs", "“Test the legend”, which it owns"]);
  expect(dialog()).toHaveTextContent("1 other task can never start after this, because it requires one that closes: “Print the map”.");
  expect(dialog()).toHaveTextContent("2 messages that wait for it or from it fail.");
  expect(dialog()).toHaveTextContent("Its messages, its closed tasks and the history stay, with its name.");
  expect(dialog()).toHaveTextContent("If the chat connects again, it is a new client without a role or a task.");
  expect(dialog()).not.toHaveTextContent(/Pack the box|Send the draft/);
  await user.click(within(dialog()).getByRole("button", { name: "Remove from the list" }));
  expect(sent.at(-1)).toMatchObject({ kind: "remove", agentId: "moss", failing: 2, policyVersion: view.policyVersion,
    tasks: [{ taskId: "t0", taskVersion: 3 }, { taskId: "t1", taskVersion: 4 }] });
});

test("the dialog names the other chat of each task", async () => {
  const view = old({}, [{ title: "Draw the legend", owner: "flint", phase: "accepted" }, { title: "Test the legend", owner: "moss", origin: "flint", phase: "accepted" },
    { title: "Print the map", owner: "moss", origin: "reed", phase: "accepted" }], over(normal));
  view.past = [{ id: "reed", name: "Reed" }];
  await open(view, <SessionList agents={[agent(view, "moss")]} />);
  await user.click(button());
  expect(within(within(dialog()).getByRole("list", { name: "Tasks that close" })).getAllByRole("listitem").map(item => item.textContent))
    .toEqual(["“Draw the legend”, which it directs and Flint owns", "“Test the legend”, which it owns and Flint directs",
      "“Print the map”, which it owns and Reed (no longer listed) directs"]);
});

test("an old builder whose orchestrator works can also be replaced, and the page says so", async () => {
  const view = old({}, [{ owner: "moss", origin: "flint", phase: "accepted" }]);
  await open(view, <SessionList agents={[agent(view, "moss")]} />);
  expect(screen.getByText(/^Cannot be removed from the list now: Another chat/)).toHaveTextContent("Move or close that task first, or replace this agent.");
});

test("a chat of another computer is removed here only, and the dialog names that computer", async () => {
  const away = old({ kind: "remote", machine: "remote", session: null });
  await open(away, <SessionList agents={[agent(away, "moss")]} />);
  await user.click(button());
  expect(dialog()).toHaveTextContent("This removes it from the list here only, not on Design PC.");
  expect(dialog()).not.toHaveTextContent("After a new working session on");
  cleanup();
  // The own computer of the operator gives sessions to its chats here by itself.
  const mine = structuredClone(away);
  mine.machines.find(item => item.id === "remote")!.own = { here: true, there: true, counts: true, agreed: true };
  await open(mine, <SessionList agents={[agent(mine, "moss")]} />);
  await user.click(button());
  expect(dialog()).toHaveTextContent("it does not come back here, as long as this pairing lasts. After a new working session on Design PC it does.");
  cleanup();
  const here = old({ kind: "client", machine: "studio" });
  await open(here, <SessionList agents={[agent(here, "moss")]} />);
  await user.click(button());
  expect(dialog()).not.toHaveTextContent("here only");
});

test("what changed after the dialog opened is not removed unseen", async () => {
  const view = old({}, [{ title: "Draw the legend" }]);
  const { source, sent, answers } = await open(view, <SessionList agents={[agent(view, "moss")]} />);
  await user.click(button());
  const later = old({ textsEnding: 1 }, [{ title: "Draw the legend", version: 9 }, { title: "Test the legend" }]);
  later.version = view.version + 1;
  act(() => source.show(later));
  expect(dialog()).toHaveTextContent("1 open task closes as replaced:");
  answers.push({ status: "denied", code: "stale", message: removal.changed });
  await user.click(within(dialog()).getByRole("button", { name: "Remove from the list" }));
  // Exactly what was on the screen, so the service can see that it is old.
  expect(sent.at(-1)).toMatchObject({ failing: 0, tasks: [{ taskId: "t0", taskVersion: 3 }] });
  expect(within(dialog()).getByRole("alert")).toHaveTextContent(removal.changed);
  await user.click(within(dialog()).getByRole("button", { name: "Review the latest state" }));
  expect(dialog()).toHaveTextContent("2 open tasks close as replaced:");
  expect(dialog()).toHaveTextContent("1 message that waits for it or from it fails.");
});

test("the page of a remote browser says the same of a chat that cannot be removed as the one at the machine", async () => {
  for (const [local, bar] of [[old(), null], [old({ state: "expired" }), removal.connected], [old({ session: { expires: normal.now + 60_000, paused: false } }), removal.runs(0)]] as const) {
    const texts: string[] = [];
    for (const view of [local, plainSent.view(local), stricterSent.view(local)]) {
      await open(view, <SessionList agents={[agent(view, "moss")]} />);
      const button = screen.queryByRole("button", { name: label });
      expect(button?.getAttribute("aria-disabled") ?? null).toBe(bar && button ? "true" : null);
      expect(button === null).toBe(bar === removal.runs(0));
      texts.push(screen.getByRole("list").textContent!);
      cleanup();
    }
    // While it runs the row says neither, see above.
    if (bar !== removal.runs(0)) for (const words of ["It is on the list because", bar ?? ""]) expect(texts[0]).toContain(words);
    expect(new Set(texts).size).toBe(1);
  }
});

test("the preview wants a proof for a removal from a remote browser, whatever the page sends", async () => {
  const { source, workspace } = await open("Overnight", <Machines />, "full");
  const { version: expectedVersion, policyVersion } = workspace().view;
  expect(await source.submit({ operationId: "op-remove", expectedVersion, policyVersion, kind: "remove", agentId: "sable", failing: 0, tasks: [] }))
    .toMatchObject({ status: "denied", message: expect.stringMatching(/^This needs your passkey/) });
  expect(workspace().view.agents.map(item => item.id)).toContain("sable");
});

// Through the preview service, with the real buttons.
test("an old chat leaves the list, its task closes and its name stays", async () => {
  const { workspace, sent } = await open("Overnight", <Machines />);
  const revoke = async (name: string) => {
    await user.click(screen.getByRole("button", { name: `Revoke the working session of ${name}` }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke working session" }));
  };
  const remove = () => screen.getByRole("button", { name: "Remove Sable from the list" });
  act(() => workspace().select({ machine: "studio" }));
  expect(screen.getByText(`Cannot be removed from the list now: ${removal.primary("reviewer")}`)).toBeVisible();
  expect(remove()).toHaveAttribute("aria-disabled", "true");
  await revoke("Sable");
  // Rowan directs the task and still works.
  expect(screen.getByText(`Cannot be removed from the list now: ${removal.shared}`)).toBeVisible();
  act(() => workspace().select({ machine: "remote" }));
  await revoke("Rowan");
  act(() => workspace().select({ machine: "studio" }));
  await user.click(remove());
  expect(screen.getByRole("dialog")).toHaveTextContent("“Write the canyon launch page”, which it owns");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove from the list" }));
  expect(sent.at(-1)).toMatchObject({ kind: "remove", agentId: "sable" });
  expect(workspace().view.agents.map(item => item.id)).not.toContain("sable");
  expect(screen.queryByRole("button", { name: "Remove Sable from the list" })).toBeNull();
  expect(workspace().view.tasks.find(item => item.id === "launch-page")!.phase).toBe("superseded");
  expect(workspace().nameOf("sable")).toBe("Sable (no longer listed)");
});
