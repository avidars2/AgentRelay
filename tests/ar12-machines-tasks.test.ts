// No task goes to a chat of another machine (#64), and none waits for one. The
// view says which agents and clients are such chats. Simulated chats only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { model } from "../src/neon.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { grant, rawGuest } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { across, admits, joins, lied, listed, token } from "./ar12-machines-kit.js";
import { chat, opId, route, settle, stateOf, type Chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const noTasks = "Tasks do not go to a chat on another computer.";
const noBuilder = "A chat on another computer can only be a supporting builder here. Tasks do not go there.";
const denied = (message: string) => ({ status: "denied", code: "forbidden", message });
const seen = (f: Service, id: string) => ({ taskId: id, taskVersion: f.row(id).version });

// A chat of this machine asks the task service as a real one does.
let steps = 0;
async function takes(f: Service, builder: Chat, id: string) {
  const { version } = f.row(id);
  builder.raw({ op: "accept", id, version, opId: `take-${++steps}` });
  await until(() => f.row(id).version > version, "the task to be taken");
  return id;
}
// Sable is the primary builder of Studio and Fable its orchestrator. Heron and
// Moss joined on Laptop and have the same roles here.
async function crew(t: Parameters<typeof across>[0]) {
  const pair = await across(t);
  const { host, away } = pair;
  const fable = await joins(host, "Fable", "orchestrator");
  await joins(away, "Heron", "builder");
  await joins(away, "Moss", "orchestrator");
  return { ...pair, fable, heron: await admits(host, "Heron", "builder"), moss: await admits(host, "Moss", "orchestrator") };
}

test("no task is handed to a chat of another machine, whoever owned or directed it", slow, async t => {
  const { host, sable, fable, heron, moss, irisThere } = await crew(t);
  const wren = await joins(host, "Wren", "builder");
  const id = await takes(host, sable, await host.delivered());
  const before = host.row(id);
  for (const target of [heron, moss, irisThere]) {
    assert.deepEqual(await host.operate("handoff", id, { target, evidence: "Moves on." }), denied(noTasks));
  }
  // As the new owner, and as the one that directs. Neither place moves here.
  const otto = await joins(host, "Otto", "orchestrator");
  confirmed(await host.submit({ kind: "role", agentId: wren.id, role: "builder", primary: true }));
  confirmed(await host.submit({ kind: "role", agentId: otto.id, role: "orchestrator", primary: true }));
  for (const [agentId, replacementId] of [[sable.id, heron], [fable.id, moss]]) {
    assert.deepEqual(await host.submit({ kind: "replace", agentId, replacementId, evidence: "Moves on.", tasks: [seen(host, id)] }), denied(noTasks));
  }
  assert.deepEqual(host.row(id), before);
  // To one of this machine it goes as before.
  confirmed(await host.operate("handoff", id, { target: wren.id, evidence: "Moves on." }));
  confirmed(await host.submit({ kind: "replace", agentId: fable.id, replacementId: otto.id, evidence: "Moves on.", tasks: [seen(host, id)] }));
  assert.deepEqual([host.row(id).owner, host.row(id).origin], [wren.id, otto.id]);
});

test("a chat that a crash left without its kind takes no task and no primary place until it is connected again", slow, async t => {
  const { f, other, malloryId, iris } = await lied(t);
  const sable = await joins(f, "Sable", "builder");
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    db.exec(`DELETE FROM dash_link_chats WHERE session = '${malloryId}'; DELETE FROM dash_text_kinds WHERE session = '${malloryId}'`);
    db.close();
  });
  assert.equal(f.agent("Mallory").kind, undefined);
  const asked = async () => {
    const outcomes = [];
    for (const action of [{ kind: "role", agentId: malloryId, role: "builder", primary: true },
      { kind: "replace", agentId: sable.id, replacementId: malloryId, evidence: "Moves on.", tasks: [] },
      { kind: "handoff", taskId: randomUUID(), taskVersion: 1, target: malloryId, evidence: "Moves on." }]) outcomes.push(await f.submit(action));
    return outcomes;
  };
  const notKnown = "It is not known now whether this chat joined on another computer. Look again once the chat is connected.";
  assert.deepEqual(await asked(), Array(3).fill(denied(notKnown)));
  assert.equal(f.agent("Sable").primary, true);
  // What a chat of another computer may be is no question.
  confirmed(await f.submit({ kind: "role", agentId: malloryId, role: "reviewer", primary: true }));
  confirmed(await f.submit({ kind: "role", agentId: malloryId, role: "builder", primary: false }));
  // One of this computer is known, also when it is away.
  confirmed(await f.submit({ kind: "role", agentId: iris.id, role: "builder", primary: true }));
  confirmed(await f.submit({ kind: "role", agentId: sable.id, role: "builder", primary: true }));
  const line = await other.open();
  line.list(["aa".repeat(16)]);
  await until(() => f.agent("Mallory").kind === "remote", "its kind");
  assert.deepEqual(await asked(), [denied(noBuilder), denied(noBuilder), denied(noTasks)]);
});

test("an agent that is not there, or not any more, is refused the primary place with a plain reason", slow, async t => {
  const { f, malloryId } = await lied(t);
  await joins(f, "Sable", "builder");
  confirmed(await f.submit({ kind: "revoke", agentId: malloryId }));
  for (const agentId of [randomUUID(), malloryId]) for (const role of ["builder", "orchestrator"]) {
    const outcome = await f.submit({ kind: "role", agentId, role, primary: true });
    assert.equal(outcome.status, "denied");
    assert.notEqual("code" in outcome && outcome.code, "failed");
  }
  assert.equal(f.agent("Sable").primary, true);
});

test("a chat of another machine never becomes the primary builder, so offered work waits for one that can take it", slow, async t => {
  const { host, sable, fable, heron, irisThere } = await crew(t);
  assert.equal(host.agent("Heron").primary, false);
  const id = await host.delivered();
  for (const action of [{ kind: "role", agentId: heron, role: "builder", primary: true },
    { kind: "role", agentId: irisThere, role: "builder", primary: true },
    { kind: "replace", agentId: sable.id, replacementId: heron, evidence: "Moves on.", tasks: [] }]) {
    assert.deepEqual(await host.submit(action), denied(noBuilder));
  }
  assert.equal(host.agent("Sable").primary, true);
  // Also when the holder's session has ended: it keeps the place.
  confirmed(await host.submit({ kind: "session", agentId: fable.id, durationMs: 8 * hour, confirmed: false }));
  host.time.advance(2 * hour + 1);
  confirmed(await host.submit({ kind: "revoke", agentId: heron }));
  await admits(host, "Heron", "builder");
  assert.equal(host.agent("Heron").primary, false);
  confirmed(await host.submit({ kind: "session", agentId: sable.id, durationMs: 2 * hour, confirmed: false }));
  assert.equal(host.agent("Sable").primary, true);
  await takes(host, sable, id);
  assert.equal(host.row(id).owner, sable.id);
});

test("without a builder of this machine, work and text for that role wait for the next one", slow, async t => {
  const { host, away, fable, sable, heron } = await crew(t);
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  confirmed(await host.submit({ kind: "revoke", agentId: heron }));
  const again = await admits(host, "Heron", "builder");
  assert.equal(host.agent("Heron").primary, false);
  const id = await host.delivered();
  await route(host, "orchestrator", "builder");
  await route(away, "orchestrator", "builder");
  await fable.call("send", { opId: opId(), to: { role: "builder" }, text: "To the role" });
  assert.match(stateOf(host, "To the role").reason!, /No agent is the primary builder/);
  // By its id a chat here still writes to the other one.
  assert.equal((await fable.call("send", { opId: opId(), to: { agent: again }, text: "To that chat" })).deliveries![0]!.agent, again);
  const wren = await joins(host, "Wren", "builder");
  assert.equal(host.agent("Wren").primary, true);
  assert.deepEqual(await wren.reads(), ["To the role"]);
  await takes(host, wren, id);
  assert.equal(host.row(id).owner, wren.id);
});

test("a chat of another machine can be the primary reviewer, which decides about text only", slow, async t => {
  const { host, irisThere } = await crew(t);
  assert.equal(host.agent("Iris").primary, true);
  const wren = await joins(host, "Wren", "reviewer");
  confirmed(await host.submit({ kind: "role", agentId: wren.id, role: "reviewer", primary: true }));
  confirmed(await host.submit({ kind: "replace", agentId: wren.id, replacementId: irisThere, evidence: "Moves on.", tasks: [] }));
  assert.equal(host.agent("Iris").primary, true);
});

test("a guest of another machine still becomes primary builder and gets tasks", slow, async t => {
  const { host, awayId, sable } = await crew(t);
  const id = await takes(host, sable, await host.delivered());
  const guest = host.remote(awayId);
  const gus = await host.start(guest, "Gus", "builder");
  confirmed(await host.operate("handoff", id, { target: gus, evidence: "Moves on." }));
  confirmed(await host.submit({ kind: "role", agentId: gus, role: "builder", primary: true }));
  const next = await host.delivered();
  assert.equal((await host.step(guest, "accept", next)).phase, "accepted");
  assert.deepEqual([host.row(id).owner, host.row(next).owner], [gus, gus]);
});

test("a paired machine cannot send a task command for its chat", slow, async t => {
  const { f, line } = await lied(t);
  await joins(f, "Fable", "orchestrator");
  const id = await f.delivered();
  const before = f.view().tasks;
  for (const op of ["accept", "read", "status"]) line.tell({ op, id, version: f.row(id).version, opId: token() });
  line.state();
  await settle();
  assert.deepEqual(f.view().tasks, before);
});

test("the view names the kind of each agent and of a chat that waits", slow, async t => {
  const { host, away, awayId, sable } = await across(t);
  assert.deepEqual([host.agent("Sable").kind, host.agent("Iris").kind, away.agent("Sable").kind, away.agent("Iris").kind], ["client", "remote", "remote", "client"]);
  // Nothing is claimed for one that has not said how it takes text.
  const plain = host.remote(awayId);
  assert.equal("kind" in host.view().clients.find(item => item.id === plain.fingerprint)!, false);
  await host.start(plain, "Plain", "builder");
  assert.equal("kind" in host.agent("Plain"), false);
  const neon = await rawGuest(host);
  neon.say({ kind: "online", owner: randomUUID(), model });
  await grant(host, neon.fingerprint, "Neon");
  await until(() => host.agent("Neon").kind === "guest", "the guest");
  const own = await chat(host, undefined, { client: "codex", folder: "/work/Own" });
  const silent = await chat(host, undefined, null);
  const kindOf = (id: string) => host.view().clients.find(item => item.id === id)!.kind;
  assert.deepEqual([kindOf(own.fingerprint), kindOf(silent.fingerprint)], ["client", undefined]);
  await joins(away, "Heron", "builder");
  await until(() => listed(host, "Heron"), "the chat");
  assert.equal(listed(host, "Heron")!.kind, "remote");
  // It stays known while the chat is away, and once its access was revoked.
  const fable = await joins(host, "Fable", "orchestrator");
  await takes(host, sable, await host.delivered());
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  assert.deepEqual([host.agent("Sable").session, host.agent("Sable").kind], [null, "client"]);
  assert.ok(fable);
  await away.stop();
  await until(() => host.agent("Iris").state === "offline", "the chat to be away");
  assert.equal(host.agent("Iris").kind, "remote");
  host.settled("the lost link");
});

test("the view says when the machine of a chat does not list it any more", slow, async t => {
  const { host, away, iris, irisThere } = await across(t);
  assert.equal("unlisted" in host.agent("Iris"), false);
  await iris.leave();
  await until(() => host.agent("Iris").state === "offline", "the chat to be away");
  assert.equal("unlisted" in host.agent("Iris"), false);
  // Her key gets a new session at home. That is a new chat here.
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  const back = await chat(away, iris.identity, { client: "codex", folder: "/work/Again" });
  await away.start(back, "Iris", "reviewer");
  await until(() => listed(host, "Again"), "the new chat");
  assert.equal(host.agent("Iris").unlisted, true);
  assert.equal("unlisted" in host.agent("Sable"), false);
  host.settled("a chat that is gone");
  confirmed(await host.submit({ kind: "revoke", agentId: irisThere }));
  assert.equal(listed(host, "Again")!.kind, "remote");
});

test("a full list and a lost link say nothing about a chat that is not named", slow, async t => {
  const { f, line, mallory } = await lied(t);
  const names = (count: number) => Array.from({ length: count }, token);
  const unlisted = () => f.agent("Mallory").unlisted;
  line.list(names(16));
  await until(() => f.agent("Mallory").state === "offline", "the full list");
  assert.equal(unlisted(), undefined);
  line.list(names(15));
  await until(unlisted, "the shorter list");
  line.list([mallory]);
  await until(() => !unlisted(), "the chat to be back");
  line.list([]);
  await until(unlisted, "the empty list");
  line.socket.destroy();
  await until(() => !unlisted(), "the lost link");
  f.settled("the lost link");
});
