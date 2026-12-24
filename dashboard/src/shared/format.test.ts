import { expect, test } from "vitest";
import { phases, type Agent, type Hold, type WorkspaceView } from "../contracts";
import { fixture, seed } from "../fixtures";
import { apply } from "../preview/engine";
import { ago, agentStatus, clockOn, isOpen, left, moment, resetText, span, taskStatus, usageText } from "./format";

const closed = ["cancelled", "completed", "failed", "superseded"] as const;
const holds: Hold[] = ["conflict", "blocked", "partial"];

test("a hold outranks the phase only while the task is open", () => {
  for (const phase of phases) {
    const plain = taskStatus({ phase, hold: null });
    expect(plain.label).not.toBe("");
    for (const hold of holds) {
      const held = taskStatus({ phase, hold });
      if (closed.some(item => item === phase)) expect(held).toEqual(plain);
      else expect(held).not.toEqual(plain);
    }
  }
  expect(taskStatus({ phase: "running", hold: "conflict" })).toEqual({ label: "Conflicting instructions", tone: "danger" });
  expect(taskStatus({ phase: "cancelled", hold: "conflict" })).toEqual({ label: "Cancelled", tone: "neutral" });
  expect(taskStatus({ phase: "superseded", hold: "blocked" })).toEqual({ label: "Replaced", tone: "neutral" });
  expect(taskStatus({ phase: "uncertain", hold: "partial" })).toEqual({ label: "Partly done", tone: "unknown" });
});

test("a blocked task that is retired reads as closed, not as blocked", () => {
  const before = seed("Build failure");
  const blocked = before.view.tasks.find(task => task.id === "playtest-upload")!;
  expect(taskStatus(blocked).label).toBe("Blocked");
  const { state } = apply(before, { operationId: "retire", expectedVersion: before.view.version, kind: "retire",
    outcome: "superseded", evidence: "Two parts instead.", taskId: blocked.id, taskVersion: blocked.version });
  const retired = state.view.tasks.find(task => task.id === blocked.id)!;
  // The engine keeps the hold, like the real service.
  expect(retired).toMatchObject({ phase: "superseded", hold: "blocked" });
  expect(isOpen(retired)).toBe(false);
  expect(taskStatus(retired)).toEqual({ label: "Replaced", tone: "neutral" });
});

test("every agent state has its own label, and unknown never looks fine", () => {
  const states: Agent["state"][] = ["waiting", "working", "busy externally", "unresponsive", "offline", "usage limited",
    "paused", "expired", "unknown"];
  const labels = states.map(state => agentStatus({ state }).label);
  expect(new Set(labels).size).toBe(states.length);
  expect(agentStatus({ state: "busy externally" })).toEqual({ label: "Busy elsewhere", tone: "neutral" });
  expect(agentStatus({ state: "unresponsive" })).toEqual({ label: "Not responding", tone: "danger" });
  expect(agentStatus({ state: "unknown" })).toEqual({ label: "Status unknown", tone: "unknown" });
  expect(agentStatus({ state: "offline" }).tone).toBe("danger");
});

test("times are told against the service clock and never invented", () => {
  const view = { now: 10 * 3_600_000 } as WorkspaceView;
  expect(span(20_000)).toBe("under a minute");
  expect(span(45 * 60_000)).toBe("45 min");
  expect(span(95 * 60_000)).toBe("1 h 35 min");
  expect(span(72 * 3_600_000)).toBe("3 days");
  expect(ago(view, null)).toBe("never seen");
  expect(ago(view, view.now - 30_000)).toBe("just now");
  expect(ago(view, view.now - 3_600_000)).toBe("1 h ago");
  expect(left(view, view.now)).toBe("expired");
  expect(left(view, view.now + 1_800_000)).toBe("30 min left");
});

test("a long time left keeps its hours, and an end on another day has its date", () => {
  const now = new Date(2026, 11, 28, 9, 12).getTime();
  const view = { now } as WorkspaceView;
  const hour = 3_600_000, day = 24 * hour;
  const texts = [[7 * day, "7 days"], [7 * day - 60_000, "6 d 23 h"], [6 * day, "6 days"], [6 * day - 1, "6 days"], [2 * day + hour, "2 d 1 h"],
    [2 * day, "2 days"], [47 * hour, "47 h"], [day, "24 h"]] as const;
  for (const [ms, text] of texts) expect(left(view, now + ms)).toBe(`${text} left`);
  expect(clockOn(view, now + hour)).toBe("10:12");
  expect(clockOn(view, now + day)).toBe("09:12 on 29 Dec");
  expect(clockOn(view, now + 7 * day)).toBe("09:12 on 4 Jan");
});

test("usage that was not reported is never shown as zero", () => {
  const agent = fixture("Normal day").agents[0]!;
  expect(usageText({ ...agent, usage: null })).toBe("Usage not reported");
  expect(usageText({ ...agent, usage: { used: 212, limit: null, unit: "requests", resetsAt: null } }))
    .toBe("212 requests used, limit not reported");
  expect(usageText({ ...agent, usage: { used: 41, limit: 100, unit: "credits", resetsAt: null } })).toBe("41 of 100 credits");
});

test("a reset is told as a moment, never as time left", () => {
  const { view } = seed("Normal day");
  const at = view.now + 3 * 3_600_000;
  expect(moment(at)).toMatch(/^\d{1,2} \w+,? \d\d:\d\d$/);
  expect(resetText(view, at)).toBe(`Resets ${moment(at)}`);
  expect(resetText({ ...view, now: at - 1 }, at)).toBe(resetText(view, at));
  expect(resetText({ ...view, now: at }, at)).toBe("The reset time has passed");
  expect(resetText(view, null)).toBe("Reset time not reported");
});
