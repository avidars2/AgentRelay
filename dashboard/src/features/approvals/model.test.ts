import { expect, test } from "vitest";
import { scenarios, workKinds } from "../../contracts";
import { fixture } from "../../fixtures";
import { needsApproval } from "../../preview/rules";
import { asks, matrix, shownApproval, splitWork, tiers, waitingApprovals } from "./model";

test("the tier guide says what the service rules say", () => {
  for (const tier of tiers) {
    for (const work of workKinds) expect([tier, work, asks(tier, work)]).toEqual([tier, work, needsApproval(tier, work)]);
  }
  expect(matrix.flatMap(row => row.work).sort()).toEqual([...workKinds].sort());
  for (const row of matrix) {
    for (const tier of tiers) expect(new Set(row.work.map(work => asks(tier, work))).size).toBe(1);
  }
});

test("every open task is either in flight or held back, never both", () => {
  for (const scenario of scenarios) {
    const view = fixture(scenario);
    const { inFlight, held } = splitWork(view);
    const closed = ["completed", "cancelled", "failed", "superseded"];
    expect([...inFlight, ...held].map(task => task.id).sort())
      .toEqual(view.tasks.filter(task => !closed.includes(task.phase)).map(task => task.id).sort());
    expect(inFlight.every(task => task.activeRevision !== null)).toBe(true);
    expect(held.every(task => task.activeRevision === null)).toBe(true);
  }
  const names = (scenario: "Normal day" | "Conflicting instructions") =>
    splitWork(fixture(scenario)).inFlight.map(task => task.id).sort();
  expect(names("Normal day")).toEqual(["canyon-lights", "demo-1", "load-stall"]);
  expect(names("Conflicting instructions")).toEqual(["canyon-lights", "load-stall"]);
});

test("a request is followed through a change of its task, but a decided one is gone", () => {
  const view = fixture("Approvals pending");
  const [first] = waitingApprovals(view);
  expect(first!.taskId).toBe("press-kit");
  expect(shownApproval(view, null, null)).toBe(first);
  const build = view.approvals.find(item => item.taskId === "demo-1")!;
  expect(shownApproval(view, build.id, null)).toBe(build);
  const changed = { ...view, approvals: view.approvals.map(item => item === build ? { ...build, id: "new", taskVersion: 4 } : item) };
  expect(shownApproval(changed, build.id, null)).toBe("gone");
  expect(shownApproval(changed, build.id, { ...build, changed: false })).toMatchObject({ id: "new", taskVersion: 4 });
  const decided = { ...view, approvals: view.approvals.filter(item => item !== build) };
  expect(shownApproval(decided, build.id, { ...build, changed: false })).toBe("gone");
  expect(shownApproval({ ...view, approvals: [] }, null, null)).toBeNull();
});
