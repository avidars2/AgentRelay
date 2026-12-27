import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery, Intent, IntentKind, Outcome } from "../dashboard/src/contracts.js";
import { confirmed, evidence, keys, refused, sessionDouble, workspace } from "./ar4-actions-fixture.js";

const kinds: IntentKind[] = [
  "freeze", "decide", "message", "create", "deliver", "correct", "cancel", "interrupt", "verify", "resolve",
  "reconcile", "handoff", "retire", "grant", "role", "replace", "tier", "route", "pause", "session", "revoke", "remove",
  "wake", "wake_all", "wake_total", "inbox_hold", "forget_folder", "chain", "chain_resume", "own_restarts", "unattended", "write_limit", "text_wait", "role_prompt", "role_reminder",
  "folder_look", "folder_add", "folder_users", "folder_secrets", "folder_remove", "transfer_allow", "transfer_refuse", "transfer_cancel", "record_clear",
  "receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "folder_check", "transfer_limit", "device"
];

function messageDouble() {
  const calls: { text: string; to: string[] }[] = [];
  const control = { calls, mode: "answer" as "answer" | "fail" | "hang" | "empty", frozen: [] as boolean[], committed: () => true,
    moved: [] as unknown[][], refusal: null as Error | null, states: {} as Record<string, Delivery["state"]> };
  const messages = {
    async send(intent: Extract<Intent, { kind: "message" }>, to: string[]): Promise<Delivery[]> {
      calls.push({ text: intent.text, to });
      if (control.refusal) throw control.refusal;
      if (control.mode === "fail") throw Error("provider down");
      if (control.mode === "hang") await new Promise(() => {});
      return control.mode === "empty" ? []
        : to.map(agent => ({ agent, state: control.states[agent] ?? "queued", reason: null }));
    },
    freeze(enabled: boolean) {
      control.frozen.push(enabled);
      if (control.mode === "fail") throw Error("provider down");
    },
    primaryChanged(role: string, from: string | null, to: string) {
      control.moved.push([role, from, to, control.committed()]);
    }
  };
  return { messages, control };
}
const message = (to: object, extra: object = {}) =>
  ({ kind: "message", to, text: "Please report", taskId: null, replyTo: null, ackRequested: false, ...extra });

test("every intent has a capability and each unavailable one says why", t => {
  const bare = workspace(t).actions.capabilities();
  assert.deepEqual(Object.keys(bare).sort(), [...kinds].sort());
  const off = kinds.filter(kind => !bare[kind]?.available);
  assert.deepEqual(off, ["message", "grant", "pause", "session", "remove", "wake", "wake_all", "wake_total", "inbox_hold", "forget_folder", "chain", "chain_resume", "own_restarts", "unattended", "write_limit", "text_wait", "role_prompt", "role_reminder",
    "folder_look", "folder_add", "folder_users", "folder_secrets", "folder_remove", "transfer_allow", "transfer_refuse", "transfer_cancel", "record_clear",
  "receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "folder_check", "transfer_limit", "device"]);
  for (const kind of off) {
    const item = bare[kind]!;
    assert.match(item.available ? "" : item.reason, /not connected/);
  }
  const devices = { capability: () => ({ available: false as const, reason: "No secure key store on this machine." }),
    act: async (): Promise<Outcome> => ({ status: "unknown", message: "unused" }) };
  const wired = workspace(t, { devices, messages: messageDouble().messages }).actions.capabilities();
  assert.deepEqual([wired.message, wired.device],
    [{ available: true }, { available: false, reason: "No secure key store on this machine." }]);
});

test("a choice about waking is refused and never dropped while the service cannot wake", async t => {
  const { sessions } = sessionDouble(() => f.db, { laptop: keys.second });
  const f = workspace(t, { sessions });
  const wake = { enabled: true, perHour: 10 };
  const grant = { kind: "grant", clientId: "laptop", name: "Sable", role: "builder", tier: "B", confirmed: false,
    durationMs: 7_200_000, policyVersion: f.policy(), wake };
  refused(await f.submit(grant, "w-1"), "unavailable");
  const { wake: _, ...plain } = grant;
  confirmed(await f.submit(plain, "w-0"));
  refused(await f.submit({ kind: "wake", agentId: f.builder, ...wake, policyVersion: 1 }, "w-2"), "unavailable");
  refused(await f.submit({ kind: "chain", limit: 0, policyVersion: 1 }, "w-3"), "invalid");
});

test("a message goes to the resolved recipients once and its receipt stops a second send", async t => {
  const { messages, control } = messageDouble();
  const f = workspace(t, { messages });
  const id = await f.create();
  control.states[f.spare] = "unsupported";

  const first = confirmed(await f.submit(message({ kind: "role", role: "builder" }, { taskId: id }), "m-1"));
  assert.match(first.summary, /1 recipient\. 1 waiting/);
  assert.deepEqual(control.calls, [{ text: "Please report", to: [f.builder] }]);
  assert.equal(confirmed(await f.submit(message({ kind: "role", role: "builder" }, { taskId: id }), "m-1")).duplicate, true);
  refused(await f.submit(message({ kind: "role", role: "reviewer" }, { taskId: id }), "m-1"), "op_conflict");
  assert.equal(control.calls.length, 1);

  const group = confirmed(await f.submit(message({ kind: "group", ids: [f.spare, f.lead, f.spare] })));
  assert.match(group.summary, /2 recipients\. 1 waiting to be sent, 1 cannot be reached/);
  assert.deepEqual(control.calls[1]!.to, [f.spare, f.lead]);
  assert.match(confirmed(await f.submit(message({ kind: "agent", id: f.spare }))).summary, /cannot reach/);
  assert.equal(f.view.invalidated, 4);

  // Nothing is sent for a task that does not exist. Text for a role that nobody
  // holds is accepted and waits for the next primary (ruling in AR4.18).
  const before = f.stored();
  refused(await f.submit(message({ kind: "agent", id: f.builder }, { taskId: "missing" })), "unknown_target");
  f.operator({ op: "role", session: f.reviewer, role: "reviewer", primary: false });
  const held = f.stored();
  assert.notEqual(before, held);
  confirmed(await f.submit(message({ kind: "role", role: "reviewer" })));
  assert.deepEqual([control.calls.length, control.calls[3]!.to], [4, ["next primary reviewer"]]);
});

test("a message with no answer is unknown, leaves no receipt and can be retried", async t => {
  const { messages, control } = messageDouble();
  const f = workspace(t, { messages, timeoutMs: 5_000 });
  const before = f.stored();
  control.mode = "fail";
  assert.equal((await f.submit(message({ kind: "agent", id: f.builder }), "m-1")).status, "unknown");
  control.mode = "empty";
  refused(await f.submit(message({ kind: "agent", id: f.builder }), "m-1"), "failed");

  // The provider never answers: the deadline ends the wait.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  control.mode = "hang";
  const late = f.submit(message({ kind: "agent", id: f.builder }), "m-1");
  // Sent again while the first still waits: one send, and a different body is refused.
  const twin = f.submit(message({ kind: "agent", id: f.builder }), "m-1");
  refused(await f.submit(message({ kind: "agent", id: f.spare }), "m-1"), "op_conflict");
  t.mock.timers.tick(5_000);
  assert.deepEqual([(await late).status, (await twin).status], ["unknown", "unknown"]);
  assert.equal(control.calls.length, 3);
  assert.deepEqual([f.stored(), f.view.invalidated], [before, 0]);
  t.mock.timers.reset();

  control.mode = "answer";
  const [one, two] = await Promise.all([
    f.submit(message({ kind: "agent", id: f.builder }), "m-1"),
    f.submit(message({ kind: "agent", id: f.builder }), "m-1")
  ]);
  assert.deepEqual([confirmed(one).duplicate, confirmed(two).duplicate], [false, true]);
  assert.deepEqual([control.calls.length, f.view.invalidated, f.actions.audit(null, 5).length], [4, 1, 1]);
});

test("only a bounded number of delegated actions wait at once", async t => {
  const { messages, control } = messageDouble();
  const f = workspace(t, { messages, timeoutMs: 1_000 });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  control.mode = "hang";
  const waiting = Array.from({ length: 32 }, () => f.submit(message({ kind: "agent", id: f.builder })));
  refused(await f.submit(message({ kind: "agent", id: f.builder })), "failed");
  assert.equal(control.calls.length, 32);
  t.mock.timers.tick(1_000);
  assert.ok((await Promise.all(waiting)).every(outcome => outcome.status === "unknown"));
  t.mock.timers.reset();
  control.mode = "answer";
  confirmed(await f.submit(message({ kind: "agent", id: f.builder })));
});

test("a refusal of the message service is denied with its reason and a fault stays unknown", async t => {
  const { messages, control } = messageDouble();
  const f = workspace(t, { messages });
  const send = () => f.submit(message({ kind: "agent", id: f.builder }), "m-1");
  const before = f.stored();
  // Only the shape counts, because the class belongs to the other module.
  const text = "This message looks like it holds a credential. Remove it, then send again.";
  control.refusal = Object.assign(Error(text), { code: "invalid" });
  assert.deepEqual(await send(), { status: "denied", code: "invalid", message: text });
  control.refusal = Object.assign(Error("That message is not here."), { code: "unknown_target" });
  refused(await send(), "unknown_target");
  // A code of the system or of no contract is not a refusal, and its text stays inside.
  for (const code of ["ECONNRESET", "ERR_SQLITE_ERROR", "constructor", 7, undefined]) {
    control.refusal = Object.assign(Error("/private/path"), { code });
    const outcome = await send();
    assert.equal(outcome.status, "unknown");
    assert.doesNotMatch(JSON.stringify(outcome), /private/);
  }
  assert.deepEqual([f.stored(), f.view.invalidated], [before, 0]);
  control.refusal = null;
  assert.equal(confirmed(await send()).duplicate, false);
});

test("each action that gives a role a new primary says so once, after the commit", async t => {
  const { messages, control } = messageDouble();
  const { sessions } = sessionDouble(() => f.db, { laptop: keys.second });
  const f = workspace(t, { messages, sessions });
  control.committed = () => !f.db.isTransaction;
  const role = (agentId: string, name: string, primary: boolean, operationId?: string) =>
    f.submit({ kind: "role", agentId, role: name, primary, policyVersion: f.policy() }, operationId);
  const next = () => control.moved.splice(0);

  // Make primary within the role. A repeat and a refusal say nothing.
  confirmed(await role(f.spare, "builder", true, "swap"));
  assert.deepEqual(next(), [["builder", f.builder, f.spare, true]]);
  f.db.exec("CREATE TRIGGER fault BEFORE INSERT ON dash_actions BEGIN SELECT RAISE(ABORT, 'disk'); END");
  refused(await role(f.builder, "builder", true), "failed");
  f.db.exec("DROP TRIGGER fault");
  confirmed(await role(f.spare, "builder", true));
  confirmed(await role(f.builder, "builder", false));
  assert.deepEqual(next(), []);
  // A change of role that takes over another role.
  confirmed(await role(f.builder, "reviewer", true));
  assert.deepEqual(next(), [["reviewer", f.reviewer, f.builder, true]]);
  // Replace, also from a session that was revoked.
  confirmed(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: 1 }));
  assert.deepEqual(next(), []);
  confirmed(await f.submit({ kind: "replace", agentId: f.builder, replacementId: f.reviewer, evidence,
    policyVersion: f.policy(), tasks: [] }));
  assert.deepEqual(next(), [["reviewer", f.builder, f.reviewer, true]]);
  // A role without a holder has nobody to take over from.
  confirmed(await role(f.reviewer, "reviewer", false));
  confirmed(await role(f.reviewer, "reviewer", true));
  assert.deepEqual(next(), [["reviewer", null, f.reviewer, true]]);

  // A new session becomes primary only when the primary has ended.
  const grant = { kind: "grant", clientId: "laptop", name: "Laptop", role: "builder", tier: "B", confirmed: false,
    durationMs: 1_800_000 };
  confirmed(await f.submit({ kind: "revoke", agentId: f.spare, policyVersion: 1 }));
  confirmed(await f.submit({ ...grant, policyVersion: f.policy() }));
  const started = f.sessions().find(item => item.role === "builder")!.session;
  assert.deepEqual(next(), [["builder", f.spare, started, true]]);
});

test("trust that is removed from a machine ends its working sessions with the receipt", async t => {
  const act = async (): Promise<Outcome> => ({ status: "confirmed", duplicate: false, version: 1, summary: "Removed trust." });
  const { sessions, control } = sessionDouble(() => f.db, {});
  const f = workspace(t, { sessions, devices: { act, capability: () => ({ available: true }) } });
  const id = await f.running();
  control.machines.laptop = [f.builder, f.spare];
  const device = (action: string, operationId: string) =>
    f.submit({ kind: "device", machineId: "laptop", action, fingerprint: null }, operationId);
  confirmed(await device("trust", "d-1"));
  assert.equal(f.sessions().length, 4);
  assert.match(confirmed(await device("revoke", "d-2")).summary, /^Removed trust\. 2 working sessions ended/);
  assert.deepEqual(f.sessions().map(item => item.session).sort(), [f.lead, f.reviewer].sort());
  assert.deepEqual([f.read(id).phase, f.read(id).owner], ["uncertain", f.builder]);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM dash_actions WHERE kind='device'").get()?.n, 2);
});

test("freeze and a new primary are passed to the message service after the commit", async t => {
  const { messages, control } = messageDouble();
  const f = workspace(t, { messages });
  const id = await f.accepted();
  confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: f.policy() }));
  confirmed(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() }));
  assert.deepEqual(control.frozen, [true, false]);
  refused(await f.submit({ kind: "freeze", enabled: false, policyVersion: 1 }), "stale");
  assert.deepEqual(control.frozen, [true, false]);

  confirmed(await f.submit({ kind: "role", agentId: f.spare, role: "builder", primary: false, policyVersion: f.policy() }));
  assert.deepEqual(control.moved, []);
  confirmed(await f.submit({ kind: "role", agentId: f.spare, role: "builder", primary: true, policyVersion: f.policy() }));
  confirmed(await f.submit({ kind: "replace", agentId: f.spare, replacementId: f.builder, evidence,
    policyVersion: f.policy(), tasks: [] }));
  confirmed(await f.submit({ kind: "replace", agentId: f.builder, replacementId: f.spare, evidence,
    policyVersion: f.policy(), tasks: [{ taskId: id, taskVersion: 3 }] }));
  assert.deepEqual(control.moved, [["builder", f.builder, f.spare, true],
    ["builder", f.spare, f.builder, true], ["builder", f.builder, f.spare, true]]);

  // The freeze is stored even when the message service cannot follow.
  control.mode = "fail";
  const frozen = confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: f.policy() }));
  assert.match(frozen.summary, /^Froze all new work.*did not follow/);
  assert.equal(f.operator({ op: "status" }).frozen, true);
});

test("a device action is delegated and only a confirmed one gets a receipt", async t => {
  const calls: string[] = [];
  let answer: Outcome | null = { status: "denied", code: "conflict", message: "The fingerprint does not match." };
  const devices = {
    capability: () => ({ available: true as const }),
    async act(intent: Extract<Intent, { kind: "device" }>): Promise<Outcome> {
      calls.push(`${intent.action} ${intent.machineId}`);
      if (!answer) throw Error("key store locked");
      return answer;
    }
  };
  const f = workspace(t, { devices });
  const trust = { kind: "device", machineId: "laptop", action: "trust", fingerprint: "e410-6a7b-03fd" };
  const before = f.stored();
  assert.deepEqual(await f.submit(trust, "d-1"), answer);
  answer = null;
  assert.equal((await f.submit(trust, "d-1")).status, "unknown");
  assert.deepEqual([f.stored(), f.view.invalidated], [before, 0]);

  answer = { status: "confirmed", duplicate: false, version: 99, summary: "Trusted the laptop." };
  assert.deepEqual(await f.submit(trust, "d-1"),
    { status: "confirmed", duplicate: false, version: 2, summary: "Trusted the laptop." });
  assert.equal(confirmed(await f.submit(trust, "d-1")).duplicate, true);
  refused(await f.submit({ ...trust, action: "forget", fingerprint: null }, "d-1"), "op_conflict");
  assert.deepEqual([calls.length, f.view.invalidated], [3, 1]);
  const entry = f.actions.audit(null, 1)[0]!;
  assert.deepEqual([entry.kind, entry.target, entry.detail.action, JSON.stringify(entry).includes("e410")],
    ["device", "laptop", "trust", false]);
});

test("what the message service could not do after a commit is done by a repeat of that action", async t => {
  let fails = true;
  const did: unknown[] = [];
  const step = (name: string) => (...values: unknown[]) => {
    if (fails) throw Error("disk is full");
    did.push([name, ...values]);
  };
  const messages = { ...messageDouble().messages, freeze: step("freeze"), letGoOn: step("go on"), followTextWait: step("wait"),
    primaryChanged: step("primary"), setTextLimit() {}, tooOldAfter: () => 0 };
  const { sessions } = sessionDouble(() => f.db, {});
  const f = workspace(t, { messages, sessions });
  const actions: [object, unknown[]][] = [
    [{ kind: "chain_resume" }, ["go on"]],
    [{ kind: "pause", agentId: f.builder, paused: false }, ["go on"]],
    [{ kind: "text_wait", hours: 3, failing: 0 }, ["wait"]],
    [{ kind: "role", agentId: f.spare, role: "builder", primary: true }, ["primary", "builder", f.builder, f.spare]],
    [{ kind: "freeze", enabled: true }, ["freeze", true]]
  ];
  for (const [index, [body, effect]] of actions.entries()) {
    const action = { ...body, policyVersion: f.policy() };
    const send = async () => confirmed(await f.submit(action, `late-${index}`));
    fails = true;
    assert.match((await send()).summary, /did not follow/);
    // The receipt is there, and still nobody is told that it all happened.
    const again = await send();
    assert.deepEqual([again.duplicate, /did not follow/.test(again.summary)], [true, true]);
    fails = false;
    const done = await send();
    assert.deepEqual([done.duplicate, /did not follow/.test(done.summary)], [true, false]);
    assert.deepEqual(did.splice(0), [effect]);
    // Once is enough.
    await send();
    assert.deepEqual(did, []);
  }
  assert.equal(f.actions.audit(null, 10).length, actions.length);

  // Meanwhile the operator decided otherwise. What is stored now counts.
  confirmed(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() }));
  fails = true;
  const old = { kind: "freeze", enabled: true, policyVersion: f.policy() };
  assert.match(confirmed(await f.submit(old, "old")).summary, /did not follow/);
  fails = false;
  confirmed(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() }));
  did.length = 0;
  confirmed(await f.submit(old, "old"));
  assert.deepEqual(did, [["freeze", false]]);
});

test("an old repeat starts no chains again after the operator did something else", async t => {
  let fails = false, resets = 0;
  const messages = { ...messageDouble().messages, freeze() {}, letGoOn() { if (fails) throw Error("disk is full"); resets++; },
    setTextLimit() {}, tooOldAfter: () => 0, followTextWait() {}, letWork() {} };
  const { sessions } = sessionDouble(() => f.db, {});
  const f = workspace(t, { messages, sessions });
  const say = async (body: object, operationId?: string) => confirmed(await f.submit(body, operationId)).summary;
  const now = (body: object) => ({ policyVersion: f.policy(), ...body });
  const resume = { kind: "chain_resume" }, unpause = { kind: "pause", agentId: f.builder, paused: false };
  let count = 0;
  // first fails, then the operator does the others, then the first is repeated.
  async function overtaken(first: object, others: object[]) {
    const [old, id] = [now(first), `old-${++count}`];
    fails = true;
    assert.match(await say(old, id), /did not follow/);
    fails = false;
    for (const other of others) await say(now(other));
    const before = resets;
    assert.doesNotMatch(await say(old, id), /did not follow/);
    return resets - before;
  }
  for (const first of [resume, unpause]) {
    for (const other of [resume, unpause, { kind: "unattended", hours: 2 }, { kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }]) {
      assert.equal(await overtaken(first, [other]), 0, JSON.stringify([first, other]));
    }
  }
  const pause = (agentId: string) => ({ kind: "pause", agentId, paused: true });
  assert.equal(await overtaken(unpause, [pause(f.builder)]), 0);
  // Its access was taken away, in a workspace that goes on.
  assert.equal(await overtaken({ ...unpause, agentId: f.reviewer }, [{ kind: "revoke", agentId: f.reviewer }]), 0);
  assert.equal(await overtaken(unpause, [{ kind: "revoke", agentId: f.lead }]), 1);
  // Another agent, or something else, takes nothing back.
  assert.equal(await overtaken(unpause, [pause(f.spare), { kind: "unattended", hours: null }]), 1);
  assert.equal(await overtaken(resume, [pause(f.builder)]), 1);
});

test("a device action that is confirmed after the deadline still gets one receipt", async t => {
  const answers: ((outcome: Outcome) => void)[] = [];
  const devices = { capability: () => ({ available: true as const }),
    act: () => new Promise<Outcome>(done => { answers.push(done); }) };
  const f = workspace(t, { devices, timeoutMs: 1_000 });
  const own = (operationId: string) => f.submit({ kind: "device", machineId: "laptop", action: "trust", fingerprint: null }, operationId);
  const turn = () => new Promise(done => setImmediate(done));
  const late = async (operationId: string) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const first = own(operationId);
    await turn();
    t.mock.timers.tick(1_000);
    assert.equal((await first).status, "unknown");
    t.mock.timers.reset();
  };
  const yes = (duplicate: boolean): Outcome => ({ status: "confirmed", duplicate, version: 1, summary: "Trusted the laptop." });

  await late("d-1");
  assert.deepEqual([f.actions.audit(null, 5).length, f.view.invalidated], [0, 0]);
  answers.shift()!(yes(false));
  await turn();
  assert.deepEqual([f.actions.audit(null, 5).map(item => item.operationId), f.view.invalidated], [["d-1"], 1]);
  assert.equal(confirmed(await own("d-1")).duplicate, true);
  assert.equal(answers.length, 0);

  // Tried again before the first one answered. Both answers are one action.
  await late("d-2");
  const again = own("d-2");
  await turn();
  answers.shift()!(yes(false));
  answers.shift()!(yes(true));
  assert.equal(confirmed(await again).duplicate, true);
  assert.deepEqual(f.actions.audit(null, 5).map(item => item.operationId), ["d-2", "d-1"]);

  // Refused late: nothing happened, so nothing is recorded.
  await late("d-3");
  answers.shift()!({ status: "denied", code: "conflict", message: "The fingerprint does not match." });
  await turn();
  assert.equal(f.actions.audit(null, 5).length, 2);
});

test("the record of removed trust names the sessions that the device provider ended itself", async t => {
  const { sessions, control } = sessionDouble(() => f.db, {});
  const act = async (): Promise<Outcome> => {
    for (const session of control.machines.laptop!) f.operator({ op: "revoke", session });
    control.machines.laptop = [];
    return { status: "confirmed", duplicate: false, version: 1, summary: "Removed trust. 2 working sessions ended." };
  };
  const f = workspace(t, { sessions, devices: { act, capability: () => ({ available: true }) } });
  control.machines.laptop = [f.builder, f.spare];
  const { summary } = confirmed(await f.submit({ kind: "device", machineId: "laptop", action: "revoke", fingerprint: null }, "d-1"));
  assert.equal(summary, "Removed trust. 2 working sessions ended.");
  assert.deepEqual((f.actions.audit(null, 1)[0]!.detail.result as { ended: string[] }).ended, [f.builder, f.spare]);
});
