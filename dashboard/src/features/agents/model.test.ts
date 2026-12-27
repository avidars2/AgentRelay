import { expect, test } from "vitest";
import type { Agent, Intent, WorkspaceView } from "../../contracts";
import { fixture } from "../../fixtures";
import {
  describe, endsSoon, handoffCaution, handoffTargets, hierarchy, mayLead, moveCaution, promotion, replacements, roleImpact,
  sessionGate, spread, startPosition, takeoverGate, touched, transferable, type Branch
} from "./model";
import { handoffTargets as taskTargets } from "../tasks/model";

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

test("a replacement becomes primary only when it replaces the agent that holds the role", () => {
  const view = fixture("Normal day");
  const flint = agent(view, "flint");
  expect(promotion(view, "builder", flint)).toEqual({ becomesPrimary: true, stays: null });
  expect(promotion(view, "builder", agent(view, "sable"))).toEqual({ becomesPrimary: false, stays: flint });
  // An ended session still holds its role, for itself and against others.
  const night = fixture("Overnight");
  const wren = agent(night, "wren");
  expect(promotion(night, "reviewer", wren).becomesPrimary).toBe(true);
  expect(promotion(night, "reviewer", agent(night, "heron"))).toEqual({ becomesPrimary: false, stays: wren });
  // An empty position promotes nobody. Only a revoked agent may have left it.
  flint.primary = false;
  expect(promotion(view, "builder", agent(view, "sable"))).toEqual({ becomesPrimary: false, stays: null });
  flint.session = null;
  expect(promotion(view, "builder", flint)).toEqual({ becomesPrimary: "maybe", stays: null });
  agent(view, "sable").primary = true;
  expect(promotion(view, "builder", flint).becomesPrimary).toBe(false);
});

test("a new session becomes primary when no primary of its role has an active session", () => {
  const night = fixture("Overnight");
  expect(startPosition(night, "reviewer")).toEqual({ becomesPrimary: true, demoted: agent(night, "wren"), stays: null });
  const view = fixture("Normal day");
  expect(startPosition(view, "reviewer")).toEqual({ becomesPrimary: false, demoted: null, stays: agent(view, "wren") });
});

test("an agent that left its role can be replaced by whoever may take over its earlier tasks", () => {
  const view = fixture("Normal day");
  const iris = agent(view, "iris");
  Object.assign(iris, { role: "reviewer", primary: false });
  expect(replacements(view, iris).map(item => item.id)).toEqual(["rowan", "wren", "heron"]);
  expect(titles(transferable(view, iris, "orchestrator"))).toContain("save-review");
  expect(transferable(view, iris, "reviewer")).toEqual([]);
  // It owns nothing, so no builder can take anything over.
  expect(transferable(view, iris, "builder")).toEqual([]);
});

test("a task that the replacement cannot take over says why", () => {
  const view = fixture("Normal day");
  const seam = view.tasks.find(item => item.id === "seam-merge")!;
  const flint = agent(view, "flint");
  expect(moveCaution(view, seam, agent(view, "moss"))).toBeNull();
  expect(moveCaution(view, seam, { ...flint, role: "orchestrator" })).toBe("Flint owns this task, so it cannot direct it.");
  expect(moveCaution(view, seam, { ...agent(view, "iris"), role: "builder" })).toBe("Iris directs this task, so it cannot own it.");
  // Directing changes hands also while work is frozen or still has effects.
  const running = view.tasks.find(item => item.id === "demo-1")!;
  expect(moveCaution({ ...view, frozen: true }, running, agent(view, "rowan"))).toBeNull();
  expect(moveCaution(view, running, agent(view, "moss"))).toMatch(/still have effects/);
});

test("tier C does not follow an agent into another role", () => {
  const view = fixture("Normal day");
  const flint = { ...agent(view, "flint"), tier: "C" as const };
  expect(roleImpact(view, flint, "reviewer", true).lowered).toBe(true);
  expect(roleImpact(view, flint, "builder", false).lowered).toBe(false);
  expect(roleImpact(view, agent(view, "flint"), "reviewer", true).lowered).toBe(false);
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
  expect(endsSoon({ ...view, now: iris.session!.expires! - 60_000 }, iris)).toBe(true);
  expect(endsSoon(view, agent(view, "sable"))).toBe(false);
  expect(endsSoon(view, { ...iris, session: null })).toBe(false);
});

test("a chat on another computer takes no task, and leads only as reviewer", () => {
  const view = fixture("Paired computers");
  const heron = agent(view, "heron"), flint = agent(view, "flint"), iris = agent(view, "iris"), wren = agent(view, "wren");
  const ids = (items: Agent[]) => items.map(item => item.id);
  expect(ids(replacements(view, wren))).toContain("heron");
  heron.role = "builder";
  for (const task of view.tasks) {
    expect(ids(handoffTargets(view, task))).not.toContain("heron");
    expect(ids(taskTargets(view, task))).not.toContain("heron");
  }
  expect(takeoverGate(view, heron)).toMatchObject({ available: false, reason: expect.stringMatching(/^Tasks do not go/) });
  expect(ids(replacements(view, flint))).toEqual(["sable"]);
  heron.role = "orchestrator";
  expect(ids(replacements(view, iris))).toEqual(["rowan"]);
  expect((["orchestrator", "builder", "reviewer"] as const).map(role => mayLead(view, heron, role))).toEqual([false, false, true]);
  expect(mayLead(view, iris, "orchestrator")).toBe(true);
  // Also when nobody holds the role.
  flint.primary = false;
  expect(startPosition(view, "builder", true)).toEqual({ becomesPrimary: false, demoted: null, stays: null });
});

test("while nothing says whether an agent is a chat of another computer, it is offered no task and no such place", () => {
  const view = fixture("Paired computers");
  const heron = agent(view, "heron"), flint = agent(view, "flint");
  // After a crash of the service, before the Build laptop is linked again.
  delete heron.kind;
  Object.assign(heron, { role: "builder", claims: null, state: "offline", messaging: { available: true } });
  view.machines.find(item => item.id === "mobile")!.connected = false;
  const ids = (items: Agent[]) => items.map(item => item.id);
  for (const task of view.tasks) {
    expect(ids(handoffTargets(view, task))).not.toContain("heron");
    expect(ids(taskTargets(view, task))).not.toContain("heron");
  }
  expect(takeoverGate(view, heron)).toMatchObject({ available: false, reason: expect.stringMatching(/^It is not known now/) });
  expect(ids(replacements(view, flint))).not.toContain("heron");
  expect((["orchestrator", "builder", "reviewer"] as const).map(role => mayLead(view, heron, role))).toEqual([false, false, true]);
});
