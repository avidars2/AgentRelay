import { expect, test } from "vitest";
import { phases, scenarios } from "../contracts";
import { fixture } from "../fixtures";
import { waiting } from "../shell/nav";
import { identityOpen, needsAttention } from "./attention";

const facts = { hold: null, activeRevision: null };

test("open work on hold or with an unsettled attempt needs attention, and closed work never does", () => {
  const unsettled = phases.filter(phase => needsAttention({ ...facts, phase, activeRevision: 1 }));
  expect(unsettled).toEqual(["correction", "cancelling", "uncertain"]);
  expect(phases.filter(phase => needsAttention({ ...facts, phase }))).toEqual([]);
  const held = phases.filter(phase => needsAttention({ ...facts, phase, hold: "blocked" }));
  expect(held).toEqual(phases.filter(phase => !["cancelled", "completed", "failed", "superseded"].includes(phase)));
});

test("the Tasks badge counts by the shared rule in every scenario", () => {
  for (const scenario of scenarios) {
    const view = fixture(scenario);
    expect(waiting(view, "Tasks")).toBe(view.tasks.filter(needsAttention).length);
  }
  // A task being stopped is one that the old badge left out.
  const view = fixture("Conflicting instructions");
  const stopping = view.tasks.find(task => task.phase === "cancelling")!;
  expect(waiting({ ...view, tasks: [stopping] }, "Tasks")).toBe(1);
});

test("the Machines badge counts an open warning also while the machine is paired and connected", () => {
  const view = fixture("Normal day");
  expect(waiting(view, "Machines")).toBe(0);
  const machine = view.machines.find(item => item.id === "mobile")!;
  machine.identityWarning = { fingerprint: "aaaa-bbbb-cccc", attempts: 1, firstAt: view.now, lastAt: view.now };
  expect(machine.trust).toBe("paired");
  expect(identityOpen(machine)).toBe(true);
  expect(waiting(view, "Machines")).toBe(1);
});
