import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import type { Claims } from "../contracts";
import { fixture } from "../fixtures";
import { elsewhere, notKnown, notReady, noTasks, notListed, olderThere, onlySupporting, ownerChecks, ownOperator, primaryBar, startsAs, taskBar, unsure } from "./elsewhere";
import { extendThere, operatorName, roleThere, tierThere } from "./own";

const source = (name: string) => readFileSync(resolve("../src/dashboard", name), "utf8").replace(/" \+\s*"/g, "");
const claims: Claims = { client: "codex", version: null, folder: null, wake: "none" };

test("the sentences are those of the service", () => {
  expect(source("text/chats.ts")).toContain(`"${ownOperator}"`);
  expect(source("actions/sessions.ts")).toContain(`"${operatorName}"`);
  expect(source("actions/tasks.ts")).toContain(`"${noTasks}"`);
  expect(Object.keys(onlySupporting)).toEqual(["orchestrator", "builder"]);
  for (const [role, sentence] of Object.entries(onlySupporting)) {
    expect(source("actions/authority.ts")).toContain(`${role}: "${sentence}"`);
  }
});

test("so are those about a session that another computer of the operator keeps", () => {
  const words = source("actions/own.ts"), place = "${home.name}";
  const tier = tierThere({ tier: "${home.tier}" as "B", paused: false }, place);
  for (const sentence of [extendThere(place), roleThere(place), tier]) expect(words).toContain(`\`${sentence}\``);
  // Why such a computer takes no task now.
  for (const sentence of [olderThere("${to.name}"), notReady("${to.name}"), notListed("${to.name}")]) expect(words).toContain(`\`${sentence}\``);
  expect(words).toContain(`"${ownerChecks}"`);
});

test("a chat of an own computer takes tasks only while both marks count and that computer can", () => {
  const view = fixture("Your own computers");
  const machine = view.machines.find(item => item.id === "mobile")!;
  const heron = view.agents.find(item => item.id === "heron")!;
  expect([taskBar(view, heron), primaryBar(view, heron, "builder"), primaryBar(view, heron, "reviewer")]).toEqual([null, null, null]);
  expect(primaryBar(view, heron, "orchestrator")).toBe(onlySupporting.orchestrator);
  expect(startsAs(view, heron, "builder")).toMatch(/starts as a supporting builder/);
  // Not a task that only its owner may check, and none while that computer does not list it.
  expect([taskBar(view, heron, { check: "self" }), taskBar(view, heron, { check: "review" })]).toEqual([ownerChecks, null]);
  expect(taskBar(view, { ...heron, role: "builder", takesTasks: false })).toBe(notListed("Build laptop"));
  // Also for one that would be a builder only after this. As a reviewer nothing stands in its way.
  for (const role of ["builder", "reviewer"] as const) {
    expect(primaryBar(view, { ...heron, role, takesTasks: false }, "builder")).toBe(notListed("Build laptop"));
  }
  expect([taskBar(view, { ...heron, role: "reviewer", takesTasks: false }), primaryBar(view, { ...heron, takesTasks: false }, "reviewer")]).toEqual([null, null]);
  expect(taskBar(view, view.agents.find(item => item.role === "builder" && !elsewhere(view, item))!, { check: "self" })).toBeNull();
  // The other computer has not confirmed the marks yet, so the service refuses still.
  machine.own = { here: true, there: true, counts: true, agreed: true };
  expect([taskBar(view, heron), primaryBar(view, heron, "builder")]).toEqual([notReady("Build laptop"), notReady("Build laptop")]);
  machine.own = { here: true, there: true, counts: true, agreed: true, tasks: false };
  expect([taskBar(view, heron), primaryBar(view, heron, "builder")]).toEqual([olderThere("Build laptop"), olderThere("Build laptop")]);
  machine.own = { here: true, there: null, counts: false, agreed: true };
  expect([taskBar(view, heron), primaryBar(view, heron, "builder")]).toEqual([notReady("Build laptop"), notReady("Build laptop")]);
  machine.own = { here: true, there: false, counts: false, agreed: false };
  expect([taskBar(view, heron), primaryBar(view, heron, "builder")]).toEqual([noTasks, onlySupporting.builder]);
});

test("the kind that the service sends decides, whatever else the view says", () => {
  const view = fixture("Normal day");
  expect(elsewhere(view, { machine: "remote", kind: "remote" })).toBe("Design PC");
  expect(elsewhere(view, { machine: null, kind: "remote" })).toBe("a computer that is not reported");
  expect(elsewhere(view, { machine: "remote", kind: "guest", claims, messaging: { available: false, reason: ownOperator } })).toBeNull();
  expect(elsewhere(view, { machine: "remote", kind: "client", claims })).toBeNull();
});

test("without the kind, what the chat says or the reason of the service still names its computer", () => {
  const view = fixture("Normal day");
  const own = { available: false, reason: ownOperator } as const;
  expect(elsewhere(view, { machine: "remote", claims })).toBe("Design PC");
  expect(elsewhere(view, { machine: "remote", claims: null, messaging: own })).toBe("Design PC");
  expect(elsewhere(view, { machine: null, claims: null, messaging: own })).toBe("a computer that is not reported");
  expect(elsewhere(view, { machine: "studio", claims })).toBeNull();
  expect(elsewhere(view, { machine: "remote", claims: null, messaging: { available: true } })).toBeNull();
  expect(elsewhere(view, { machine: null, claims })).toBeNull();
});

test("an absent kind is not read as this computer while nothing shows that the chat is a guest", () => {
  const view = fixture("Normal day");
  const silent = { machine: "remote", claims: null, messaging: { available: true } } as const;
  // Connected itself: a chat of another computer has its kind before that, so this is a guest.
  expect(unsure(view, { ...silent, state: "waiting" })).toBe(false);
  // Linked, but its list has not arrived yet, or it does not name this chat any more.
  const away = { ...silent, state: "offline" } as const;
  expect(unsure(view, away)).toBe(true);
  expect([taskBar(view, away), primaryBar(view, away, "builder"), primaryBar(view, away, "orchestrator"),
    primaryBar(view, away, "reviewer")]).toEqual([notKnown, notKnown, notKnown, null]);
  expect(unsure(view, { ...away, kind: "guest" })).toBe(false);
  expect(unsure(view, { ...away, machine: "studio" })).toBe(false);
  view.machines.find(item => item.id === "remote")!.connected = false;
  expect(unsure(view, silent)).toBe(true);
  expect(unsure(view, { ...silent, machine: null })).toBe(true);
  expect([taskBar(view, silent), primaryBar(view, silent, "builder"), primaryBar(view, silent, "orchestrator"),
    primaryBar(view, silent, "reviewer")]).toEqual([notKnown, notKnown, notKnown, null]);
  expect(unsure(view, { ...silent, kind: "guest" })).toBe(false);
  expect(unsure(view, { ...silent, machine: "studio" })).toBe(false);
  expect(taskBar(view, { ...silent, claims })).toBe(noTasks);
});
