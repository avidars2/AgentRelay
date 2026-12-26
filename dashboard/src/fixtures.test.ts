import { expect, test } from "vitest";
import { phases, scenarios, type Scenario, type WorkspaceView } from "./contracts";
import { fixture, seed } from "./fixtures";
import { step } from "./preview/engine";

const all = scenarios.map(scenario => fixture(scenario));
const states = <T>(pick: (view: WorkspaceView) => T[]) => new Set(all.flatMap(pick));

test("preview seeds are isolated and retain valid references", () => {
  for (const scenario of scenarios) {
    const state = fixture(scenario);
    expect(state.mode).toBe("preview");
    const agents = new Set(state.agents.map(agent => agent.id));
    const machines = new Set(state.machines.map(machine => machine.id));
    const tasks = new Map(state.tasks.map(task => [task.id, task]));
    const messages = new Set(state.messages.map(message => message.id));
    const people = new Set([...agents, "operator"]);
    for (const agent of state.agents) {
      expect(machines).toContain(agent.machine);
      if (agent.reportsTo) expect(agents).toContain(agent.reportsTo);
    }
    for (const client of state.clients) expect(machines).toContain(client.machine);
    for (const task of state.tasks) {
      if (task.owner) expect(agents).toContain(task.owner);
      expect(agents).toContain(task.origin);
      for (const id of task.requires) expect(tasks.has(id)).toBe(true);
      expect(task.changedAt).toBeLessThanOrEqual(state.now);
    }
    for (const approval of state.approvals) {
      expect(tasks.get(approval.taskId)).toMatchObject({ version: approval.taskVersion, revision: approval.revision });
      expect(agents).toContain(approval.requester);
    }
    for (const message of state.messages) {
      expect(people).toContain(message.sender);
      if (message.taskId) expect(tasks.has(message.taskId)).toBe(true);
      if (message.replyTo) expect(messages).toContain(message.replyTo);
      if (message.to.kind === "role") expect(message.deliveries).toHaveLength(1);
      for (const delivery of message.deliveries) expect(agents).toContain(delivery.agent);
    }
    state.tasks.splice(0);
    state.agents[0]!.name = "Changed";
    expect(fixture(scenario).tasks.length).toBeGreaterThan(0);
    expect(fixture(scenario).agents[0]!.name).toBe("Iris");
  }
});

test("each seed is a full workspace that stays still until somebody acts", () => {
  for (const scenario of scenarios) {
    const state = seed(scenario);
    const { view, history } = state;
    expect(history.length).toBeGreaterThanOrEqual(30);
    expect(history.length).toBeLessThanOrEqual(60);
    expect(new Set(history.map(entry => entry.id)).size).toBe(history.length);
    expect(history.map(entry => entry.at)).toEqual(history.map(entry => entry.at).toSorted((a, b) => a - b));
    expect(view.tasks.length).toBeGreaterThanOrEqual(10);
    expect(view.tasks.length).toBeLessThanOrEqual(14);
    expect(view.tasks.filter(task => task.activeRevision !== null).length).toBeLessThanOrEqual(3);
    expect(view.agents).toHaveLength(7);
    expect(view.clients).toHaveLength(1);
    expect(view.machines.filter(machine => machine.trust === "paired")).toHaveLength(3);
    for (const role of ["orchestrator", "builder", "reviewer"]) {
      const members = view.agents.filter(agent => agent.role === role);
      expect(members.filter(agent => agent.primary)).toHaveLength(1);
      expect(members.length).toBeGreaterThan(1);
    }
    expect(view.routes.length).toBeGreaterThan(0);
    expect(step(state)).toBeNull();
    const title = (id: string | null) => view.tasks.find(task => task.id === id)!.title;
    for (const entry of history.filter(item => item.category === "task")) expect(entry.summary).toContain(title(entry.taskId));
    for (const approval of view.approvals) expect(approval.action).toContain(title(approval.taskId));
  }
});

test("the canyon package tells the story of each scenario", () => {
  const expected: Record<Scenario, object> = {
    "Normal day": { phase: "running", progress: 62 },
    "Overnight": { phase: "verification" },
    "Build failure": { phase: "failed", evidence: expect.stringContaining("memory") },
    "Quota exhausted": { phase: "accepted", hold: "blocked", evidence: expect.stringContaining("quota") },
    "Laptop offline": { phase: "uncertain", progress: null },
    "Approvals pending": { phase: "accepted", pending: "work_approval" },
    "Conflicting instructions": { hold: "conflict", alternative: expect.stringContaining("full quality") },
    "Completed": { phase: "completed", progress: 100 },
    "Joined chats": { phase: "running", progress: 62 },
    "Paired computers": { phase: "running", progress: 62 },
    "Your own computers": { phase: "running", progress: 62 },
    "Files on the way": { phase: "running", progress: 62 }
  };
  for (const scenario of scenarios) {
    expect(fixture(scenario).tasks.find(task => task.id === "demo-1"))
      .toMatchObject({ title: "Package the canyon map", owner: "flint", ...expected[scenario] });
  }
  expect(fixture("Build failure").tasks.filter(task => task.hold === "blocked").length).toBeGreaterThan(1);
  expect(new Set(fixture("Approvals pending").approvals.map(item => item.kind)).size).toBe(3);
  expect(fixture("Completed").tasks.every(task => ["completed", "cancelled", "superseded"].includes(task.phase))).toBe(true);
});

test("together the scenarios show every state", () => {
  expect(states(view => view.tasks.map(task => task.phase))).toEqual(new Set(phases));
  expect(states(view => view.tasks.map(task => task.hold))).toEqual(new Set([null, "conflict", "blocked", "partial"]));
  // "busy externally" and "unresponsive" need a client that reports them. No seed claims that.
  expect(states(view => view.agents.map(agent => agent.state))).toEqual(
    new Set(["waiting", "working", "offline", "usage limited", "paused", "expired", "unknown"]));
  expect(states(view => view.messages.map(message => message.kind))).toEqual(
    new Set(["instruction", "message", "coordination", "correction"]));
  expect(states(view => view.messages.flatMap(message => message.deliveries.map(item => item.state)))).toEqual(
    new Set(["queued", "delivered", "acknowledged", "accepted", "failed", "unsupported", "unknown"]));
  expect(states(view => view.machines.map(machine => machine.trust))).toEqual(
    new Set(["unpaired", "paired", "changed", "revoked"]));
  expect(states(view => view.tasks.map(task => task.repository)).size).toBe(3);
});
