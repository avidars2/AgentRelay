import { expect, test } from "vitest";
import type { DenialCode, IntentBody, IntentKind, Outcome, Scenario } from "../contracts";
import { held } from "../shared/held";
import { secretEvidence, secretMoved, secretNeedsReader, secretOtherReaders, secretStaysHere, secretWaits } from "../shared/secret";
import { seed } from "../fixtures";
import { noteMissing } from "../shared/decision";
import { heldTasks, removal } from "../shared/removal";
import { limits } from "../live/contracts/wire";
import { apply, step } from "./engine";
import { intentKinds } from "./kinds";
import { leaveList, maxHoldMs } from "./messages";
import { presentOtherKey, setConnected } from "./people";
import { derive } from "./rules";
import { advance, createTask } from "./tasks";
import type { State } from "./types";

let operation = 0;
type Make = (state: State) => IntentBody;
function run(state: State, body: IntentBody, operationId = `op-${++operation}`) {
  return apply(state, { operationId, expectedVersion: state.view.version, ...body });
}
function done(state: State, body: IntentBody) {
  const result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "confirmed", duplicate: false });
  return result.state;
}
function refused(state: State, body: IntentBody, code: DenialCode) {
  const result = run(state, body);
  expect(result.outcome).toMatchObject({ status: "denied", code });
  expect((result.outcome as Extract<Outcome, { status: "denied" }>).message).toMatch(/^[A-Z“].*[.]$/);
  expect(result.state).toBe(state);
}
const task = (state: State, id: string) => state.view.tasks.find(item => item.id === id)!;
const agent = (state: State, id: string) => state.view.agents.find(item => item.id === id)!;
const on = (state: State, taskId: string) => ({ taskId, taskVersion: task(state, taskId).version });
const rules = (state: State) => ({ policyVersion: state.view.policyVersion });
const decision = (state: State, taskId: string, approved: boolean, note = "Checked."): IntentBody => ({
  kind: "decide", approvalId: state.view.approvals.find(item => item.taskId === taskId)?.id ?? "none",
  approved, note, ...on(state, taskId), ...rules(state) });
const freeze = (state: State, enabled: boolean): IntentBody => ({ kind: "freeze", enabled, ...rules(state) });
const newTask = { title: "Add bird sounds", instruction: "Add three quiet bird sounds.", work: "edit" as const,
  repository: "example-game", milestone: null, priority: 3 as const, requires: [], resources: [] };
const grant = (state: State): Extract<IntentBody, { kind: "grant" }> => ({ kind: "grant", clientId: state.view.clients[0]!.id,
  name: "Juniper", role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000, ...rules(state) });
const extend = (state: State, agentId: string, confirmed = false): Extract<IntentBody, { kind: "session" }> =>
  ({ kind: "session", agentId, confirmed, durationMs: 7_200_000, ...rules(state) });
const wake = (state: State, agentId: string, enabled: boolean, perHour: number): IntentBody =>
  ({ kind: "wake", agentId, enabled, perHour, ...rules(state) });
const say = (to: string, more = {}): IntentBody =>
  ({ kind: "message", to: { kind: "agent", id: to }, text: "Please check.", taskId: null, replyTo: null, ackRequested: true, ...more });

// received.test.ts has the examples for these.
const receiving = ["receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "folder_check"] as const;

// What the dialog sends: every open task that the chat owns or directs, as it is seen.
const remove = (state: State, agentId: string): Extract<IntentBody, { kind: "remove" }> => ({ kind: "remove", agentId, ...rules(state),
  tasks: heldTasks(state.view, agentId).map(item => on(state, item.id)), failing: agent(state, agentId)?.textsEnding ?? 0 });

// Sable is connected and works for Rowan, so neither may keep a working session.
const bothRevoked = (state: State) => ["sable", "rowan"].reduce((now, agentId) => done(now, { kind: "revoke", agentId, ...rules(now) }), state);

// One allowed and one refused example for each other kind of action.
const cases: Record<Exclude<IntentKind, typeof receiving[number]>, { from: Scenario; first?: (state: State) => State; allow: Make; deny: Make; code: DenialCode }> = {
  freeze: { from: "Normal day", allow: s => freeze(s, true), deny: () => ({ kind: "freeze", enabled: false, policyVersion: 1 }), code: "stale" },
  decide: { from: "Approvals pending", allow: s => decision(s, "demo-1", true),
    deny: s => ({ ...decision(s, "demo-1", true), policyVersion: 1 } as IntentBody), code: "stale" },
  message: { from: "Normal day", allow: () => say("flint"), deny: () => say("nobody"), code: "unknown_target" },
  create: { from: "Normal day", allow: () => ({ kind: "create", task: newTask }),
    deny: () => ({ kind: "create", task: { ...newTask, work: "build" } }), code: "invalid" },
  deliver: { from: "Normal day", allow: s => ({ kind: "deliver", ...on(s, "save-review") }),
    deny: s => ({ kind: "deliver", ...on(s, "demo-1") }), code: "unavailable" },
  correct: { from: "Normal day", allow: s => ({ kind: "correct", instruction: "Skip the audio.", ...on(s, "demo-1") }),
    deny: s => ({ kind: "correct", instruction: " ", ...on(s, "demo-1") }), code: "invalid" },
  cancel: { from: "Normal day", allow: s => ({ kind: "cancel", ...on(s, "compass-icons") }),
    deny: s => ({ kind: "cancel", ...on(s, "press-kit") }), code: "terminal" },
  interrupt: { from: "Normal day", allow: s => ({ kind: "interrupt", ...on(s, "demo-1") }),
    deny: s => ({ kind: "interrupt", ...on(s, "seam-merge") }), code: "unavailable" },
  verify: { from: "Approvals pending", allow: s => ({ kind: "verify", evidence: "Opened the page.", ...on(s, "site-publish") }),
    deny: s => ({ kind: "verify", evidence: "Looks fine.", ...on(s, "demo-1") }), code: "unavailable" },
  resolve: { from: "Conflicting instructions", allow: s => ({ kind: "resolve", evidence: "Use compressed textures.", ...on(s, "demo-1") }),
    deny: s => ({ kind: "resolve", evidence: "Go on.", ...on(s, "canyon-lights") }), code: "held" },
  reconcile: { from: "Laptop offline", allow: s => ({ kind: "reconcile", outcome: "no_effect", evidence: "The folder is empty.", ...on(s, "demo-1") }),
    deny: s => ({ kind: "reconcile", outcome: "stopped", evidence: "Stopped.", ...on(s, "canyon-lights") }), code: "conflict" },
  handoff: { from: "Laptop offline", allow: s => ({ kind: "handoff", target: "moss", evidence: "The laptop is away.", ...on(s, "compass-icons") }),
    deny: s => ({ kind: "handoff", target: "moss", evidence: "The laptop is away.", ...on(s, "demo-1") }), code: "conflict" },
  retire: { from: "Build failure", allow: s => ({ kind: "retire", outcome: "superseded", evidence: "Two parts instead.", ...on(s, "playtest-upload") }),
    deny: s => ({ kind: "retire", outcome: "failed", evidence: "Broken.", ...on(s, "canyon-lights") }), code: "conflict" },
  grant: { from: "Normal day", allow: grant, deny: s => ({ ...grant(s), tier: "C" }), code: "confirmation_required" },
  role: { from: "Normal day", allow: s => ({ kind: "role", agentId: "sable", role: "reviewer", primary: false, ...rules(s) }),
    deny: s => ({ kind: "role", agentId: "nobody", role: "reviewer", primary: false, ...rules(s) }), code: "expired" },
  replace: { from: "Laptop offline", allow: s => ({ kind: "replace", agentId: "flint", replacementId: "sable", evidence: "The laptop is away.",
      tasks: [on(s, "compass-icons")], ...rules(s) }),
    deny: s => ({ kind: "replace", agentId: "flint", replacementId: "wren", evidence: "Away.", tasks: [], ...rules(s) }), code: "forbidden" },
  tier: { from: "Normal day", allow: s => ({ kind: "tier", agentId: "flint", tier: "C", confirmed: true, ...rules(s) }),
    deny: s => ({ kind: "tier", agentId: "flint", tier: "C", confirmed: false, ...rules(s) }), code: "confirmation_required" },
  route: { from: "Normal day", allow: s => ({ kind: "route", from: "builder", to: "reviewer", tier: null, ...rules(s) }),
    deny: s => ({ kind: "route", from: "reviewer", to: "builder", tier: null, ...rules(s) }), code: "invalid" },
  pause: { from: "Normal day", allow: s => ({ kind: "pause", agentId: "moss", paused: true, ...rules(s) }),
    deny: () => ({ kind: "pause", agentId: "moss", paused: false, policyVersion: 1 }), code: "stale" },
  session: { from: "Overnight", allow: s => extend(s, "sable"),
    deny: s => ({ ...extend(s, "sable"), durationMs: 5 as 7_200_000 }), code: "invalid" },
  revoke: { from: "Normal day", allow: s => ({ kind: "revoke", agentId: "flint", ...rules(s) }),
    deny: s => ({ kind: "revoke", agentId: "nobody", ...rules(s) }), code: "unknown_target" },
  remove: { from: "Overnight", first: bothRevoked, allow: s => remove(s, "sable"),
    deny: s => ({ ...remove(s, "sable"), tasks: [] }), code: "stale" },
  wake: { from: "Joined chats", allow: s => wake(s, "iris", true, 5),
    deny: s => wake(s, "iris", true, 121), code: "invalid" },
  wake_all: { from: "Joined chats", allow: s => ({ kind: "wake_all", enabled: false, ...rules(s) }),
    deny: () => ({ kind: "wake_all", enabled: true, policyVersion: 1 }), code: "stale" },
  wake_total: { from: "Joined chats", allow: s => ({ kind: "wake_total", perHour: 40, ...rules(s) }),
    deny: s => ({ kind: "wake_total", perHour: 601, ...rules(s) }), code: "invalid" },
  inbox_hold: { from: "Joined chats", allow: s => ({ kind: "inbox_hold", minutes: 20, ...rules(s) }),
    deny: s => ({ kind: "inbox_hold", minutes: 4, ...rules(s) }), code: "invalid" },
  forget_folder: { from: "Joined chats", allow: s => ({ kind: "forget_folder", folder: "/work/old-tools", ...rules(s) }),
    deny: s => ({ kind: "forget_folder", folder: "/work", ...rules(s) }), code: "unknown_target" },
  chain: { from: "Joined chats", allow: s => ({ kind: "chain", limit: 3, ...rules(s) }),
    deny: s => ({ kind: "chain", limit: 0, ...rules(s) }), code: "invalid" },
  chain_resume: { from: "Joined chats", allow: s => ({ kind: "chain_resume", ...rules(s) }),
    deny: () => ({ kind: "chain_resume", policyVersion: 1 }), code: "stale" },
  own_restarts: { from: "Your own computers", allow: s => ({ kind: "own_restarts", perHour: null, ...rules(s) }),
    deny: s => ({ kind: "own_restarts", perHour: 121, ...rules(s) }), code: "invalid" },
  unattended: { from: "Joined chats", allow: s => ({ kind: "unattended", hours: 24, ...rules(s) }),
    deny: s => ({ kind: "unattended", hours: 25, ...rules(s) }), code: "invalid" },
  write_limit: { from: "Joined chats", allow: s => ({ kind: "write_limit", limit: 2_000, ...rules(s) }),
    deny: s => ({ kind: "write_limit", limit: 2_001, ...rules(s) }), code: "invalid" },
  text_wait: { from: "Joined chats", allow: s => ({ kind: "text_wait", hours: 1, failing: 1, ...rules(s) }),
    deny: s => ({ kind: "text_wait", hours: 1, failing: 0, ...rules(s) }), code: "stale" },
  role_prompt: { from: "Normal day", allow: s => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Answer questions.", ...rules(s) }),
    deny: s => ({ kind: "role_prompt", role: "builder", promptVersion: 2, prompt: null, ...rules(s) }), code: "stale" },
  role_reminder: { from: "Normal day", allow: s => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: null, every: null, ...rules(s) }),
    deny: s => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: null, every: 0, ...rules(s) }), code: "invalid" },
  folder_look: { from: "Your own computers", allow: () => ({ kind: "folder_look", path: "/work/game-art" }),
    deny: () => ({ kind: "folder_look", path: "game-art" }), code: "unavailable" },
  folder_add: { from: "Your own computers", allow: s => ({ kind: "folder_add", lookId: "look-website", path: "/work/website", users: { kind: "every" }, ...rules(s) }),
    deny: s => ({ kind: "folder_add", lookId: "look-old", path: "/work/website", users: { kind: "every" }, ...rules(s) }), code: "stale" },
  folder_users: { from: "Your own computers", allow: s => ({ kind: "folder_users", folderId: "folder-game", folderVersion: 1, users: { kind: "every" }, ...rules(s) }),
    deny: s => ({ kind: "folder_users", folderId: "folder-game", folderVersion: 2, users: { kind: "every" }, ...rules(s) }), code: "stale" },
  folder_secrets: { from: "Your own computers", allow: s => ({ kind: "folder_secrets", folderId: "folder-game", folderVersion: 1, enabled: false, ...rules(s) }),
    deny: () => ({ kind: "folder_secrets", folderId: "folder-game", folderVersion: 1, enabled: false, policyVersion: 1 }), code: "stale" },
  folder_remove: { from: "Your own computers", allow: () => ({ kind: "folder_remove", folderId: "folder-game" }),
    deny: () => ({ kind: "folder_remove", folderId: "folder-none" }), code: "unknown_target" },
  transfer_allow: { from: "Your own computers", allow: s => ({ kind: "transfer_allow", questionId: "question-river", questionVersion: 1, add: "/work/game-art", ...rules(s) }),
    deny: s => ({ kind: "transfer_allow", questionId: "question-river", questionVersion: 1, add: "/work", ...rules(s) }), code: "stale" },
  transfer_limit: { from: "Your own computers", allow: s => ({ kind: "transfer_limit", limit: 200, ...rules(s) }),
    deny: s => ({ kind: "transfer_limit", limit: 1_001, ...rules(s) }), code: "invalid" },
  transfer_refuse: { from: "Your own computers", allow: () => ({ kind: "transfer_refuse", questionId: "question-river", silence: true }),
    deny: () => ({ kind: "transfer_refuse", questionId: "question-none", silence: false }), code: "unknown_target" },
  transfer_cancel: { from: "Files on the way", allow: () => ({ kind: "transfer_cancel", machine: "studio", transferId: "way-maps" }),
    // The id is right, but it is one of the other computer.
    deny: () => ({ kind: "transfer_cancel", machine: "mobile", transferId: "way-maps" }), code: "unknown_target" },
  record_clear: { from: "Your own computers", allow: s => ({ kind: "record_clear", ...rules(s) }), deny: () => ({ kind: "record_clear", policyVersion: 1 }), code: "stale" },
  device: { from: "Normal day", allow: () => ({ kind: "device", machineId: "bench", action: "trust", fingerprint: "e410-6a7b-03fd" }),
    deny: () => ({ kind: "device", machineId: "bench", action: "trust", fingerprint: "0000-0000-0000" }), code: "conflict" }
};

test("each kind of action is in exactly one of the two lists", () => {
  expect([...Object.keys(cases), ...receiving].sort()).toEqual([...intentKinds].sort());
});

test.each(Object.keys(cases) as (keyof typeof cases)[])("%s is applied once when allowed and changes nothing when refused", kind => {
  const { from, first: prepare = (state: State) => state, allow, deny, code } = cases[kind];
  const before = prepare(seed(from));
  const copy = structuredClone(before);
  refused(before, deny(before), code);
  const body = allow(before);
  const id = `same-${kind}`;
  const first = run(before, body, id);
  expect(first.outcome).toMatchObject({ status: "confirmed", duplicate: false, version: first.state.view.version });
  expect(first.state.view.version).toBeGreaterThan(before.view.version);
  expect(first.state.history.length).toBeGreaterThan(before.history.length);
  expect(before).toEqual(copy);
  // The receipt answers first, even though the target has moved on.
  const again = run(first.state, body, id);
  expect(again.outcome).toEqual({ ...first.outcome, duplicate: true });
  expect(again.state).toBe(first.state);
  expect(run(first.state, say("iris", { text: "Something else." }), id).outcome).toMatchObject({ code: "op_conflict" });
});

test("task actions name the version that was seen", () => {
  const start = seed("Normal day");
  const seen = on(start, "demo-1");
  const next = done(start, { kind: "interrupt", ...seen });
  refused(next, { kind: "cancel", ...seen }, "stale");
});

test("freeze stops new work only and is never refused as stale", () => {
  const start = seed("Approvals pending");
  const frozen = done(start, { kind: "freeze", enabled: true, policyVersion: 1 });
  expect(frozen.view.policyVersion).toBe(start.view.policyVersion + 1);
  refused(frozen, { kind: "deliver", ...on(frozen, "save-review") }, "frozen");
  refused(frozen, { kind: "create", task: newTask }, "frozen");
  refused(frozen, decision(frozen, "demo-1", true), "frozen");
  refused(frozen, { kind: "handoff", target: "moss", evidence: "Move.", ...on(frozen, "demo-1") }, "frozen");
  done(frozen, decision(frozen, "demo-1", false, "Not today."));
  done(frozen, decision(frozen, "site-publish", true, "Opened the page."));
  done(frozen, { kind: "cancel", ...on(frozen, "save-review") });
  const told = done(frozen, say("flint"));
  expect(told.view.messages.at(-1)!.deliveries[0]!.state).toBe("queued");
  expect(step(told)).toBeNull();
  expect(step(done(told, freeze(told, false)))!.state.view.messages.at(-1)!.deliveries[0]!.state).toBe("delivered");
});

test("work that runs during a freeze can still report", () => {
  let state = seed("Normal day");
  state.following.push("demo-1");
  state = done(state, freeze(state, true));
  state = step(state)!.state;
  expect(task(state, "demo-1").phase).toBe("verification");
});

test("an approval ends with the rules it was given under", () => {
  let state = seed("Approvals pending");
  state = done(state, decision(state, "demo-1", true));
  expect(task(state, "demo-1").pending).toBeNull();
  expect(state.view.approvals.some(item => item.taskId === "demo-1")).toBe(false);
  state = done(state, { kind: "route", from: "reviewer", to: "builder", tier: "A", ...rules(state) });
  expect(task(state, "demo-1").pending).toBe("work_approval");
  refused(state, { kind: "deliver", ...on(state, "press-kit") }, "approval_required");
  state = done(state, decision(state, "press-kit", true));
  done(state, { kind: "deliver", ...on(state, "press-kit") });
});

test("one rejection holds the task with the note, and needs one", () => {
  const start = seed("Approvals pending");
  refused(start, decision(start, "demo-1", false, " "), "invalid");
  refused(start, decision(start, "demo-1", false, "x".repeat(241)), "invalid");
  const state = done(start, decision(start, "demo-1", false, "Wait for the new textures."));
  expect(task(state, "demo-1")).toMatchObject({ hold: "blocked", phase: "accepted", evidence: "Wait for the new textures." });
  refused(state, { kind: "handoff", target: "moss", evidence: "Move.", ...on(state, "demo-1") }, "held");
});

test("an approval has a note of up to 240 characters or none, and only a confirmed result needs one", () => {
  const start = seed("Approvals pending");
  for (const id of ["demo-1", "press-kit"]) for (const note of [" ", undefined]) {
    const { evidence } = task(start, id);
    const state = done(start, { ...decision(start, id, true), note } as IntentBody);
    expect(state.history.at(-1)).toMatchObject({ action: "approve", taskId: id, evidence: null });
    expect(task(state, id)).toMatchObject({ pending: null, evidence });
  }
  for (const [id, approved, message] of [["site-publish", true, noteMissing.check], ["site-publish", false, noteMissing.rejection], ["demo-1", false, noteMissing.rejection]] as const) {
    for (const note of [" ", undefined]) expect(run(start, { ...decision(start, id, approved), note } as IntentBody).outcome).toMatchObject({ code: "invalid", message });
  }
  for (const id of ["demo-1", "press-kit", "site-publish"]) {
    refused(start, decision(start, id, true, "x".repeat(241)), "invalid");
    const state = done(start, decision(start, id, true, "x".repeat(240)));
    expect(state.history.at(-1)!.evidence).toHaveLength(240);
  }
});

test("reserved resources use the names that the service accepts", () => {
  const start = seed("Normal day");
  const create = (name: string): IntentBody => ({ kind: "create", task: { ...newTask, resources: [name] } });
  for (const name of ["Canyon Map", "-map", "map/one", "é", "", "a".repeat(49)]) refused(start, create(name), "invalid");
  for (const name of ["canyon-map", "0.map_2", "a".repeat(48)]) done(start, create(name));
});

test("a new message to an ended session is refused and not sent after it is extended", () => {
  const sent = run(seed("Overnight"), say("sable"));
  expect(sent.outcome).toMatchObject({ status: "confirmed", summary: "Recorded, but it cannot reach Sable." });
  const state = settled(done(sent.state, extend(sent.state, "sable")));
  for (const { view } of [sent.state, state]) {
    expect(view.messages.at(-1)!.deliveries).toEqual([{ agent: "sable", state: "unsupported", reason: held.ended }]);
  }
});

test("a message that waits already outlives the session, and moves after it is extended", () => {
  const day = seed("Normal day");
  let state = done(done(day, { kind: "pause", agentId: "sable", paused: true, ...rules(day) }), say("sable"));
  const result = () => state.view.messages.at(-1)!.deliveries[0]!;
  expect(result()).toMatchObject({ state: "queued", reason: held.paused });
  agent(state, "sable").session!.expires = state.view.now;
  for (let next = step(state); next; next = step(state)) state = next.state;
  expect(result()).toEqual({ agent: "sable", state: "queued", reason: held.lost });
  state = structuredClone(state);
  agent(state, "sable").session!.paused = false;
  state = done(state, { ...extend(state, "sable"), durationMs: 1_800_000 });
  state = step(state)!.state;
  expect(result()).toMatchObject({ state: "delivered", reason: null });
});

test("a message to a machine with unknown contact says so", () => {
  const start = seed("Overnight");
  const reason = "It is not known whether this agent is connected.";
  expect(start.view.messages.flatMap(message => message.deliveries)).toContainEqual({ agent: "moss", state: "queued", reason });
  const state = done(start, say("moss"));
  expect(state.view.messages.at(-1)!.deliveries).toEqual([{ agent: "moss", state: "queued", reason }]);
  expect(step(state)).toBeNull();
});

test("only the right person checks a result", () => {
  const state = seed("Normal day");
  refused(state, { kind: "verify", evidence: "Looks fine.", ...on(state, "canyon-lights") }, "forbidden");
});

test("two crossed corrections become a conflict instead of a guess", () => {
  let state = seed("Normal day");
  const seen = on(state, "compass-icons");
  state = done(state, { kind: "correct", instruction: "Use blue.", ...seen });
  state = done(state, { kind: "correct", instruction: "Use red.", ...seen });
  expect(task(state, "compass-icons")).toMatchObject({ hold: "conflict", instruction: "Use blue.", alternative: "Use red.", revision: 2 });
  state = done(state, { kind: "resolve", evidence: "Blue it is.", ...on(state, "compass-icons") });
  expect(task(state, "compass-icons")).toMatchObject({ hold: null, alternative: null });
});

test("a correction keeps the running attempt until its outcome is settled", () => {
  let state = seed("Normal day");
  state = done(state, { kind: "correct", instruction: "Skip the audio.", ...on(state, "demo-1") });
  expect(task(state, "demo-1")).toMatchObject({ phase: "correction", revision: 2, activeRevision: 1 });
  refused(state, { kind: "retire", outcome: "failed", evidence: "Old.", ...on(state, "demo-1") }, "conflict");
  state = done(state, { kind: "reconcile", outcome: "no_effect", evidence: "Nothing written.", ...on(state, "demo-1") });
  expect(task(state, "demo-1")).toMatchObject({ phase: "correction", activeRevision: null });
});

test("each outcome of unknown work leads to its own state", () => {
  const start = seed("Laptop offline");
  const settle = (state: State, outcome: "no_effect" | "effect_observed" | "partial" | "stopped") =>
    done(state, { kind: "reconcile", outcome, evidence: "Looked at the folder.", ...on(state, "demo-1") });
  expect(task(settle(start, "no_effect"), "demo-1")).toMatchObject({ phase: "accepted", activeRevision: null });
  expect(task(settle(start, "effect_observed"), "demo-1")).toMatchObject({ phase: "verification", activeRevision: 1, report: "Looked at the folder." });
  expect(task(settle(start, "stopped"), "demo-1")).toMatchObject({ phase: "superseded", activeRevision: null });
  const partial = settle(start, "partial");
  expect(task(partial, "demo-1")).toMatchObject({ phase: "uncertain", hold: "partial", activeRevision: 1 });
  expect(task(settle(partial, "no_effect"), "demo-1")).toMatchObject({ phase: "accepted", hold: null });
});

test("cancelling active work waits for its outcome", () => {
  let state = seed("Normal day");
  state = done(state, { kind: "cancel", ...on(state, "demo-1") });
  expect(task(state, "demo-1")).toMatchObject({ phase: "cancelling", activeRevision: 1 });
  refused(state, { kind: "cancel", ...on(state, "demo-1") }, "unavailable");
  state = done(state, { kind: "reconcile", outcome: "stopped", evidence: "Process ended.", ...on(state, "demo-1") });
  expect(task(state, "demo-1").phase).toBe("cancelled");
});

test("a role change keeps accepted work, and a new primary directs the others", () => {
  let state = seed("Normal day");
  state = done(state, { kind: "role", agentId: "flint", role: "reviewer", primary: false, ...rules(state) });
  expect(task(state, "seam-merge").owner).toBe("flint");
  expect(state.view.agents.some(item => item.role === "builder" && item.primary)).toBe(false);
  state = done(state, { kind: "role", agentId: "rowan", role: "orchestrator", primary: true, ...rules(state) });
  expect(agent(state, "iris")).toMatchObject({ primary: false, reportsTo: "rowan" });
  expect(agent(state, "rowan").reportsTo).toBeNull();
});

test("a replacement moves all listed tasks or none", () => {
  const start = seed("Laptop offline");
  const move = (tasks: { taskId: string; taskVersion: number }[]): IntentBody =>
    ({ kind: "replace", agentId: "flint", replacementId: "sable", evidence: "The laptop is away.", tasks, ...rules(start) });
  refused(start, move([on(start, "compass-icons"), { ...on(start, "seam-merge"), taskVersion: 1 }]), "stale");
  refused(start, move([on(start, "compass-icons"), on(start, "demo-1")]), "conflict");
  const state = done(start, move([on(start, "compass-icons")]));
  expect(agent(state, "sable").primary).toBe(true);
  expect(agent(state, "flint").primary).toBe(false);
  expect(task(state, "compass-icons").owner).toBe("sable");
  expect(task(state, "seam-merge").owner).toBe("flint");
  const lead = done(start, { kind: "replace", agentId: "iris", replacementId: "rowan", evidence: "Iris rests.",
    tasks: [on(start, "demo-1")], ...rules(start) });
  expect(task(lead, "demo-1")).toMatchObject({ origin: "rowan", owner: "flint", phase: "uncertain" });
});

test("a role change never lets work escape the limit it was assigned under", () => {
  // Only the route asks for approval here. Both sessions work at tier B.
  let start = seed("Normal day");
  start = done(start, { kind: "cancel", ...on(start, "canyon-lights") });
  start = done(start, { kind: "reconcile", outcome: "stopped", evidence: "Ended.", ...on(start, "canyon-lights") });
  start = done(start, { kind: "deliver", ...on(start, "compass-icons") });
  start = step(start)!.state;
  start = done(start, { kind: "route", from: "orchestrator", to: "builder", tier: "A", ...rules(start) });
  const role = (agentId: string, to: "builder" | "reviewer"): IntentBody =>
    ({ kind: "role", agentId, role: to, primary: false, ...rules(start) });
  for (const state of [start, done(start, role("iris", "reviewer")), done(start, role("flint", "reviewer")),
    done(start, role("iris", "builder"))]) {
    // Not sent yet: the origin still needs the assignment approval.
    expect(task(state, "save-review").pending).toBe("assignment_approval");
    refused(state, { kind: "deliver", ...on(state, "save-review") },
      agent(state, "iris").role === "orchestrator" ? "approval_required" : "unavailable");
    // Accepted: the owner still needs the work approval.
    expect(task(state, "compass-icons")).toMatchObject({ phase: "accepted", owner: "flint", pending: "work_approval" });
    expect(state.view.approvals.find(item => item.taskId === "compass-icons")).toMatchObject({ kind: "work", tier: "A" });
    const begin = (from: State) => advance(structuredClone(from), "flint", "start", "compass-icons", task(from, "compass-icons").version);
    expect(() => begin(state)).toThrow("Approve the work");
    expect(begin(done(state, decision(state, "compass-icons", true)))).toContain("started");
  }
});

test("an approval given before a role change does not survive it", () => {
  let state = seed("Approvals pending");
  state = done(state, decision(state, "demo-1", true));
  state = done(state, { kind: "role", agentId: "flint", role: "reviewer", primary: false, ...rules(state) });
  expect(task(state, "demo-1").pending).toBe("work_approval");
});

test("an instruction from the operator has priority over the origin agent", () => {
  const start = seed("Normal day");
  const correct = (state: State, actor: string) => {
    const { id, version } = state.view.tasks.at(-1)!;
    return advance(state, actor, "correct", id, version, { text: "Add one loud bird sound." });
  };
  const mine = done(start, { kind: "create", task: newTask });
  expect(() => correct(structuredClone(mine), "iris")).toThrow("priority");
  expect(correct(structuredClone(mine), "operator")).toContain("Changed the instruction");
  // The agent may still correct what it wrote itself.
  const own = structuredClone(start);
  createTask(own, "iris", newTask);
  expect(correct(own, "iris")).toContain("Changed the instruction");
});

test("tier C does not follow an agent into another role and always needs a confirmation", () => {
  const start = seed("Normal day");
  const tier = (state: State, confirmed: boolean): IntentBody => ({ kind: "tier", agentId: "flint", tier: "C", confirmed, ...rules(state) });
  const role = (state: State, to: "builder" | "reviewer"): IntentBody =>
    ({ kind: "role", agentId: "flint", role: to, primary: true, ...rules(state) });
  const trusted = done(start, tier(start, true));
  refused(trusted, tier(trusted, false), "confirmation_required");
  expect(agent(done(trusted, tier(trusted, true)), "flint").tier).toBe("C");
  // The same role again takes nothing away.
  expect(agent(done(trusted, role(trusted, "builder")), "flint").tier).toBe("C");
  const moved = run(trusted, role(trusted, "reviewer"));
  expect(moved.outcome).toMatchObject({ status: "confirmed", summary: expect.stringContaining("from C to B") });
  expect(agent(moved.state, "flint")).toMatchObject({ role: "reviewer", tier: "B" });
  // Going back does not restore it.
  expect(agent(done(moved.state, role(moved.state, "builder")), "flint").tier).toBe("B");
  refused(moved.state, tier(moved.state, false), "confirmation_required");
});

test("a replacement becomes primary only when it replaces the primary agent", () => {
  const replace = (state: State, agentId: string, replacementId: string, tasks: string[]): IntentBody => ({ kind: "replace",
    agentId, replacementId, evidence: "Rest.", tasks: tasks.map(id => on(state, id)), ...rules(state) });
  let state = seed("Normal day");
  // Sable is supporting, so only its task moves and approvals stay valid.
  refused(state, replace(state, "sable", "moss", []), "invalid");
  const moved = done(state, replace(state, "sable", "moss", ["launch-page"]));
  expect(task(moved, "launch-page").owner).toBe("moss");
  expect(moved.view.policyVersion).toBe(state.view.policyVersion);
  expect(agent(moved, "flint").primary).toBe(true);
  // A role without a primary agent is no reason to promote anyone.
  state = done(state, { kind: "role", agentId: "flint", role: "builder", primary: false, ...rules(state) });
  refused(state, replace(state, "sable", "moss", []), "invalid");
  const vacant = done(state, replace(state, "sable", "moss", ["launch-page"]));
  expect(vacant.view.agents.some(item => item.role === "builder" && item.primary)).toBe(false);
});

test("a revoked primary agent is not shown as primary, but its role waits for a successor", () => {
  let state = seed("Normal day");
  state = done(state, freeze(state, true));
  state = done(state, say("", { to: { kind: "role", role: "builder" } }));
  const id = state.view.messages.at(-1)!.id;
  const sent = () => state.view.messages.find(item => item.id === id)!.deliveries;
  state = done(state, { kind: "revoke", agentId: "flint", ...rules(state) });
  expect(agent(state, "flint")).toMatchObject({ session: null, primary: false });
  expect(state.history.at(-1)!.summary).toContain("There is no primary builder now.");
  state = done(state, freeze(state, false));
  const settle = () => { for (let next = step(state); next; next = step(state)) state = next.state; };
  settle();
  // What waited for the role is not lost, and new text for the role waits like it.
  const reason = "No agent is the primary builder now. It is sent after you choose one.";
  expect(sent()).toEqual([{ agent: "flint", state: "queued", reason }]);
  const late = run(state, say("", { to: { kind: "role", role: "builder" } }));
  expect(late.outcome).toMatchObject({ status: "confirmed",
    summary: "Recorded for the next primary builder. 1 waiting to be sent." });
  state = late.state;
  const second = state.view.messages.at(-1)!.id;
  expect(state.view.messages.at(-1)!.deliveries).toEqual([{ agent: "flint", state: "queued", reason }]);
  // Text for the revoked agent itself reaches nobody.
  const direct = run(state, say("flint"));
  expect(direct.outcome).toMatchObject({ status: "confirmed", summary: "Recorded, but it cannot reach Flint." });
  expect(direct.state.view.messages.at(-1)!.deliveries).toMatchObject([{ agent: "flint", state: "failed" }]);
  const before = state.view.policyVersion;
  state = done(state, { kind: "replace", agentId: "flint", replacementId: "sable", evidence: "Flint left.", tasks: [], ...rules(state) });
  expect(state.view.policyVersion).toBe(before + 1);
  expect(agent(state, "flint").primary).toBe(false);
  expect(agent(state, "sable").primary).toBe(true);
  expect(state.history.filter(item => item.action === "replace").at(-1)!.summary).toContain("replaced Flint as primary builder");
  expect(sent()).toMatchObject([{ agent: "sable", state: "queued" }]);
  settle();
  for (const each of [id, second]) {
    expect(state.view.messages.find(item => item.id === each)!.deliveries).toEqual([{ agent: "sable", state: "acknowledged", reason: null }]);
  }
});

const lead = (state: State, agentId: string, role: "orchestrator" | "builder" | "reviewer", primary = false): State =>
  done(state, { kind: "role", agentId, role, primary, ...rules(state) });
const swap = (state: State, agentId: string, replacementId: string, tasks: string[]): IntentBody => ({ kind: "replace",
  agentId, replacementId, evidence: "The role moved.", tasks: tasks.map(id => on(state, id)), ...rules(state) });

test("a task of a former orchestrator is not sent or changed by it until another one directs it", () => {
  const state = lead(seed("Normal day"), "iris", "builder");
  refused(state, { kind: "deliver", ...on(state, "save-review") }, "unavailable");
  expect(run(state, { kind: "deliver", ...on(state, "save-review") }).outcome).toMatchObject({
    message: expect.stringContaining("Iris directs “Review who can read save files” but is no longer an orchestrator") });
  const by = (actor: string, op: "correct" | "deliver" | "cancel") =>
    advance(structuredClone(state), actor, op, "save-review", task(state, "save-review").version, { text: "Check one platform." });
  expect(() => by("iris", "correct")).toThrow("no longer an orchestrator");
  expect(() => by("iris", "deliver")).toThrow("no longer an orchestrator");
  // It may still stop its task, and the operator may still change it.
  expect(by("iris", "cancel")).toContain("Cancelled");
  expect(by("operator", "correct")).toContain("Changed the instruction");
  const moved = done(state, swap(state, "iris", "rowan", ["save-review"]));
  done(moved, { kind: "deliver", ...on(moved, "save-review") });
});

test("the tasks of a former orchestrator can move while it is active and after it is revoked", () => {
  const left = lead(seed("Normal day"), "iris", "reviewer");
  const gone = done(left, { kind: "revoke", agentId: "iris", ...rules(left) });
  for (const state of [left, gone]) {
    const moved = done(state, swap(state, "iris", "rowan", ["save-review", "demo-1"]));
    for (const id of ["save-review", "demo-1"]) expect(task(moved, id).origin).toBe("rowan");
    // It gave the primary role up before, so nothing but the tasks moves.
    expect(agent(moved, "rowan").primary).toBe(false);
    expect(moved.view.policyVersion).toBe(state.view.policyVersion);
    refused(state, swap(state, "iris", "moss", ["save-review"]), "forbidden");
    refused(state, swap(state, "iris", "wren", ["save-review"]), "forbidden");
  }
  // Without tasks only the holder of the role can be replaced in it.
  refused(left, swap(left, "iris", "rowan", []), "forbidden");
  refused(gone, swap(gone, "iris", "rowan", []), "invalid");
});

test("a former builder hands its tasks to a builder", () => {
  const start = lead(seed("Normal day"), "flint", "reviewer");
  for (const state of [start, done(start, { kind: "revoke", agentId: "flint", ...rules(start) })]) {
    const result = run(state, swap(state, "flint", "sable", ["seam-merge"]));
    expect(result.outcome).toMatchObject({ status: "confirmed", summary:
      "Sable replaced Flint and took over 1 task. It keeps tier B. It must take each task on before work continues." });
    expect(task(result.state, "seam-merge")).toMatchObject({ owner: "sable", phase: "correction" });
  }
});

test("a revoked primary orchestrator hands over its role together with its tasks", () => {
  let state = seed("Normal day");
  state = done(state, { kind: "revoke", agentId: "iris", ...rules(state) });
  expect(state.view.agents.filter(item => item.role === "orchestrator" && item.primary)).toEqual([]);
  refused(state, { kind: "create", task: newTask }, "unavailable");
  state = done(state, swap(state, "iris", "rowan", ["save-review"]));
  expect(agent(state, "rowan").primary).toBe(true);
  done(state, { kind: "create", task: newTask });
  // The role was taken, so the revoked agent does not hold it a second time.
  refused(state, swap(state, "iris", "rowan", []), "invalid");
  // Choosing another primary directly also ends the claim of a revoked one.
  let chosen = seed("Normal day");
  chosen = done(chosen, { kind: "revoke", agentId: "flint", ...rules(chosen) });
  chosen = lead(lead(chosen, "sable", "builder", true), "sable", "builder", false);
  refused(chosen, swap(chosen, "flint", "sable", []), "invalid");
});

test("a replacement that is unknown or ended is refused before its tasks are read", () => {
  const state = seed("Overnight");
  refused(state, swap(state, "flint", "nobody", []), "expired");
  refused(state, swap(state, "flint", "sable", []), "expired");
  refused(state, swap(state, "nobody", "moss", []), "invalid");
  refused(state, swap(state, "nobody", "moss", ["demo-1"]), "forbidden");
  const day = seed("Normal day");
  refused(day, { kind: "handoff", target: "nobody", evidence: "Move.", ...on(day, "seam-merge") }, "expired");
});

test("a route between the present roles narrows a task further and never widens it", () => {
  let state = lead(seed("Normal day"), "iris", "reviewer");
  // Accepted by Flint, from an origin that is a reviewer now. Editing needs no approval at tier B.
  state.view.tasks.find(item => item.id === "seam-merge")!.work = "edit";
  state = done(state, { kind: "route", from: "orchestrator", to: "builder", tier: "C", ...rules(state) });
  expect(task(state, "seam-merge").pending).toBeNull();
  expect(task(state, "save-review").pending).toBeNull();
  state = done(state, { kind: "route", from: "reviewer", to: "builder", tier: "A", ...rules(state) });
  expect(task(state, "seam-merge").pending).toBe("work_approval");
  expect(state.view.approvals.find(item => item.taskId === "seam-merge")!.tier).toBe("A");
  expect(task(state, "save-review").pending).toBe("assignment_approval");
});

test("work that a revoke interrupts is recorded as the act of the operator", () => {
  const start = seed("Normal day");
  const revoke: IntentBody = { kind: "revoke", agentId: "flint", ...rules(start) };
  const lost = run(start, revoke);
  expect(lost.outcome).toMatchObject({ summary: expect.stringContaining("The outcome of 1 running task is unknown now.") });
  const interrupt = (state: State) => state.history.findLast(item => item.taskId === "demo-1")!;
  expect(interrupt(lost.state)).toMatchObject({ actor: "operator", action: "interrupt", evidence: null,
    summary: "Interrupted “Package the canyon map”. Its outcome is unknown." });
  const device = done(start, { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  expect(interrupt(device).actor).toBe("operator");
  // Losing the connection was nobody's decision.
  const away = structuredClone(start);
  setConnected(away, "mobile", false);
  expect(interrupt(away).actor).toBe("service");
});

test("a rejection is recorded as a block with the note and asks again after it is resolved", () => {
  const start = seed("Approvals pending");
  for (const [id, pending] of [["press-kit", "assignment_approval"], ["demo-1", "work_approval"], ["site-publish", "human_check"]] as const) {
    const result = run(start, decision(start, id, false, "Not today."));
    expect(result.outcome).toMatchObject({ summary: `Rejected “${task(start, id).title}”. It is on hold until you resolve it.` });
    const state = result.state;
    expect(task(state, id)).toMatchObject({ hold: "blocked", evidence: "Not today.", pending: null, phase: task(start, id).phase });
    expect(state.history.at(-1)).toMatchObject({ actor: "operator", action: "block", evidence: "Not today.", important: true,
      summary: `“${task(start, id).title}” is blocked.` });
    expect(task(done(state, { kind: "resolve", evidence: "Go on.", ...on(state, id) }), id).pending).toBe(pending);
  }
});

test("a decision names a closed or changed task before it names changed rules", () => {
  const start = seed("Approvals pending");
  const old = { ...decision(start, "demo-1", true), policyVersion: 1 } as IntentBody;
  const closed = done(start, { kind: "cancel", ...on(start, "demo-1") });
  refused(closed, old, "terminal");
  expect(run(start, old).outcome).toMatchObject({ code: "stale", message: expect.stringContaining("access rules") });
});

test("losing trust in a machine leaves its running work with an unknown outcome", () => {
  const state = done(seed("Normal day"), { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  expect(agent(state, "flint").session).toBeNull();
  expect(task(state, "demo-1")).toMatchObject({ phase: "uncertain", owner: "flint", activeRevision: 1 });
  expect(task(state, "seam-merge")).toMatchObject({ phase: "accepted", owner: "flint" });
});

test("a paused or used-up agent takes no new work", () => {
  let state = seed("Normal day");
  state = done(state, { kind: "pause", agentId: "flint", paused: true, ...rules(state) });
  const accept = (from: State) => () => advance(structuredClone(from), "flint", "accept", "export-guide", task(from, "export-guide").version);
  expect(accept(state)).toThrow("cannot take new work");
  state = done(state, { kind: "pause", agentId: "flint", paused: false, ...rules(state) });
  expect(accept(state)()).toContain("accepted");
  agent(state, "flint").usage = { used: 100, limit: 100, unit: "%", resetsAt: null };
  expect(accept(state)).toThrow("cannot take new work");
});

test("a paused or used-up orchestrator hands out nothing new, may still report, and never stops the operator", () => {
  let state = seed("Normal day");
  const offer = (from: State) => () => advance(structuredClone(from), "iris", "deliver", "save-review", task(from, "save-review").version);
  const create = (from: State) => () => createTask(structuredClone(from), "iris", newTask);
  expect(offer(state)()).toContain("Offered");
  expect(create(state)()).toContain("Created");
  agent(state, "iris").usage = { used: 100, limit: 100, unit: "%", resetsAt: null };
  for (const act of [offer, create]) expect(act(state)).toThrow("Iris cannot hand out new work now.");
  agent(state, "iris").usage = null;
  state = done(state, { kind: "pause", agentId: "iris", paused: true, ...rules(state) });
  for (const act of [offer, create]) expect(act(state)).toThrow("Iris cannot hand out new work now.");
  // Stopping work and answering for it is no new work.
  expect(advance(structuredClone(state), "iris", "cancel", "save-review", task(state, "save-review").version)).toContain("Cancelled");
  done(state, { kind: "create", task: newTask });
  done(state, { kind: "deliver", ...on(state, "save-review") });
});

test("the open task limit binds the operator and the agents", () => {
  const state = seed("Normal day");
  const spare = task(state, "compass-icons");
  for (let count = 0; state.view.tasks.filter(item => item.phase !== "completed").length < limits.openTasks + 3; count++) {
    state.view.tasks.push({ ...structuredClone(spare), id: `spare-${count}` });
    state.meta[`spare-${count}`] = structuredClone(state.meta[spare.id]!);
  }
  refused(state, { kind: "create", task: newTask }, "capacity");
  expect(() => createTask(structuredClone(state), "iris", newTask)).toThrow("too many open tasks");
});

test("sessions start, pause, extend and end without losing work", () => {
  let state = seed("Overnight");
  expect(agent(state, "sable").state).toBe("expired");
  state = done(state, { ...extend(state, "sable"), durationMs: 1_800_000 });
  expect(agent(state, "sable")).toMatchObject({ state: "waiting", session: { expires: state.view.now + 1_800_000 } });
  expect(task(state, "launch-page").owner).toBe("sable");
  let day = seed("Normal day");
  day = done(day, grant(day));
  expect(agent(day, "juniper")).toMatchObject({ role: "builder", primary: false, provider: null, reportsTo: "iris" });
  expect(day.view.clients).toEqual([]);
  day = done(day, { kind: "revoke", agentId: "flint", ...rules(day) });
  expect(agent(day, "flint")).toMatchObject({ session: null, primary: false });
  expect(task(day, "demo-1")).toMatchObject({ phase: "uncertain", owner: "flint" });
  expect(day.view.clients).toHaveLength(1);
  // The service forgets a revoked session, so there is nothing to change.
  refused(day, extend(day, "flint"), "unknown_target");
  refused(day, { kind: "tier", agentId: "flint", tier: "A", confirmed: false, ...rules(day) }, "unknown_target");
  refused(day, { kind: "revoke", agentId: "flint", ...rules(day) }, "unknown_target");
  refused(day, { kind: "pause", agentId: "flint", paused: true, ...rules(day) }, "unknown_target");
  refused(day, { kind: "role", agentId: "flint", role: "builder", primary: true, ...rules(day) }, "expired");
});

test("a session of 7 days is allowed at every tier, one moment more is not, and C needs its confirmation", () => {
  const week = 604_800_000;
  for (const tier of ["A", "B", "C"] as const) {
    const start = seed("Laptop offline");
    const body = { ...grant(start), tier, confirmed: tier === "C", durationMs: week } as const;
    refused(start, { ...body, durationMs: week + 1 as typeof week }, "invalid");
    if (tier === "C") refused(start, { ...body, confirmed: false }, "confirmation_required");
    const state = done(start, body);
    expect(agent(state, "juniper")).toMatchObject({ tier, session: { expires: state.view.now + week } });
    expect(state.history.at(-1)!.summary).toMatch(/for 7 days\.$/);
    refused(state, { ...extend(state, "juniper"), durationMs: week + 1 as typeof week }, "invalid");
    const longer = done(state, { ...extend(state, "juniper"), durationMs: week });
    expect(longer.history.at(-1)!.summary).toBe("The working session of Juniper now ends in 7 days.");
  }
});

test("an expired tier C session returns only with an explicit confirmation", () => {
  let state = seed("Overnight");
  expect(agent(state, "wren")).toMatchObject({ state: "expired", tier: "B" });
  // Lower tiers return as before.
  done(state, extend(state, "wren"));
  state = done(state, { kind: "tier", agentId: "wren", tier: "C", confirmed: true, ...rules(state) });
  refused(state, extend(state, "wren"), "confirmation_required");
  expect(run(state, extend(state, "wren")).outcome).toMatchObject({ message: expect.stringContaining("Wren has ended") });
  state = done(state, extend(state, "wren", true));
  expect(agent(state, "wren")).toMatchObject({ state: "waiting", tier: "C", session: { expires: state.view.now + 7_200_000 } });
  // A session that still runs keeps what was confirmed for it.
  done(state, extend(state, "wren"));
  // The length is checked first, and revoked access never returns this way.
  refused(state, { ...extend(state, "wren", true), durationMs: 5 as 7_200_000 }, "invalid");
  state = done(state, { kind: "revoke", agentId: "wren", ...rules(state) });
  refused(state, extend(state, "wren", true), "unknown_target");
});

test("pausing and revoking are never refused as stale, but giving back is", () => {
  const start = seed("Normal day");
  const old = { policyVersion: 1 };
  const paused = done(start, { kind: "pause", agentId: "moss", paused: true, ...old });
  expect(agent(paused, "moss").session!.paused).toBe(true);
  expect(paused.view.policyVersion).toBe(start.view.policyVersion + 1);
  refused(paused, { kind: "pause", agentId: "moss", paused: false, ...old }, "stale");
  refused(paused, { kind: "pause", agentId: "moss", paused: false, ...rules(start) }, "stale");
  done(paused, { kind: "pause", agentId: "moss", paused: false, ...rules(paused) });
  const revoked = done(paused, { kind: "revoke", agentId: "flint", ...old });
  expect(agent(revoked, "flint").session).toBeNull();
  // Everything that grants or widens authority still names the rules that were seen.
  const widening: IntentBody[] = [
    { kind: "freeze", enabled: false, ...old }, { ...grant(start), ...old }, { ...extend(start, "moss"), ...old },
    { kind: "tier", agentId: "moss", tier: "B", confirmed: false, ...old },
    { kind: "role", agentId: "moss", role: "builder", primary: true, ...old },
    { kind: "route", from: "builder", to: "reviewer", tier: null, ...old },
    { kind: "replace", agentId: "flint", replacementId: "sable", evidence: "Rest.", tasks: [], ...old }
  ];
  for (const body of widening) refused(start, body, "stale");
});

const machine = (state: State, id: string) => state.view.machines.find(item => item.id === id)!;
const warningOf = (state: State, id: string) =>
  ({ fingerprint: machine(state, id).identityWarning!.fingerprint, firstAt: machine(state, id).identityWarning!.firstAt });
const decideKey = (state: State, id: string, fingerprint: string | null, warning = warningOf(state, id)): IntentBody =>
  ({ kind: "device", machineId: id, action: "accept_change", fingerprint, warning });
const shown = (from: State, id: string) => {
  const state = structuredClone(from);
  presentOtherKey(state, id);
  return state;
};

test("another key warns without touching the approved connection, and keeping the identity ends it", () => {
  const start = seed("Normal day");
  let state = shown(shown(start, "mobile"), "mobile");
  expect(machine(state, "mobile")).toMatchObject({ trust: "paired", connected: true, fingerprint: "b83f-1d06-ce47",
    identityWarning: { attempts: 2, firstAt: start.view.now, lastAt: start.view.now } });
  // Sessions and running work go on.
  expect(state.view.agents).toEqual(start.view.agents);
  expect(task(state, "demo-1").phase).toBe("running");
  // Away, only the other key is left to see. Back, the approved one works again.
  setConnected(state, "mobile", false);
  expect(machine(state, "mobile").trust).toBe("changed");
  setConnected(state, "mobile", true);
  expect(machine(state, "mobile")).toMatchObject({ trust: "paired", identityWarning: { attempts: 2 } });
  state = done(state, decideKey(state, "mobile", "b83f-1d06-ce47"));
  expect(machine(state, "mobile")).toMatchObject({ trust: "paired", connected: true, fingerprint: "b83f-1d06-ce47",
    presentedFingerprint: null, identityWarning: null });
});

test("a decision must name the open warning, and an older one changes nothing", () => {
  const before = shown(seed("Normal day"), "mobile");
  const old = warningOf(before, "mobile");
  const state = shown(before, "mobile");
  const now = warningOf(state, "mobile");
  expect(now.fingerprint).not.toBe(old.fingerprint);
  for (const key of [machine(state, "mobile").fingerprint!, now.fingerprint]) {
    refused(state, decideKey(state, "mobile", key, old), "stale");
    refused(state, decideKey(state, "mobile", key, { ...now, firstAt: now.firstAt - 1 }), "stale");
    refused(state, { kind: "device", machineId: "mobile", action: "accept_change", fingerprint: key }, "stale");
  }
  refused(state, decideKey(state, "mobile", old.fingerprint), "conflict");
  // Nothing is open any more, so the same answer comes too late.
  const settled = done(state, decideKey(state, "mobile", "b83f-1d06-ce47"));
  refused(settled, decideKey(state, "mobile", now.fingerprint), "stale");
  // Trusting a new machine answers no warning.
  refused(state, { kind: "device", machineId: "bench", action: "trust", fingerprint: "e410-6a7b-03fd", warning: now }, "stale");
});

test("an accepted new key ends the old connection, and the replaced key never counts again", () => {
  let state = shown(seed("Normal day"), "mobile");
  const next = machine(state, "mobile").presentedFingerprint!;
  state = done(state, decideKey(state, "mobile", next));
  expect(machine(state, "mobile")).toMatchObject({ trust: "paired", fingerprint: next, identityWarning: null });
  // The sessions belonged to the old key. Their running work is unknown now. Heron had no work,
  // so it is not on the list any more.
  expect(state.view.agents.filter(item => item.machine === "mobile").map(item => [item.id, item.session])).toEqual([["flint", null]]);
  expect(task(state, "demo-1").phase).toBe("uncertain");
  expect(state.history.some(item => item.summary.includes("2 working sessions ended."))).toBe(true);
  refused(state, { kind: "pause", agentId: "flint", paused: true, ...rules(state) }, "unknown_target");
  state = shown(state, "mobile");
  machine(state, "mobile").presentedFingerprint = "b83f-1d06-ce47";
  refused(state, decideKey(state, "mobile", "b83f-1d06-ce47"), "stale");
  // Removing trust ends the warning too, and forgetting lifts the block.
  state = done(state, { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  expect(machine(state, "mobile")).toMatchObject({ trust: "revoked", identityWarning: null, presentedFingerprint: null });
  const forgot = run(state, { kind: "device", machineId: "mobile", action: "forget", fingerprint: null });
  expect(forgot.outcome).toMatchObject({ status: "confirmed", summary: expect.stringContaining("The block on its key ends.") });
  expect(forgot.state.replacedKeys).toEqual({});
});

test("an approval that was not confirmed: keeping ends only the warning, and the same key is approved after it", () => {
  let state = shown(seed("Normal day"), "mobile");
  const key = "b83f-1d06-ce47";
  Object.assign(machine(state, "mobile"), { trust: "changed", connected: false, presentedFingerprint: key });
  refused(state, decideKey(state, "mobile", warningOf(state, "mobile").fingerprint), "conflict");
  state = done(state, decideKey(state, "mobile", key));
  expect(machine(state, "mobile")).toMatchObject({ trust: "changed", connected: false, presentedFingerprint: key, identityWarning: null });
  // The recorded key is no new identity.
  const again = run(state, { kind: "device", machineId: "mobile", action: "accept_change", fingerprint: key });
  expect(again.outcome).toMatchObject({ status: "confirmed", summary: expect.stringMatching(/^Approved Build laptop again\. /) });
  state = again.state;
  expect(state.history.at(-1)!.summary).toMatch(/^Approved Build laptop again\. /);
  expect(machine(state, "mobile")).toMatchObject({ trust: "paired", fingerprint: key });
  expect(state.replacedKeys).toEqual({});
});

test("while pairing is off the identity can be kept, trust removed and a machine forgotten, and nothing else", () => {
  const state = shown(seed("Normal day"), "mobile");
  state.view.capabilities.device = { available: false, reason: "Machine pairing is off." };
  const { fingerprint } = warningOf(state, "mobile");
  refused(state, decideKey(state, "mobile", fingerprint), "unavailable");
  refused(state, { kind: "device", machineId: "mobile", action: "own", fingerprint: "b83f-1d06-ce47" }, "unavailable");
  refused(state, { kind: "device", machineId: "mobile", action: "forget", fingerprint: null }, "conflict");
  const removed = done(state, { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null });
  expect(machine(removed, "mobile").trust).toBe("revoked");
  refused(removed, { kind: "device", machineId: "mobile", action: "trust", fingerprint: "b83f-1d06-ce47" }, "unavailable");
  const forgotten = done(removed, { kind: "device", machineId: "mobile", action: "forget", fingerprint: null });
  expect(forgotten.view.machines.some(item => item.id === "mobile")).toBe(false);
  refused(state, decideKey(state, "mobile", "b83f-1d06-ce47", { fingerprint, firstAt: 1 }), "stale");
  expect(machine(done(state, decideKey(state, "mobile", "b83f-1d06-ce47")), "mobile").identityWarning).toBeNull();
});

test("the history tells the life of a warning in fingerprints and counts, and a flood adds little", () => {
  const told = (state: State) => state.history.filter(item => item.action === "identity_warning").map(item => [item.actor, item.summary]);
  let state = seed("Normal day");
  const old = told(state).length;
  for (let count = 0; count < 11; count++) state = shown(state, "mobile");
  const key = warningOf(state, "mobile").fingerprint;
  const kept = done(state, decideKey(state, "mobile", "b83f-1d06-ce47"));
  expect(told(kept).slice(old)).toEqual([
    ["service", expect.stringMatching(/^Another key \([0-9a-f-]+\) claims to be Build laptop\. The recorded key is b83f-1d06-ce47\. It was not let in\.$/)],
    ["service", expect.stringMatching(/^Another key claimed to be Build laptop again, 10 attempts so far, last with /)],
    ["operator", `The identity warning of Build laptop ended after 11 attempts. The recorded key b83f-1d06-ce47 was kept, not ${key}.`]
  ]);
  expect(told(done(state, decideKey(state, "mobile", key))).at(-1)).toEqual(["operator",
    `The identity warning of Build laptop ended after 11 attempts. The key ${key} was accepted instead of b83f-1d06-ce47.`]);
  expect(told(done(state, { kind: "device", machineId: "mobile", action: "revoke", fingerprint: null })).at(-1)).toEqual(["operator",
    `The identity warning of Build laptop about ${key} ended after 11 attempts, because its trust was removed.`]);
});

test("devices need a matching fingerprint and never bring a session", () => {
  let state = seed("Conflicting instructions");
  const act = (machineId: string, action: "trust" | "accept_change" | "revoke" | "forget", fingerprint: string | null = null): IntentBody =>
    ({ kind: "device", machineId, action, fingerprint, ...(action === "accept_change" ? { warning: warningOf(state, machineId) } : {}) });
  refused(state, act("render", "accept_change"), "confirmation_required");
  refused(state, act("studio", "revoke"), "forbidden");
  refused(state, act("remote", "forget"), "conflict");
  const agents = state.view.agents;
  state = done(state, act("render", "accept_change", "5b07-fe19-d6a2"));
  expect(state.view.agents).toEqual(agents);
  state = done(state, act("remote", "revoke"));
  // Moss had no work, so it is not on the list any more. Rowan stays for the tasks that it directs.
  expect(state.view.agents.map(item => item.id)).not.toContain("moss");
  expect(agent(state, "rowan").session).toBeNull();
  state = done(state, act("remote", "forget"));
  expect(state.view.machines.some(machine => machine.id === "remote")).toBe(false);
  expect(agent(state, "rowan").machine).toBeNull();
  // Its credential store does not answer. Trust can be taken away all the same.
  expect(machine(done(seed("Overnight"), act("render", "revoke")), "render").trust).toBe("revoked");
});

test("messages report each recipient honestly", () => {
  const away = seed("Laptop offline");
  let state = done(away, say("", { to: { kind: "group", ids: ["flint", "heron", "wren"] } }));
  const results = () => state.view.messages.at(-1)!.deliveries.map(item => item.state);
  expect(results()).toEqual(["queued", "unsupported", "queued"]);
  state = step(state)!.state;
  expect(results()).toEqual(["queued", "unsupported", "delivered"]);
  state = step(state)!.state;
  expect(results()).toEqual(["queued", "unsupported", "acknowledged"]);
  expect(step(state)).toBeNull();
  expect(state.history.find(item => item.id === state.view.messages.at(-1)!.id)!.deliveries)
    .toEqual(state.view.messages.at(-1)!.deliveries);
});

test("a message to a role goes only to its primary agent", () => {
  const to = (role: string) => say("", { to: { kind: "role", role } });
  const sent = (state: State) => state.view.messages.at(-1)!.deliveries;
  let state = done(seed("Normal day"), to("builder"));
  expect(sent(state).map(item => item.agent)).toEqual(["flint"]);
  // An ended session keeps the role, so nobody else receives the message.
  expect(sent(done(seed("Overnight"), to("reviewer")))).toMatchObject([{ agent: "wren", state: "queued",
    reason: expect.stringContaining("has ended") }]);
  state = done(state, { kind: "role", agentId: "flint", role: "builder", primary: false, ...rules(state) });
  // Nobody holds the role, so its text waits and names no agent.
  const waits = run(state, to("builder"));
  expect(waits.outcome).toMatchObject({ status: "confirmed", summary: "Recorded for the next primary builder. 1 waiting to be sent." });
  expect(sent(waits.state)).toEqual([{ agent: "next primary builder", state: "queued",
    reason: "No agent is the primary builder now. It is sent after you choose one." }]);
  state = done(state, { kind: "role", agentId: "sable", role: "builder", primary: true, ...rules(state) });
  expect(sent(done(state, to("builder"))).map(item => item.agent)).toEqual(["sable"]);
});

test("a waiting role message follows the role to its new primary agent", () => {
  const toBuilders = say("", { to: { kind: "role", role: "builder" } });
  let state = done(seed("Normal day"), freeze(seed("Normal day"), true));
  state = done(state, toBuilders);
  const id = state.view.messages.at(-1)!.id;
  const sent = (from: State) => from.view.messages.find(item => item.id === id)!.deliveries;
  expect(sent(state)).toMatchObject([{ agent: "flint", state: "queued" }]);
  const replaced = run(state, { kind: "replace", agentId: "flint", replacementId: "sable", evidence: "Flint rests.",
    tasks: [], ...rules(state) });
  expect(replaced.outcome).toMatchObject({ status: "confirmed",
    summary: expect.stringMatching(/took over 0 tasks\. It keeps tier B\. 1 waiting message for the builder role now goes to Sable\.$/) });
  state = replaced.state;
  expect(sent(state)).toEqual([{ agent: "sable", state: "queued", reason: expect.stringContaining("frozen") }]);
  expect(state.history.at(-1)).toMatchObject({ actor: "service", category: "message", action: "transfer", important: true,
    summary: "Moved a waiting message for the builder role from Flint to Sable.", deliveries: sent(state) });
  expect(state.history.find(item => item.id === id)!.deliveries).toEqual(sent(state));
  state = done(state, freeze(state, false));
  for (let next = step(state); next; next = step(state)) state = next.state;
  expect(sent(state)).toEqual([{ agent: "sable", state: "acknowledged", reason: null }]);
});

test("a new session that becomes primary takes over what waited for an ended one", () => {
  let state = done(seed("Overnight"), say("", { to: { kind: "role", role: "reviewer" } }));
  const sent = () => state.view.messages.at(-1)!.deliveries;
  expect(sent()).toMatchObject([{ agent: "wren", state: "queued", reason: expect.stringContaining("has ended") }]);
  const before = state.history.length;
  state = done(state, { ...grant(state), role: "reviewer" });
  expect(agent(state, "juniper").primary).toBe(true);
  expect(sent()).toEqual([{ agent: "juniper", state: "queued", reason: "It is not known whether this agent is connected." }]);
  expect(state.history.slice(before).map(item => item.action)).toEqual(["grant", "transfer"]);
  // A supporting session takes nothing over.
  const day = done(seed("Normal day"), freeze(seed("Normal day"), true));
  const told = done(day, say("", { to: { kind: "role", role: "builder" } }));
  const joined = done(told, grant(told));
  expect(joined.view.messages.at(-1)!.deliveries).toMatchObject([{ agent: "flint", state: "queued" }]);
  expect(joined.history.at(-1)!.action).toBe("grant");
});

test("a role message waits while its role has no primary agent, then goes to the one chosen", () => {
  let state = done(seed("Laptop offline"), say("", { to: { kind: "role", role: "builder" } }));
  const sent = () => state.view.messages.at(-1)!.deliveries;
  expect(sent()).toMatchObject([{ agent: "flint", state: "queued", reason: held.offline }]);
  state = done(state, { kind: "role", agentId: "flint", role: "builder", primary: false, ...rules(state) });
  // The laptop returns, but Flint no longer speaks for the builders.
  setConnected(state, "mobile", true);
  const settle = () => { for (let next = step(state); next; next = step(state)) state = next.state; };
  settle();
  expect(sent()).toEqual([{ agent: "flint", state: "queued", reason: "No agent is the primary builder now. It is sent after you choose one." }]);
  // Everything else that waited for the laptop did arrive.
  expect(state.view.messages.flatMap(item => item.deliveries).filter(item => item.state === "queued")).toHaveLength(1);
  state = done(state, { kind: "role", agentId: "sable", role: "builder", primary: true, ...rules(state) });
  expect(sent()).toEqual([{ agent: "sable", state: "queued", reason: null }]);
  settle();
  expect(sent()).toEqual([{ agent: "sable", state: "acknowledged", reason: null }]);
  // A message to one agent stays with that agent.
  let direct = done(seed("Laptop offline"), say("flint"));
  direct = done(direct, { kind: "replace", agentId: "flint", replacementId: "sable", evidence: "The laptop is away.",
    tasks: [], ...rules(direct) });
  expect(direct.view.messages.at(-1)!.deliveries).toMatchObject([{ agent: "flint", state: "queued" }]);
});

const toBuilders = () => say("", { to: { kind: "role", role: "builder" } });
const settled = (state: State) => {
  for (let next = step(state); next; next = step(state)) state = next.state;
  return state;
};

test("text for a role that nobody holds goes once to the next primary and never to a former holder", () => {
  let state = settled(done(lead(seed("Normal day"), "flint", "builder"), toBuilders()));
  const { id } = state.view.messages.at(-1)!;
  const sent = () => state.view.messages.find(item => item.id === id)!.deliveries;
  expect(sent()).toMatchObject([{ agent: "next primary builder", state: "queued" }]);
  const result = run(state, { kind: "role", agentId: "sable", role: "builder", primary: true, ...rules(state) });
  expect(result.outcome).toMatchObject({ summary: expect.stringContaining("1 waiting message for the builder role now goes to Sable.") });
  expect(result.state.history.at(-1)!.summary).toBe("Moved a waiting message for the builder role to Sable.");
  state = settled(result.state);
  expect(sent()).toEqual([{ agent: "sable", state: "acknowledged", reason: null }]);
  // It has left, so the primary after that one does not get it again and nothing is announced.
  const later = run(state, { kind: "role", agentId: "flint", role: "builder", primary: true, ...rules(state) });
  expect((later.outcome as Extract<Outcome, { status: "confirmed" }>).summary).not.toContain("waiting message");
  state = settled(later.state);
  expect(sent()).toEqual([{ agent: "sable", state: "acknowledged", reason: null }]);
});

test("text for a role whose session ended goes to the next primary, or to the same one after it is extended", () => {
  const state = done(seed("Overnight"), say("", { to: { kind: "role", role: "reviewer" } }));
  const sent = (from: State) => from.view.messages.at(-1)!.deliveries;
  expect(sent(settled(state))).toEqual([{ agent: "wren", state: "queued",
    reason: "The working session of Wren has ended. It is sent after you extend it or choose another primary reviewer." }]);
  expect(sent(settled(done(state, extend(state, "wren"))))).toMatchObject([{ agent: "wren", state: "acknowledged" }]);
});

test("a primary that cannot receive text does not end the wait of its role", () => {
  let state = done(lead(seed("Normal day"), "flint", "builder"), toBuilders());
  state = settled(lead(state, "heron", "builder", true));
  expect(state.view.messages.at(-1)!.deliveries).toMatchObject([{ agent: "heron", state: "queued",
    reason: expect.stringContaining("This message waits for another primary builder.") }]);
  state = settled(lead(state, "sable", "builder", true));
  expect(state.view.messages.at(-1)!.deliveries).toMatchObject([{ agent: "sable", state: "acknowledged" }]);
});

test("text that waited longer than two hours fails visibly and is never sent late", () => {
  const start = done(lead(seed("Normal day"), "flint", "builder"), toBuilders());
  const { id, at } = start.view.messages.at(-1)!;
  const sent = (state: State) => state.view.messages.find(item => item.id === id)!.deliveries;
  const waited = (ms: number) => {
    const state = structuredClone(start);
    state.view.now = at + ms;
    // Longer than the wait, so only the age of the text decides.
    for (const { session } of state.view.agents) if (session) session.expires = at + 2 * maxHoldMs;
    return state;
  };
  // In time: an action takes one second and each step five.
  const inTime = lead(waited(maxHoldMs - 10_000), "sable", "builder", true);
  expect(sent(step(inTime)!.state)).toMatchObject([{ agent: "sable", state: "delivered" }]);
  const failed = [{ agent: "next primary builder", state: "failed",
    reason: "Not sent. It waited longer than a message may wait. Send it again if it still applies." }];
  // It fails by itself, also while everything is frozen.
  for (const state of [waited(maxHoldMs), done(waited(maxHoldMs - 2_000), freeze(start, true))]) {
    const late = step(state)!;
    expect(late.kind).toBe("message");
    expect(late.state.view.version).toBe(state.view.version + 1);
    expect(sent(late.state)).toEqual(failed);
    expect(late.state.history.find(item => item.id === id)).toMatchObject({ important: true, deliveries: failed });
  }
  // A new primary that comes too late gets nothing, and the answer promises nothing.
  const result = run(waited(maxHoldMs), { kind: "role", agentId: "sable", role: "builder", primary: true, ...rules(start) });
  expect((result.outcome as Extract<Outcome, { status: "confirmed" }>).summary).not.toContain("waiting message");
  expect(sent(settled(result.state))).toEqual(failed);
  // Between the action and the next step it can still become too old.
  const close = lead(waited(maxHoldMs - 3_000), "sable", "builder", true);
  expect(sent(close)).toMatchObject([{ agent: "sable", state: "queued" }]);
  expect(sent(settled(close))).toMatchObject([{ agent: "sable", state: "failed" }]);
});

test("the oldest closed tasks leave the view, are counted and stay in history", () => {
  const start = seed("Normal day");
  const closed = (state: State) => state.view.tasks.filter(item => ["completed", "cancelled", "failed", "superseded"].includes(item.phase));
  const open = start.view.tasks.length - closed(start).length;
  expect(closed(start).map(item => item.id).sort()).toEqual(["canyon-terrain", "old-minimap", "press-kit", "seam-fix"]);
  let state = start;
  for (let count = 1; count <= limits.closedTasks; count++) {
    state = done(state, { kind: "create", task: { ...newTask, title: `Extra sound ${count}` } });
    const added = state.view.tasks.at(-1)!;
    state = done(state, { kind: "cancel", taskId: added.id, taskVersion: added.version });
    expect(closed(state).length).toBeLessThanOrEqual(limits.closedTasks);
    expect(state.view.omitted.tasks).toBe(Math.max(0, count + 4 - limits.closedTasks));
  }
  expect(state.view.omitted).toEqual({ tasks: 4, messages: 0 });
  expect(closed(state)).toHaveLength(limits.closedTasks);
  expect(state.view.tasks).toHaveLength(open + limits.closedTasks);
  const ids = state.view.tasks.map(item => item.id);
  // Open work still requires these two, so they outlive newer closed tasks.
  expect(ids).toEqual(expect.arrayContaining(["canyon-terrain", "seam-fix"]));
  expect(ids).not.toContain("old-minimap");
  expect(ids).not.toContain("press-kit");
  const titles = state.view.tasks.map(item => item.title);
  expect(titles).not.toContain("Extra sound 2");
  expect(titles).toContain("Extra sound 3");
  for (const item of state.view.tasks) for (const required of item.requires) expect(ids).toContain(required);
  expect(state.following.every(followed => ids.includes(followed))).toBe(true);
  expect(Object.keys(state.meta).sort()).toEqual([...ids].sort());
  expect(state.history.some(item => item.taskId === "old-minimap" && item.action === "supersede")).toBe(true);
  refused(state, { kind: "cancel", taskId: "old-minimap", taskVersion: 1 }, "unknown_target");
  refused(state, say("flint", { taskId: "press-kit" }), "unknown_target");
  // Whatever happened before, the seed is the same again.
  expect(seed("Normal day")).toEqual(start);
  expect(start.view.omitted).toEqual({ tasks: 0, messages: 0 });
});

test("a task that leaves the view as it closes is not followed", () => {
  let state = seed("Normal day");
  // Open work requires every other closed task, so the newest closed one leaves first.
  const spare = task(state, "seam-fix");
  for (let count = state.view.tasks.filter(item => ["completed", "cancelled", "superseded"].includes(item.phase)).length;
    count < limits.closedTasks; count++) {
    state.view.tasks.push({ ...structuredClone(spare), id: `spare-${count}` });
    state.meta[`spare-${count}`] = structuredClone(state.meta[spare.id]!);
  }
  task(state, "seam-merge").requires = state.view.tasks.filter(item => item.phase !== "created").map(item => item.id);
  state = done(state, { kind: "cancel", ...on(state, "compass-icons") });
  expect(task(state, "compass-icons")).toBeUndefined();
  expect(state.following).toEqual([]);
  const away = structuredClone(state);
  setConnected(away, "mobile", false);
  expect(agent(away, "flint").state).toBe("offline");
  done(state, { kind: "revoke", agentId: "flint", ...rules(state) });
});

test("a message has at most 1600 characters", () => {
  const state = seed("Normal day");
  done(state, say("flint", { text: "x".repeat(1_600) }));
  refused(state, say("flint", { text: "x".repeat(1_601) }), "invalid");
});

test("a delivered task is taken on, done and checked by simulated agents", () => {
  let state = seed("Normal day");
  // Three attempts are already open, so the new one has to wait.
  state = done(state, { kind: "deliver", ...on(state, "compass-icons") });
  state = step(state)!.state;
  expect(task(state, "compass-icons")).toMatchObject({ phase: "accepted", owner: "flint" });
  expect(step(state)).toBeNull();
  state = done(state, { kind: "cancel", ...on(state, "load-stall") });
  state = done(state, { kind: "reconcile", outcome: "stopped", evidence: "Ended.", ...on(state, "load-stall") });
  for (let next = step(state); next; next = step(state)) state = next.state;
  expect(task(state, "compass-icons").phase).toBe("verification");
  state = done(state, { kind: "verify", evidence: "Readable at 24 pixels.", ...on(state, "compass-icons") });
  expect(task(state, "compass-icons").phase).toBe("completed");
});

test("malformed input is refused without an exception", () => {
  const state = seed("Normal day");
  for (const body of [{ kind: "shell", text: "x" }, { kind: "create" }, { kind: "message", to: null, text: "x" }]) {
    expect(run(state, body as unknown as IntentBody).outcome.status).toBe("denied");
  }
  expect(run(state, say("flint"), "").outcome).toMatchObject({ code: "invalid" });
  // A kind named like a built-in member is unsupported, with a reason.
  for (const kind of ["constructor", "__proto__", "toString"]) {
    refused(state, { kind } as unknown as IntentBody, "unavailable");
  }
});

test("text for a paused or used-up agent waits and is sent once after that", () => {
  const used = { used: 100, limit: 100, unit: "%", resetsAt: null };
  const holds: [string, (state: State, on: boolean) => State][] = [
    [held.paused,
      (state, paused) => done(state, { kind: "pause", agentId: "flint", paused, ...rules(state) })],
    [held.usage, (from, on) => {
      const state = structuredClone(from);
      agent(state, "flint").usage = on ? used : null;
      return state;
    }]
  ];
  for (const [reason, hold] of holds) {
    for (const to of [{ kind: "agent", id: "flint" }, { kind: "role", role: "builder" }]) {
      let state = hold(seed("Normal day"), true);
      const result = run(state, say("", { to }));
      expect(result.outcome).toMatchObject({ status: "confirmed", summary: expect.stringContaining("1 waiting to be sent") });
      state = settled(result.state);
      const { id } = state.view.messages.at(-1)!;
      const sent = () => state.view.messages.find(item => item.id === id)!.deliveries;
      expect(sent()).toEqual([{ agent: "flint", state: "queued", reason }]);
      state = settled(hold(state, false));
      expect(sent()).toEqual([{ agent: "flint", state: "acknowledged", reason: null }]);
      // It has left, so another hold does not take it back.
      state = settled(hold(state, true));
      expect(sent()).toEqual([{ agent: "flint", state: "acknowledged", reason: null }]);
    }
    // What it got before the hold can still be answered.
    let state = step(done(seed("Normal day"), say("flint")))!.state;
    expect(state.view.messages.at(-1)!.deliveries).toMatchObject([{ state: "delivered" }]);
    const { id } = state.view.messages.at(-1)!;
    state = settled(hold(state, true));
    expect(state.view.messages.find(item => item.id === id)!.deliveries).toMatchObject([{ state: "acknowledged" }]);
  }
});

test("an approval request keeps the time it was made until it is a new request", () => {
  let state = seed("Approvals pending");
  const asked = (id: string) => state.view.approvals.find(item => item.taskId === id)?.requestedAt;
  const later = () => { state = structuredClone(state); state.view.now += 60_000; };
  const first = asked("demo-1")!;
  expect(first).toBeLessThan(state.view.now);
  // The session ends and returns. The question stayed.
  later();
  const { owner } = task(state, "demo-1");
  agent(state, owner!).session!.expires = state.view.now;
  state = done(state, extend(state, owner!));
  expect(asked("demo-1")).toBe(first);
  // Another orchestrator changes the task, and the operator is still asked the same.
  later();
  expect(task(state, "demo-1").origin).toBe("iris");
  state = structuredClone(state);
  advance(state, "operator", "transferOrigin", "demo-1", task(state, "demo-1").version, { target: "rowan", text: "Iris rests." });
  derive(state);
  expect(task(state, "demo-1")).toMatchObject({ origin: "rowan", changedAt: state.view.now });
  expect(asked("demo-1")).toBe(first);
  // A new instruction is a new request.
  later();
  state = done(state, { kind: "correct", instruction: "Use three pictures.", ...on(state, "press-kit") });
  expect(asked("press-kit")).toBe(state.view.now);
});

test("a waiting text gives the reason that the service gives first", () => {
  const away = seed("Laptop offline");
  const reason = (state: State) => state.view.messages.at(-1)!.deliveries[0]!.reason;
  const flint = (change: (state: State) => void) => {
    const state = structuredClone(away);
    change(state);
    return reason(done(state, say("flint")));
  };
  const pause = (state: State) => { agent(state, "flint").session!.paused = true; };
  const distrust = (state: State) => { state.view.machines.find(item => item.id === "mobile")!.trust = "changed"; };
  expect(flint(() => {})).toBe(held.offline);
  expect(flint(distrust)).toBe(held.untrusted);
  expect(flint(state => { distrust(state); pause(state); })).toBe(held.paused);
  expect(flint(pause)).toBe(held.paused);
  expect(flint(state => { pause(state); state.view.frozen = true; })).toBe(held.frozen);
});

test("a second text to one agent waits its turn, and both arrive in order", () => {
  let state = done(done(seed("Normal day"), say("sable", { text: "First" })), say("sable", { text: "Second" }));
  const both = () => state.view.messages.slice(-2).map(item => item.deliveries[0]!);
  expect(both()).toEqual([{ agent: "sable", state: "queued", reason: null }, { agent: "sable", state: "queued", reason: held.busy }]);
  state = step(state)!.state;
  expect(both().map(item => item.state)).toEqual(["delivered", "queued"]);
  state = settled(state);
  expect(both()).toEqual(Array(2).fill({ agent: "sable", state: "acknowledged", reason: null }));
});

test("a confirmed text that looks like a secret stays on this computer and with its reader, as in the service", () => {
  const text = "Use gh" + "p_" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123";
  let state = seed("Normal day");
  const here = state.view.agents.find(item => item.machine === "studio" && item.role === "builder" && item.session)!;
  const sure = (...ids: string[]) => ({ text, secretConfirmedFor: ids });
  refused(state, say(here.id, { text }), "invalid");
  refused(state, say("flint", sure("flint")), "forbidden");
  refused(state, { ...say("flint", sure("flint", here.id)), to: { kind: "group", ids: ["flint", here.id] } } as IntentBody, "forbidden");
  const sent = done(state, say(here.id, sure(here.id)));
  expect(sent.view.messages.at(-1)).toMatchObject({ text, secretConfirmed: true });
  expect(sent.history.at(-1)).toMatchObject({ summary: text, evidence: secretEvidence });
  // A confirmation of an ordinary text leaves no trace.
  expect(done(state, say(here.id, { secretConfirmedFor: [here.id] })).view.messages.at(-1)).not.toHaveProperty("secretConfirmed");

  const lead = (id: string): IntentBody => ({ kind: "role", agentId: id, role: "builder", primary: true, ...rules(state) });
  state = done(state, lead(here.id));
  const toRole = (id: string, more = ""): IntentBody => ({ ...say(id, { ...sure(id), text: text + more }), to: { kind: "role", role: "builder" } } as IntentBody);
  refused(state, toRole("flint"), "stale");
  expect(run(state, toRole("flint")).outcome).toMatchObject({ message: secretOtherReaders });
  for (const more of ["", " Two.", " Three."]) state = done(state, toRole(here.id, more));
  // Any move ends every one of them at once, and the role does not bring them back.
  const next = state.view.agents.find(item => item.id !== here.id && item.role === "builder" && item.session)!;
  state = done(state, lead(next.id));
  const waited = () => state.view.messages.filter(message => message.text.startsWith(text)).map(message => message.deliveries);
  const failed = Array(3).fill([{ agent: here.id, state: "failed", reason: secretMoved }]);
  expect(waited()).toEqual(failed);
  expect(state.history.filter(entry => entry.summary.startsWith(text)).map(entry => entry.important)).toEqual([true, true, true]);
  state = done(state, lead(here.id));
  for (let times = 0; times < 3; times++) state = step(state)?.state ?? state;
  expect(waited()).toEqual(failed);
  // It waits for the agent that was named, also when nobody holds the role, and never for the next one.
  state = done(state, toRole(here.id, " Four."));
  const fourth = () => state.view.messages.find(message => message.text === `${text} Four.`)!.deliveries;
  // Nobody holds it, so nobody can be named.
  state = done(state, { kind: "revoke", agentId: here.id, ...rules(state) });
  for (let times = 0; times < 9; times++) state = step(state)?.state ?? state;
  expect(fourth()).toEqual([{ agent: here.id, state: "queued", reason: secretWaits("builder") }]);
  const vacated = state;
  state = done(state, lead(next.id));
  expect(fourth()).toEqual([{ agent: here.id, state: "failed", reason: secretMoved }]);
  state = vacated;
  refused(state, toRole(here.id), "unavailable");
  expect(run(state, toRole(here.id)).outcome).toMatchObject({ message: secretNeedsReader("builder") });
});

const listed = (state: State) => state.view.agents.map(item => item.id);

// The listing rule of overview() in src/task-service.ts, which the preview follows.
test("a chat stays on the list only while something holds it", () => {
  const start = seed("Overnight");
  // Ended working sessions that something holds: a task of its own, and a primary place.
  expect(agent(start, "sable")).toMatchObject({ primary: false, session: { expires: expect.any(Number) } });
  expect(agent(start, "sable").session!.expires).toBeLessThan(start.view.now);
  expect(agent(start, "wren")).toMatchObject({ primary: true });
  expect(agent(start, "wren").session!.expires).toBeLessThan(start.view.now);

  // Heron and Wren own and direct nothing.
  let state = done(start, { kind: "revoke", agentId: "heron", ...rules(start) });
  expect(listed(state)).not.toContain("heron");
  expect(state.view.past).toEqual([{ id: "heron", name: "Heron" }]);
  state = done(state, { kind: "revoke", agentId: "wren", ...rules(state) });
  expect(listed(state)).not.toContain("wren");
  state = done(state, { kind: "revoke", agentId: "sable", ...rules(state) });
  expect(agent(state, "sable").session).toBeNull();
  // The last open task of a revoked chat takes it off the list.
  state = done(state, { kind: "cancel", ...on(state, "launch-page") });
  expect(listed(state)).not.toContain("sable");
  expect(state.view.past!.map(item => item.id)).toEqual(["heron", "wren", "sable"]);
});

test.each<[string, boolean, number | null, boolean]>([
  ["one without an end stays", false, null, true],
  ["one that is over goes", false, seed("Normal day").view.now, false],
  ["one that is over stays while it holds a primary place", true, seed("Normal day").view.now, true]
])("of the chats without a task and without a connection, %s", (_, primary, expires, stays) => {
  const state = seed("Normal day");
  Object.assign(agent(state, "heron"), { primary, session: { expires, paused: false } });
  machine(state, "mobile").connected = false;
  leaveList(state);
  expect(listed(state).includes("heron")).toBe(stays);
});

test("a chat is removed with every open task it owns or directs, and nothing else goes", () => {
  const start = bothRevoked(seed("Overnight"));
  const other = start.view.tasks.filter(item => item.owner !== "sable" && item.origin !== "sable");
  const state = done(start, remove(start, "sable"));
  expect(listed(state)).not.toContain("sable");
  expect(state.view.past).toContainEqual({ id: "sable", name: "Sable" });
  expect(task(state, "launch-page")).toMatchObject({ phase: "superseded" });
  expect(state.view.tasks.filter(item => item.id !== "launch-page" && other.some(old => old.id === item.id)))
    .toEqual(other.filter(item => item.id !== "launch-page"));
  expect(state.view.messages.map(item => item.id)).toEqual(start.view.messages.map(item => item.id));
  expect(state.history.slice(0, start.history.length)).toEqual(start.history);
  expect(state.history.at(-1)).toMatchObject({ action: "remove", actor: "operator" });
  // The same number is not given to another chat, whose name would then stand in the history.
  refused(state, remove(state, "sable"), "unknown_target");
});

test("a chat that something still uses is not removed, and the refusal says what to do", () => {
  const start = seed("Overnight");
  const why = (state: State, body: IntentBody) => {
    const { outcome } = run(state, body);
    return outcome.status === "denied" ? outcome.message : outcome.status;
  };
  expect(why(start, remove(start, "flint"))).toBe(removal.runs(0));
  expect(why(start, remove(start, "wren"))).toBe(removal.primary("reviewer"));
  expect(why(start, remove(start, "sable"))).toBe(removal.connected);
  let state = done(start, { kind: "revoke", agentId: "sable", ...rules(start) });
  expect(why(state, remove(state, "sable"))).toBe(removal.shared);
  // One without an end runs as well, and nothing drops it from the list.
  const own = seed("Your own computers");
  expect(agent(own, "wren").session).toEqual({ expires: null, paused: false });
  expect(why(own, remove(own, "wren"))).toBe(removal.runs(null));
  state = done(start, { kind: "revoke", agentId: "flint", ...rules(start) });
  expect(why(state, remove(state, "flint"))).toBe(removal.unsettled);
  // One task was not named, or one has another version by now.
  state = bothRevoked(start);
  expect(why(state, { ...remove(state, "sable"), tasks: [] })).toBe(removal.changed);
  const [seen] = heldTasks(state.view, "sable");
  expect(why(state, { ...remove(state, "sable"), tasks: [{ taskId: seen!.id, taskVersion: seen!.version - 1 }] })).toBe(removal.changed);
});
