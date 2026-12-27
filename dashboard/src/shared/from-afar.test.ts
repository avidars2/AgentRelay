import { expect, test } from "vitest";
import type { IntentBody, Scenario, WorkspaceView } from "../contracts";
import { fixture } from "../fixtures";
import { highest, isAtMachine, isOvertaken, mayFromAfar, proofText } from "./from-afar";
import { plainSent, stricterSent } from "./remote-view";

const yes = { available: true } as const;
const viewOf = (scenario: Scenario) => plainSent.view(fixture(scenario));
const policyVersion = 1, evidence = "", at = { taskVersion: 1, evidence };
const need = (view: WorkspaceView, body: IntentBody) => {
  const may = mayFromAfar(yes, body, view, view.now);
  return !may.available ? "machine" : may.proof ? "proof" : "nothing";
};

test("each action says what the decisions of the operator ask for it", () => {
  const view = viewOf("Joined chats"), agentId = "flint";
  const cases: [string, IntentBody][] = [
    ["nothing", { kind: "freeze", enabled: true, policyVersion }], ["proof", { kind: "freeze", enabled: false, policyVersion }],
    ["nothing", { kind: "pause", agentId, paused: true, policyVersion }], ["proof", { kind: "pause", agentId, paused: false, policyVersion }],
    ["nothing", { kind: "session", agentId, durationMs: 7_200_000, confirmed: false, policyVersion }],
    ["proof", { kind: "session", agentId, durationMs: 28_800_000, confirmed: false, policyVersion }],
    ["nothing", { kind: "tier", agentId, tier: "A", confirmed: false, policyVersion }], ["machine", { kind: "tier", agentId, tier: "C", confirmed: true, policyVersion }],
    ["nothing", { kind: "route", from: "orchestrator", to: "builder", tier: "A", policyVersion }],
    ["machine", { kind: "route", from: "orchestrator", to: "builder", tier: "C", policyVersion }],
    ["machine", { kind: "route", from: "orchestrator", to: "builder", tier: null, policyVersion }],
    ["machine", { kind: "role", agentId, role: "builder", primary: false, policyVersion }],
    ["nothing", { kind: "chain", limit: 50, policyVersion }], ["machine", { kind: "chain", limit: 51, policyVersion }],
    ["nothing", { kind: "wake_all", enabled: false, policyVersion }], ["machine", { kind: "wake_all", enabled: true, policyVersion }],
    ["nothing", { kind: "unattended", hours: null, policyVersion }], ["machine", { kind: "unattended", hours: 1, policyVersion }],
    ["proof", { kind: "decide", approvalId: "gate-seam-merge-3", approved: true, note: "", taskId: "seam-merge", taskVersion: 3, policyVersion }],
    ["nothing", { kind: "decide", approvalId: "gate-seam-merge-3", approved: false, note: "", taskId: "seam-merge", taskVersion: 3, policyVersion }],
    ["proof", { kind: "reconcile", taskId: "demo-1", outcome: "partial", ...at }],
    ["proof", { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null }],
    ["machine", { kind: "device", machineId: "mobile", action: "forget", fingerprint: null }]
  ];
  for (const [asks, body] of cases) expect(need(view, body), JSON.stringify(body)).toBe(asks);
});

test("a decision costs the same with a note, with an empty one and without one", () => {
  const view = viewOf("Approvals pending"), rule = (body: object) => mayFromAfar(yes, body as IntentBody, view, view.now);
  expect(view.approvals.map(item => item.kind)).toEqual(expect.arrayContaining(["assignment", "work", "human_check"]));
  for (const { id: approvalId, taskId, taskVersion } of view.approvals) for (const approved of [true, false]) {
    const bare = { kind: "decide", approvalId, approved, taskId, taskVersion, policyVersion }, noted = rule({ ...bare, note: "Looks right." });
    if (approved) expect(noted).toMatchObject({ available: true, proof: "approve" });
    else expect(noted).toEqual({ available: true });
    for (const more of [{}, { note: undefined }, { note: "" }, { note: "  " }]) expect(rule({ ...bare, ...more })).toEqual(noted);
  }
});

test("the clock of now counts for the end of a session, not the one of the view", () => {
  const view = viewOf("Joined chats"), flint = view.agents.find(agent => agent.id === "flint")!;
  const body = { kind: "session", agentId: "flint", durationMs: 7_200_000, confirmed: false, policyVersion } as const;
  expect(mayFromAfar(yes, body, view, flint.session!.expires! - 7_200_000)).toEqual({ available: true });
  expect(mayFromAfar(yes, body, view, flint.session!.expires! - 7_200_000 + 1)).toMatchObject({ available: true, proof: "later_end" });
});

test("a move that the service did not name is at the machine", () => {
  const view = viewOf("Normal day"), { freeze_on: _, ...others } = view.remote!;
  const body = { kind: "freeze", enabled: true, policyVersion } as const;
  expect(need(view, body)).toBe("nothing");
  expect(need({ ...view, remote: others }, body)).toBe("machine");
  // The table of the view counts also where the page has another one.
  expect(need({ ...view, remote: { ...others, freeze_on: "proof" } }, body)).toBe("proof");
});

test("the page at the machine asks for nothing, and what is unavailable stays so", () => {
  const body = { kind: "tier", agentId: "flint", tier: "C", confirmed: true, policyVersion } as const;
  const view = fixture("Normal day");
  expect(mayFromAfar(yes, body, view, view.now)).toBe(yes);
  const no = { available: false, reason: "Not connected." } as const;
  expect(mayFromAfar(no, body, viewOf("Normal day"), view.now)).toBe(no);
  expect(isAtMachine(no)).toBe(false);
});

test("a hidden text and one that was cut give different reasons", () => {
  const view = fixture("Normal day"), task = view.tasks.find(item => item.id === "seam-merge")!;
  const body = { kind: "decide", approvalId: "gate-seam-merge-3", approved: true, note: "", taskId: task.id, taskVersion: task.version, policyVersion } as const;
  const madeUp = `ghp_${"a1".repeat(12)}`;
  task.instruction = `Use ${madeUp}`;
  const reason = (sent: WorkspaceView) => { const may = mayFromAfar(yes, body, sent, sent.now); return may.available ? null : may.reason; };
  expect(reason(plainSent.view(view))).toBeNull();
  expect(reason(stricterSent.view(view))).toMatch(/^Only at the machine\. Part of this request is hidden from a remote browser\./);
  task.instruction = "Start … [40 more characters are not shown]";
  expect(reason(plainSent.view(view))).toMatch(/^Only at the machine\. This workspace is too full/);
});

test("the words for a proof and for the highest number", () => {
  expect(proofText("freeze_off", "passkey")).toBe("This needs your passkey.");
  expect(proofText("freeze_off", "password")).toBe("This needs your password.");
  expect(proofText("freeze_off", null)).toBe("This needs your passkey or password.");
  expect(proofText("handoff_stopped", null)).toMatch(/^This needs your passkey or password\. .*starts work that waits\.$/);
  const view = fixture("Normal day");
  expect(highest(view, 5, "Up to 120.")).toBe("Up to 120.");
  expect(highest(plainSent.view(view), 5, "Up to 120.")).toBe("Up to 5, the number that holds now. A higher one can be set only at the machine.");
  expect(highest(plainSent.view(view), null, "From 1 to 120.")).toBe("There is no limit now. From 1 to 120.");
});

test("an action that names how many messages wait is compared by its own number, whatever the page showed at first", () => {
  const view = (waitingFromAfar: number | null) => ({ ...viewOf("Joined chats"), waitingFromAfar });
  const body = (waiting?: number) => ({ kind: "chain_resume", ...waiting !== undefined && { waiting }, policyVersion: view(0).policyVersion }) as const;
  // A retry is opened with the view of now, so both views are the same.
  for (const now of [2, 4, 0, null]) expect(isOvertaken(body(3), view(now), view(now)), String(now)).toBe(true);
  expect(isOvertaken(body(3), view(3), view(3))).toBe(false);
  expect(isOvertaken(body(3), view(3), view(2))).toBe(true);
  // The page at the machine names none.
  expect(isOvertaken(body(), view(3), view(2))).toBe(false);
});

test("a length for a working session without an end is free, and to give none costs a proof of its own", () => {
  const view = viewOf("Your own computers"), wren = view.agents.find(agent => agent.id === "wren")!, { now } = view;
  expect(wren.session!.expires).toBeNull();
  view.remoteMinutes = { minutes: 5, most: 120 };
  const session = { kind: "session", agentId: "wren", durationMs: 604_800_000, confirmed: false, policyVersion } as const, none = { ...session, durationMs: null };
  expect(mayFromAfar(yes, session, view, now)).toEqual({ available: true });
  // Without an end, running, and over.
  for (const expires of [null, now + 1, now - 1]) {
    wren.session!.expires = expires;
    expect(mayFromAfar(yes, none, view, now)).toEqual({ available: true, proof: "no_end", covered: false, alone: expect.any(String) });
  }
  expect(mayFromAfar(yes, { ...session, noEndConfirmed: true }, view, now)).toMatchObject({ available: false, reason: expect.stringMatching(/^Only at the machine\./) });
  expect(mayFromAfar(yes, { kind: "remove", agentId: "wren", tasks: [], failing: 0, policyVersion }, view, now)).toMatchObject({ available: true, proof: "remove", covered: true });
});
