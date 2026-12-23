import { expect, test } from "vitest";
import type { Agent, Intent, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import {
  describe, endsSoon, handoffCaution, handoffTargets, hierarchy, promotion, replacements, roleImpact, sessionGate,
  spread, takeoverGate, touched, transferable, type Branch
} from "./model";

const agent = (view: WorkspaceView, id: string) => view.agents.find(item => item.id === id)!;
const names = (branches: Branch[]): unknown[] =>
  branches.map(({ agent, reports }) => reports.length ? [agent.id, names(reports)] : agent.id);
const titles = (tasks: { id: string }[]) => tasks.map(task => task.id).sort();

test("the hierarchy follows reportsTo and shows every agent once", () => {
  const view = fixture("Normal day");
  expect(names(hierarchy(view))).toEqual(
    [["iris", [["rowan", ["sable", "moss"]], "flint", ["wren", ["heron"]]]]]);
});

test("a missing or circular reporting line still shows every agent once, at the top", () => {
  const view = fixture("Normal day");
  agent(view, "sable").reportsTo = "moss";
  agent(view, "moss").reportsTo = "sable";
  agent(view, "heron").reportsTo = "gone";
  agent(view, "flint").reportsTo = "flint";
  const top = hierarchy(view);
  const all = JSON.stringify(names(top));
  for (const { id } of view.agents) expect(all.split(`"${id}"`)).toHaveLength(2);
  expect(top.map(branch => branch.agent.id)).toEqual(["iris", "heron", "flint", "sable"]);
});

test("a role change keeps accepted work and names who loses the primary position", () => {
  const view = fixture("Normal day");
  const promote = roleImpact(view, agent(view, "moss"), "builder", true);
  expect(promote).toMatchObject({ unchanged: false, vacated: null });
  expect(promote.demoted?.id).toBe("flint");
  expect(titles(promote.kept)).toEqual(["load-stall"]);
  expect(titles(promote.demotedKeeps)).toEqual(["demo-1", "seam-merge"]);
  expect(titles(promote.offered)).toEqual(["export-guide"]);

  const demote = roleImpact(view, agent(view, "flint"), "builder", false);
  expect(demote).toMatchObject({ unchanged: false, demoted: null, vacated: "builder" });
  expect(titles(demote.kept)).toEqual(["demo-1", "seam-merge"]);

  const moved = roleImpact(view, agent(view, "iris"), "reviewer", false);
  expect(moved.vacated).toBe("orchestrator");
  expect(moved.directed.length).toBeGreaterThan(0);
  expect(moved.offered).toEqual([]);

  expect(roleImpact(view, agent(view, "flint"), "builder", true))
    .toMatchObject({ unchanged: true, demoted: null, vacated: null, offered: [] });
});

test("a replacement becomes primary only for a primary or when no primary is active", () => {
  const view = fixture("Normal day");
  const flint = agent(view, "flint");
  expect(promotion(view, "builder", "moss", flint)).toMatchObject({ becomesPrimary: true, demoted: flint });
  expect(promotion(view, "builder", "moss", agent(view, "sable")))
    .toMatchObject({ becomesPrimary: false, demoted: null, stays: flint });
  // The session of the primary reviewer has ended, so a new reviewer would step in.
  const night = fixture("Overnight");
  expect(promotion(night, "reviewer", null, null))
    .toMatchObject({ becomesPrimary: true, demoted: agent(night, "wren") });
  expect(promotion(view, "reviewer", null, null).becomesPrimary).toBe(false);
});

test("only agents with an active session of the same role can replace or take over", () => {
  const night = fixture("Overnight");
  expect(replacements(night, agent(night, "flint")).map(item => item.id)).toEqual(["moss"]);
  expect(sessionGate(night, agent(night, "sable"))).toMatchObject({ available: false });
  expect(takeoverGate(night, agent(night, "iris"))).toEqual(
    { available: false, reason: "Only a builder can take over a task." });
  const gone: Agent = { ...agent(night, "moss"), session: null };
  expect(sessionGate(night, gone)).toEqual({ available: false, reason: "Moss has no working session." });
  const task = night.tasks.find(item => item.id === "demo-1")!;
  expect(handoffTargets(night, task).map(item => item.id)).toEqual(["moss"]);
});

test("an orchestrator passes on what it directs and a builder what it owns", () => {
  const view = fixture("Normal day");
  expect(titles(transferable(view, agent(view, "flint")))).toEqual(["demo-1", "seam-merge"]);
  expect(transferable(view, agent(view, "rowan")).every(task => task.origin === "rowan")).toBe(true);
  expect(titles(transferable(view, agent(view, "rowan")))).toEqual(["launch-page", "site-publish"]);
});

test("a handoff caution names the reason the service is likely to give", () => {
  const view = fixture("Conflicting instructions");
  const task = (id: string) => view.tasks.find(item => item.id === id)!;
  expect(handoffCaution(view, task("demo-1"))).toMatch(/on hold/i);
  expect(handoffCaution(view, task("load-stall"))).toMatch(/still have effects/);
  expect(handoffCaution(view, task("launch-page"))).toBeNull();
  expect(handoffCaution({ ...view, frozen: true }, task("launch-page"))).toMatch(/frozen/);
});

test("an unanswered action names the agents and clients it may have changed", () => {
  const view = fixture("Normal day");
  const sent = (body: object) => ({ operationId: "o", expectedVersion: 1, ...body }) as Intent;
  const replace = sent({ kind: "replace", agentId: "flint", replacementId: "moss", evidence: "x", tasks: [], policyVersion: 9 });
  const handoff = sent({ kind: "handoff", taskId: "seam-merge", taskVersion: 3, target: "moss", evidence: "x" });
  const grant = sent({ kind: "grant", clientId: "client-aspen", name: "Aspen", role: "builder", tier: "B",
    confirmed: false, durationMs: 7_200_000, policyVersion: 9 });
  expect(touched(view, replace)).toEqual(["flint", "moss"]);
  expect(touched(view, handoff)).toEqual(["moss", "flint"]);
  expect(touched(view, grant)).toEqual(["client-aspen"]);
  expect(touched(view, sent({ kind: "freeze", enabled: true, policyVersion: 9 }))).toEqual([]);
  expect(describe(view, replace)).toBe("Replace Flint with Moss");
  expect(describe(view, handoff)).toBe("Hand “Merge the seam fix” to Moss");
  expect(describe(view, sent({ kind: "pause", agentId: "flint", paused: false, policyVersion: 9 }))).toBe("Resume Flint");
  expect(describe(view, sent({ kind: "role", agentId: "moss", role: "builder", primary: true, policyVersion: 9 })))
    .toBe("Make Moss primary builder");
  expect(describe(view, sent({ kind: "freeze", enabled: true, policyVersion: 9 }))).toBeNull();
});

test("agents without a reported machine are counted apart, never as no machine", () => {
  const view = fixture("Normal day");
  expect(spread(view)).toBe("7 agents on 3 machines");
  for (const id of ["flint", "heron", "moss", "rowan"]) agent(view, id).machine = null;
  expect(spread(view)).toBe("7 agents on 1 machine, machine not reported for 4");
  for (const item of view.agents) item.machine = null;
  expect(spread(view)).toBe("7 agents, machine not reported for 7");
  expect(spread({ ...view, agents: [] })).toBe("0 agents on 0 machines");
});

test("only a running session that is about to end counts as ending soon", () => {
  const view = fixture("Overnight");
  const iris = agent(view, "iris");
  expect(endsSoon(view, iris)).toBe(false);
  expect(endsSoon({ ...view, now: iris.session!.expires - 60_000 }, iris)).toBe(true);
  expect(endsSoon(view, agent(view, "sable"))).toBe(false);
  expect(endsSoon(view, { ...iris, session: null })).toBe(false);
});
