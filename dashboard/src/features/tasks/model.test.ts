import { expect, test } from "vitest";
import { scenarios, type IntentBody, type TaskView, type WorkspaceView } from "../../contracts";
import { fixture, seed } from "../../fixtures";
import { apply } from "../../preview/engine";
import type { TaskFilters } from "../../shared/workspace";
import {
  barrier, columnOf, filterOptions, filterTasks, handoffTargets, offered, offers, reconcileChoices,
  type TaskAction
} from "./model";

const none: TaskFilters = {
  search: "", agent: "", repository: "", machine: "", milestone: "", priority: "", layout: "board"
};
const ids = (view: WorkspaceView, filters: Partial<TaskFilters>) =>
  filterTasks(view, { ...none, ...filters }).map(task => task.id);
const evidence = "Checked in the test.";

// Every request that the dialogs can build for this action.
function requests(view: WorkspaceView, task: TaskView, action: TaskAction): IntentBody[] {
  const at = { taskId: task.id, taskVersion: task.version };
  switch (action) {
    case "deliver": case "cancel": case "interrupt": return [{ kind: action, ...at }];
    case "correct": return [{ kind: action, instruction: "Do it another way.", ...at }];
    case "verify": case "resolve": return [{ kind: action, evidence, ...at }];
    case "reconcile": return reconcileChoices(task, "The owner").map(choice =>
      ({ kind: action, evidence, outcome: choice.outcome, ...at }));
    case "handoff": return handoffTargets(view, task).map(agent => ({ kind: action, target: agent.id, evidence, ...at }));
    case "retire": return (["failed", "superseded"] as const).map(outcome => ({ kind: action, outcome, evidence, ...at }));
  }
}

test("the synthetic service accepts every offered action and refuses every one that explains itself", () => {
  let sent = 0;
  const seen = new Set<TaskAction>();
  for (const scenario of scenarios) {
    const state = seed(scenario);
    for (const task of state.view.tasks) {
      for (const action of offered(task)) {
        const expected = barrier(state.view, task, action) === null ? "confirmed" : "denied";
        for (const body of requests(state.view, task, action)) {
          const { outcome } = apply(state, { ...body, operationId: `op-${sent++}`, expectedVersion: state.view.version });
          expect([scenario, task.id, body, outcome.status]).toEqual([scenario, task.id, body, expected]);
          seen.add(action);
        }
      }
    }
  }
  expect([...seen].sort()).toEqual(
    ["cancel", "correct", "deliver", "handoff", "interrupt", "reconcile", "resolve", "retire", "verify"]);
});

test("a frozen workspace explains why nothing can be sent or handed over", () => {
  const start = seed("Normal day");
  const { state } = apply(start, { kind: "freeze", enabled: true, policyVersion: start.view.policyVersion,
    operationId: "freeze", expectedVersion: start.view.version });
  let checked = 0;
  for (const task of state.view.tasks) {
    for (const action of offered(task).filter(item => item === "deliver" || item === "handoff")) {
      expect(barrier(state.view, task, action)).toMatch(/frozen/);
      for (const body of requests(state.view, task, action)) {
        const { outcome } = apply(state, { ...body, operationId: `op-${checked++}`, expectedVersion: state.view.version });
        expect(outcome).toMatchObject({ status: "denied", code: "frozen" });
      }
    }
  }
  expect(checked).toBeGreaterThan(3);
});

test("closed tasks offer nothing, and an unknown outcome offers no way around reconciliation", () => {
  for (const scenario of scenarios) {
    for (const task of fixture(scenario).tasks) {
      if (columnOf(task) === "closed") expect(offered(task)).toEqual([]);
      if (task.phase === "uncertain" || task.hold === "partial") {
        expect(offered(task)[0]).toBe("reconcile");
        expect(offered(task)).not.toEqual(expect.arrayContaining(["correct"]));
        expect(offered(task)).not.toEqual(expect.arrayContaining(["handoff"]));
        expect(offered(task)).not.toEqual(expect.arrayContaining(["retire"]));
        expect(offered(task)).not.toEqual(expect.arrayContaining(["deliver"]));
      }
    }
  }
});

test("a held task that is closed offers nothing, whichever offered action closed it", () => {
  let held = 0;
  for (const scenario of scenarios) {
    const state = seed(scenario);
    for (const task of state.view.tasks) {
      for (const action of offered(task)) {
        for (const body of requests(state.view, task, action)) {
          const next = apply(state, { ...body, operationId: "close", expectedVersion: state.view.version }).state;
          const after = next.view.tasks.find(item => item.id === task.id)!;
          if (columnOf(after) !== "closed") continue;
          if (after.hold) held++;
          expect([scenario, task.id, body.kind, offered(after)]).toEqual([scenario, task.id, body.kind, []]);
        }
      }
    }
  }
  expect(held).toBeGreaterThan(5);
});

test("a hold removes what the service would refuse and leads with resolving it", () => {
  const view = fixture("Build failure");
  const blocked = view.tasks.find(task => task.id === "playtest-upload")!;
  expect(blocked).toMatchObject({ phase: "created", hold: "blocked" });
  expect(offered(blocked)).toEqual(["resolve", "correct", "cancel", "retire"]);
  expect(columnOf(blocked)).toBe("attention");
  // A changed task whose earlier revision is still active waits for the operator, not the owner.
  const changed = view.tasks.find(task => task.id === "seam-fix")!;
  expect(changed).toMatchObject({ phase: "correction", revision: 2, activeRevision: 1 });
  expect(offered(changed)).toEqual(["reconcile", "correct", "cancel"]);
  expect(columnOf(changed)).toBe("attention");
  expect(reconcileChoices(changed, "Flint").map(choice => choice.outcome)).toEqual(["no_effect", "partial", "stopped"]);
});

test("an unavailable capability wins over a local reason and keeps its own words", () => {
  const view = fixture("Approvals pending");
  const waiting = view.tasks.find(task => task.pending === "assignment_approval")!;
  const open = offers(view, waiting, () => ({ available: true }));
  expect(open.find(offer => offer.action === "deliver")!.gate)
    .toEqual({ available: false, reason: "Approve the assignment first. It waits in Approvals." });
  const closed = offers(view, waiting, () => ({ available: false, reason: "Not connected." }));
  expect(closed.every(offer => !offer.gate.available && offer.gate.reason === "Not connected.")).toBe(true);
});

test("filters combine, and the agent filter matches owner or directing agent", () => {
  const view = fixture("Normal day");
  expect(ids(view, {})).toHaveLength(view.tasks.length);
  expect(ids(view, { repository: "website" }).sort()).toEqual(["launch-page", "press-kit", "site-publish"]);
  expect(ids(view, { repository: "website", priority: "1" })).toEqual(["site-publish"]);
  expect(ids(view, { milestone: "Canyon playtest", machine: "remote" })).toEqual(["load-stall"]);
  expect(ids(view, { agent: "moss" })).toEqual(["load-stall"]);
  expect(ids(view, { agent: "rowan" }).sort()).toEqual(["launch-page", "press-kit", "site-publish"]);
  expect(ids(view, { search: "  SEAM  flint " }).sort()).toEqual(["seam-fix", "seam-merge"]);
  expect(ids(view, { search: "nothing like this" })).toEqual([]);
});

test("open tasks come first, then priority, then the latest change", () => {
  const list = filterTasks(fixture("Normal day"), none);
  const firstClosed = list.findIndex(task => columnOf(task) === "closed");
  expect(list.slice(firstClosed).every(task => columnOf(task) === "closed")).toBe(true);
  const open = list.slice(0, firstClosed);
  expect(open.map(task => task.priority ?? 4)).toEqual(open.map(task => task.priority ?? 4).sort());
});

test("a chosen filter value that left the view stays listed", () => {
  const view = fixture("Normal day");
  const options = filterOptions(view, { ...none, repository: "old-repo", agent: "gone" });
  expect(options.repository.at(-1)).toEqual({ value: "old-repo", label: "old-repo (not in this view)" });
  expect(options.agent.at(-1)!.value).toBe("gone");
  expect(options.machine.map(item => item.label)).toEqual(["Build laptop", "Design PC", "Studio Mac"]);
  expect(filterOptions(view, none).milestone.map(item => item.value)).toEqual(["Canyon playtest", "Website refresh"]);
});
