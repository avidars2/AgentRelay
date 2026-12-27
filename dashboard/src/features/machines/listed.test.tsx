// Why a chat is on the list, and what it is called after it left.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { Agent, TaskView, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import { AgentDetail } from "../agents";
import { closeSources, open } from "./harness.test-support";
import { MachineDetail } from "./index";
import { EndedWork } from "./sessions";
import { whyListed } from "./status";

afterEach(() => { cleanup(); closeSources(); });

const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
// One chat with an ended working session and only the tasks given.
function old(more: Partial<Agent> = {}, tasks: Partial<TaskView>[] = []) {
  const view = structuredClone(fixture("Normal day"));
  const task = view.tasks.find(item => item.phase === "running")!;
  Object.assign(agent(view, "moss"), { primary: false, state: "offline", session: { expires: view.now - 1, paused: false } }, more);
  view.tasks = tasks.map((item, index) => ({ ...task, id: `t${index}`, owner: "flint", origin: "ridge", phase: "accepted", ...item } as TaskView));
  view.approvals = [];
  return view;
}
const why = (view: WorkspaceView) => whyListed(view, agent(view, "moss"));

test("every reason that keeps a chat on the list is named, and only those", () => {
  expect(why(old())).toBeNull();
  expect(why(old({}, [{ owner: "moss", phase: "completed" }]))).toBeNull();
  expect(why(old({}, [{ owner: "moss" }, { owner: "moss" }]))).toBe("It is on the list because it owns 2 open tasks.");
  expect(why(old({}, [{ origin: "moss" }]))).toBe("It is on the list because it directs 1 open task.");
  expect(why(old({ primary: true, role: "builder" }))).toBe("It is on the list because it holds the place of primary builder.");
  // Its session is over and it is still connected.
  expect(why(old({ state: "expired" }))).toBe("It is on the list because it is connected now.");
  // A revoked chat has no connection of its own.
  expect(why(old({ state: "expired", session: null }, [{ owner: "moss" }]))).toBe("It is on the list because it owns 1 open task.");
  const running = old({ state: "waiting" }, [{ owner: "moss", origin: "moss" }]);
  agent(running, "moss").session!.expires = running.now + 1_000;
  expect(why(running)).toBe("It is on the list because its working session still runs, it is connected now, it owns 1 open task and it directs 1 open task.");
});

test("Machines and Agents say what holds an old chat, also when it only directs work", async () => {
  const view = old({}, [{ origin: "moss" }, { origin: "moss" }]);
  view.machines = view.machines.map(item => ({ ...item, connected: true }));
  const { workspace } = await open(view, <><MachineDetail machineId={agent(view, "moss").machine!} /><AgentDetail /></>);
  act(() => workspace().select({ agent: "moss" }));
  const row = () => screen.getAllByRole("listitem").find(item => item.dataset.agent === "moss");
  expect(row()).toHaveTextContent("It owns no open task. It is on the list because it directs 2 open tasks.");
  expect(screen.getByText("Why it is listed").parentElement).toHaveTextContent("It is on the list because it directs 2 open tasks.");
});

test("the dialog that revokes a chat counts the tasks that it directs", async () => {
  const view = old({}, [{ origin: "moss" }, { owner: "moss", origin: "moss" }]);
  await open(view, <ul><EndedWork seen={view} agents={[agent(view, "moss")]} /></ul>);
  expect(screen.getByText(/stays assigned/)).toHaveTextContent("1 open task stays assigned until you move it.");
  expect(screen.getByText(/stays directed/)).toHaveTextContent("1 open task stays directed by it until you move it.");
});

test("a chat that left keeps its name, says that it left, and never reads as the operator", async () => {
  const view = old();
  view.past = [{ id: "gone", name: "Reed" }, { id: "false", name: "Operator" }];
  const { workspace } = await open(view, null);
  const { nameOf, ownerOf } = workspace();
  expect([nameOf("gone"), ownerOf("gone")]).toEqual(Array(2).fill("Reed (no longer listed)"));
  expect([nameOf("false"), ownerOf("false")]).toEqual(Array(2).fill("Agent “Operator” (no longer listed)"));
  expect(nameOf("operator")).toBe("You");
  // Nothing is known of this one.
  expect(nameOf("other")).toBe("other");
});

test("the words for a chat that left cannot be borrowed, and one of another computer is told apart as an owner", async () => {
  const view = old({ name: "Reed (no longer listed)" });
  view.past = [{ id: "gone", name: "Reed", machine: "remote" }, { id: "double", name: "Reed (No longer listed)" }, { id: "lost", name: "Reed", machine: "unknown" }];
  const { workspace } = await open(view, null);
  const { nameOf, ownerOf } = workspace();
  expect(nameOf("moss")).toBe("Agent “Reed (no longer listed)”");
  expect(nameOf("double")).toBe("Agent “Reed (No longer listed)” (no longer listed)");
  expect([nameOf("gone"), ownerOf("gone")]).toEqual(["Reed (no longer listed)", "Reed on Design PC (no longer listed)"]);
  expect(ownerOf("lost")).toBe("Reed (no longer listed)");
});
