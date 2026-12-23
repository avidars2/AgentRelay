import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery, Intent, IntentKind, Outcome } from "../dashboard/src/contracts.js";
import { confirmed, evidence, refused, workspace } from "./ar4-actions-fixture.js";

const kinds: IntentKind[] = [
  "freeze", "decide", "message", "create", "deliver", "correct", "cancel", "interrupt", "verify", "resolve",
  "reconcile", "handoff", "retire", "grant", "role", "replace", "tier", "route", "pause", "session", "revoke", "device"
];

function messageDouble() {
  const calls: { text: string; to: string[] }[] = [];
  const control = { calls, mode: "answer" as "answer" | "fail" | "hang" | "empty", frozen: [] as boolean[],
    moved: [] as string[][], states: {} as Record<string, Delivery["state"]> };
  const messages = {
    async send(intent: Extract<Intent, { kind: "message" }>, to: string[]): Promise<Delivery[]> {
      calls.push({ text: intent.text, to });
      if (control.mode === "fail") throw Error("provider down");
      if (control.mode === "hang") await new Promise(() => {});
      return control.mode === "empty" ? []
        : to.map(agent => ({ agent, state: control.states[agent] ?? "queued", reason: null }));
    },
    freeze(enabled: boolean) {
      control.frozen.push(enabled);
      if (control.mode === "fail") throw Error("provider down");
    },
    primaryChanged(role: string, agentId: string) { control.moved.push([role, agentId]); }
  };
  return { messages, control };
}
const message = (to: object, extra: object = {}) =>
  ({ kind: "message", to, text: "Please report", taskId: null, replyTo: null, ackRequested: false, ...extra });

test("every intent has a capability and each unavailable one says why", t => {
  const bare = workspace(t).actions.capabilities();
  assert.deepEqual(Object.keys(bare).sort(), [...kinds].sort());
  const off = kinds.filter(kind => !bare[kind]?.available);
  assert.deepEqual(off, ["message", "grant", "pause", "session", "device"]);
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

  // Nothing is sent for a task that does not exist or a role that nobody holds.
  const before = f.stored();
  refused(await f.submit(message({ kind: "agent", id: f.builder }, { taskId: "missing" })), "unknown_target");
  f.operator({ op: "role", session: f.reviewer, role: "reviewer", primary: false });
  const held = f.stored();
  refused(await f.submit(message({ kind: "role", role: "reviewer" })), "unavailable");
  assert.deepEqual([control.calls.length, f.stored() === held, before !== held], [3, true, true]);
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
  assert.deepEqual(control.moved, [["builder", f.spare], ["builder", f.builder], ["builder", f.spare]]);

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
