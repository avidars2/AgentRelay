// #50, step 3. A message and a resume from a remote browser lift no limit: they start no chain
// again, give no agent new messages to the operator and wake nobody past a wake limit. The same
// at the machine does all of it, as before. The door is the one of createAccess, before the
// assembled service with its real parts. Chats, passkey and credential store are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { roles, type IntentBody, type Outcome } from "../dashboard/src/contracts.js";
import { factsOfView, moveOf } from "../dashboard/src/shared/remote-role.js";
import { secretAtTheMachine } from "../dashboard/src/shared/secret.js";
import { stricterSent } from "../dashboard/src/shared/remote-view.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createAccess } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import { challengeOf, createProofs, type ProofChannel } from "../src/dashboard/remote/proofs.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { Identity } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { turn } from "./ar4-host-support.js";
import { device, id, ready } from "./ar11-remote-kit.js";
import { plainDoor } from "./ar11-remote-plain.js";
import { cut, freeze, joins, openRoutes, write } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import { boards, makePrimary } from "./ar12-own-tasks-kit.js";
import { chat, opId, pair, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { listenHello, watch } from "./ar12-wake-kit.js";

const slow = { timeout: 120_000 };
const refusal = { status: 403, body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } };
const notThere = "Not sent. You wrote it in a remote browser, and this agent is on another computer, where it could lift limits. Write it at the machine.";
type Body = { kind: string; [field: string]: unknown };
type To = { kind: "agent"; id: string } | { kind: "role"; role: string } | { kind: "group"; ids: string[] };
const toAgent = (id: string): To => ({ kind: "agent", id });
const message = (to: To, text: string, more: object = {}): Body => ({ kind: "message", to, text, taskId: null, replyTo: null, ackRequested: false, ...more });

let operations = 0;
// As the page makes them, from a UUID. These begin with a letter and are the same in every run.
const pageId = () => `relay:c0a8f1d2-7b3e-4c55-9d2f-${String(++operations).padStart(12, "0")}`;
// A signed-in browser with a passkey, before the door of this service.
async function phone(t: TestContext, f: Service) {
  const key = device(), of = await ready(t, 1, true, { passkeyOf: () => key.row() });
  Object.defineProperty(of.clock, "now", { get: f.time.clock });
  Object.defineProperty(of.steady, "now", { get: f.time.steady });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { clock } = f.app.sessions, none = () => null;
  const role = createRoleFacts({ db, clock, view: f.view, shown: { sent: stricterSent }, trusted: machine => f.machine(machine)?.host === true || f.app.devices.proven(machine),
    frozenAt: () => false, wakeOf: none, numberOf: none, restarts: () => undefined });
  const proofs = createProofs({ state: of.state, read: parseIntent, ...role, clock: f.time.clock, steady: f.time.steady });
  // Here the allowance for free actions never runs out. See ar11-door-limit.test.ts.
  const plenty = { browser: { atOnce: 1e6, everyMs: 1 }, together: { atOnce: 1e6, everyMs: 1 } };
  const access = createAccess({ free: plenty, state: f.app.state, actions: f.app.actions, clock: f.time.clock, steady: f.time.steady, timers: f.time.timers, bounds: defaults });
  t.after(() => access.stop());
  const door = access.relay({ mayAct: proofs.allows, ...plainDoor, history: true });
  const session = door.begin({ id: id(1), expires: f.time.clock() + 30 * 24 * hour })!;
  const tab: ProofChannel = { browser: id(1), handshake: createHash("sha256").update("line").digest(), session, isOpen: () => true };
  type Reply = Awaited<ReturnType<typeof door.submit>>;
  const free = (text: string) => door.submit(session, { value: JSON.parse(text) as object }, () => {}, null);
  function text(body: Body) {
    const { version, policyVersion } = f.view();
    return JSON.stringify({ operationId: pageId(), expectedVersion: version, ...body.kind === "message" ? {} : { policyVersion }, ...body });
  }
  // between: what happens after the prompt and before the touch.
  async function proven(text: string, between?: () => Promise<unknown>) {
    const begun = proofs.begin(tab, { type: "prove_begin", purpose: "action", body: text });
    assert.ok(begun.ok, text);
    await between?.();
    const { ref, nonce, expires } = begun.send;
    const challenge = challengeOf({ binding: tab.handshake, browser: tab.browser, nonce: Buffer.from(nonce, "base64url"), expires, purpose: "action", action: text });
    const done = await proofs.prove(tab, { type: "prove", ref, passkey: key.get({ challenge }) });
    assert.ok(done.ok && done.purpose === "action");
    return door.submit(session, { value: done.action }, () => {}, done.given);
  }
  function ran(answer: Reply, what: string) {
    assert.equal(answer.status, 200, `${what} ${JSON.stringify(answer)}`);
    const outcome = answer.body as Outcome;
    assert.equal(outcome.status, "confirmed", `${what} ${JSON.stringify(answer)}`);
    return outcome as Extract<Outcome, { status: "confirmed" }>;
  }
  return {
    // Whether the operator is asked for a proof at all.
    asks: (body: Body) => proofs.begin(tab, { type: "prove_begin", purpose: "action", body: text(body) }).ok,
    facts: role.facts, text, free, proven, ran,
    writes: async (to: string, words: string, more: object = {}) => ran(await free(text(message(toAgent(to), words, more))), words),
    // As a page does it: a resume with the passkey, everything else without.
    does: async (body: Body) => ran(await (body.paused === false || body.enabled === false || body.kind === "chain_resume" ? proven : free)(text(body)), JSON.stringify(body)),
    async closed(body: Body, what: string) {
      const seen = f.view().messages.length;
      assert.deepEqual(await free(text(body)), refusal, what);
      assert.equal(proofs.begin(tab, { type: "prove_begin", purpose: "action", body: text(body) }).ok, false, what);
      assert.equal(f.view().messages.length, seen, what);
    }
  };
}
const act = async (f: Service, body: Body) => confirmed(await f.submit(body));
// Only an orchestrator can direct one.
async function aTask(f: Service) {
  await f.start(await f.peer(), "Fable", "orchestrator");
  return f.create();
}
// A fault in the store, until the returned function is called.
function broken(t: TestContext, f: Service, fault: string, repair: string) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  db.exec(fault);
  return () => db.exec(repair);
}
const ended = (f: Service) => f.view().chains!.ended.length;

// Sable and Iris have written to each other as often in a row as they may.
async function stopped(t: TestContext) {
  const found = await pair(t), { f, sable, iris, sableId, irisId } = found;
  await act(f, { kind: "chain", limit: 1 });
  let n = 0;
  const goesOn = async () => (await write(iris, sableId, `Answer ${++n}`)).error ?? null;
  const stop = async () => {
    assert.equal((await write(sable, irisId, `Question ${++n}`)).error, undefined);
    await iris.reads();
    assert.equal(await goesOn(), "chain_ended");
    assert.equal(ended(f), 1);
  };
  await stop();
  return { ...found, stop, goesOn, far: await phone(t, f) };
}

test("a message from afar arrives and starts no stopped chain again, and one at the machine does", slow, async t => {
  const { f, iris, irisId, sable, sableId, goesOn, far } = await stopped(t);
  // To the agent that was stopped, to the other one, to a role and to both.
  await far.writes(irisId, "From afar");
  await far.writes(sableId, "To the other one");
  far.ran(await far.free(far.text(message({ kind: "role", role: "reviewer" }, "To the role"))), "a role");
  far.ran(await far.free(far.text(message({ kind: "group", ids: [irisId, sableId] }, "To both"))), "a group");
  assert.deepEqual(await iris.reads(), ["From afar", "To the role", "To both"]);
  assert.deepEqual(await sable.reads(), ["To the other one", "To both"]);
  assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  // An answer, one that asks for a receipt and one with a task.
  const first = f.view().messages.find(item => item.text === "From afar")!.id;
  for (const more of [{ replyTo: first }, { ackRequested: true }, { taskId: await aTask(f) }]) {
    await far.writes(irisId, JSON.stringify(more), more);
    assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"], JSON.stringify(more));
  }
  // Also not after a restart of the service.
  await f.restart();
  assert.equal(ended(f), 1);
  await tell(f, irisId, "At the machine");
  assert.equal(ended(f), 0);
});

test("a repeat of a message from afar starts no chain either", slow, async t => {
  const { f, irisId, goesOn, far } = await stopped(t);
  const text = far.text(message(toAgent(irisId), "Twice"));
  far.ran(await far.free(text), "first");
  assert.equal(far.ran(await far.free(text), "again").duplicate, true);
  assert.equal(f.view().messages.filter(item => item.text === "Twice").length, 1);
  assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  // One without a receipt, because that could not be stored. The repeat asks the message service again.
  const late = far.text(message(toAgent(irisId), "No receipt"));
  const undo = broken(t, f, "CREATE TRIGGER broken BEFORE INSERT ON dash_actions BEGIN SELECT RAISE(ABORT, 'broken'); END", "DROP TRIGGER broken");
  assert.equal(((await far.free(late)).body as Outcome).status, "unknown");
  undo();
  far.ran(await far.free(late), "without a receipt");
  assert.equal(f.view().messages.filter(item => item.text === "No receipt").length, 1);
  assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  await tell(f, irisId, "At the machine");
  assert.deepEqual([ended(f), await goesOn()], [0, null]);
});

test("a message from afar gives no agent more messages, to agents or to the operator", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t), far = await phone(t, f);
  await act(f, { kind: "write_limit", limit: 1 });
  const says = async (n: number) => (await write(sable, irisId, `Text ${n}`)).error ?? null;
  assert.deepEqual([await says(1), await says(2)], [null, "write_limit"]);
  await iris.reads();
  // The first answer to the operator is the last one that counts.
  const newest = async () => (await iris.call("inbox")).texts!.at(-1)!.message;
  const answers = async (first: string) => (await iris.call("reply", { opId: opId(), message: first, text: "An answer" })).error ?? null;
  await far.writes(irisId, "One");
  const one = await newest();
  assert.deepEqual([await answers(one), await answers(one)], [null, "write_limit"]);
  await far.writes(irisId, "Two");
  const two = await newest();
  assert.deepEqual([await answers(two), await says(3)], ["write_limit", "write_limit"]);
  // A resume gives none either.
  for (const [what, bodies] of resumes) {
    for (const body of bodies(irisId)) await far.does(body);
    assert.deepEqual([await answers(two), await says(3)], ["write_limit", "write_limit"], what);
  }
  await tell(f, irisId, "At the machine");
  assert.deepEqual([await answers(await newest()), await says(4)], [null, null]);
});

test("a message from afar wakes an agent within its wake limit and never past it", slow, async t => {
  const f = await assembled(t), who = await chat(f, new Identity(), listenHello), agent = await f.start(who, "Moss", "builder"), far = await phone(t, f);
  const spent = () => f.view().waking!.total.lastHour;
  const listens = async () => { const open = watch(who); await settle(); return open; };
  await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 1 });
  const first = await listens();
  await far.writes(agent, "Within the limit");
  assert.equal((await first.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), spent()], [["Within the limit"], 1]);

  // The other kinds of message: an answer, with a receipt, with a task and to its role.
  const more = { answer: { replyTo: f.view().messages[0]!.id }, receipt: { ackRequested: true }, task: { taskId: await aTask(f) }, role: { to: { kind: "role", role: "builder" } } };
  const still = await listens();
  for (const [what, fields] of Object.entries(more)) {
    await far.writes(agent, what, fields);
    await settle(150);
    assert.deepEqual([still.done, stateOf(f, what).agent, stateOf(f, what).state, spent(), f.app.messages.waitingFromOperator(agent)], [false, agent, "queued", 1, []], what);
  }
  await tell(f, agent, "At the machine");
  assert.equal((await still.answer()).end, "waiting");
  assert.deepEqual(await who.reads(), [...Object.keys(more), "At the machine"]);

  // For its own limit, and then for the one of the workspace.
  for (const [n, limit] of [null, { kind: "wake_total", perHour: 1 }].entries()) {
    if (limit) {
      await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 30 });
      await act(f, limit);
    }
    const open = await listens(), before = spent();
    await far.writes(agent, `Past it ${n}`);
    await settle(150);
    assert.deepEqual([open.done, stateOf(f, `Past it ${n}`).state, spent(), f.app.messages.waitingFromOperator(agent)], [false, "queued", before, []]);
    await tell(f, agent, `At the machine ${n}`);
    assert.equal((await open.answer()).end, "waiting");
    assert.deepEqual([await who.reads(), spent()], [[`Past it ${n}`, `At the machine ${n}`], before + 1]);
  }
});

test("a wait that takes messages itself gets none from afar past a wake limit", slow, async t => {
  const f = await assembled(t), who = await chat(f, new Identity(), listenHello), agent = await f.start(who, "Moss", "builder"), far = await phone(t, f);
  await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 1 });
  await tell(f, agent, "The one of this hour");
  assert.deepEqual((await who.call("wait", { ms: 5_000 })).texts!.map(item => item.text), ["The one of this hour"]);
  const open = who.start("wait", { ms: 45_000 });
  await settle();
  await far.writes(agent, "Past it");
  await settle(150);
  assert.deepEqual([open.done, stateOf(f, "Past it").state], [false, "queued"]);
  await tell(f, agent, "At the machine");
  assert.ok((await open.answer()).texts!.some(item => item.text === "At the machine"));
});

// Each way to resume, as one body after the other.
const resumes: [string, (agentId: string) => Body[]][] = [
  ["a resume of an agent that is not paused", agentId => [{ kind: "pause", agentId, paused: false }]],
  ["a pause and a resume", agentId => [{ kind: "pause", agentId, paused: true }, { kind: "pause", agentId, paused: false }]],
  ["a resume while nothing is frozen", () => [{ kind: "freeze", enabled: false }]],
  ["a freeze and a resume", () => [{ kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }]]
];
test("a resume from afar starts no stopped chain again, and one at the machine does", slow, async t => {
  const { f, irisId, stop, goesOn, far } = await stopped(t);
  for (const [what, bodies] of resumes) {
    for (const body of bodies(irisId)) await far.does(body);
    assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"], what);
  }
  assert.deepEqual([f.view().frozen, f.agent("Iris").session!.paused], [false, false]);
  for (const [what, bodies] of resumes) {
    // Without a freeze there is nothing that the message service has to follow, so nothing happens there.
    const starts = what !== "a resume while nothing is frozen";
    for (const body of bodies(irisId)) await act(f, body);
    assert.equal(ended(f), starts ? 0 : 1, what);
    if (!starts) continue;
    assert.equal(await goesOn(), null, what);
    await act(f, { kind: "chain_resume" });
    await stop();
  }
});

test("a message from afar that waits for a resume from afar arrives, and nothing else goes on", slow, async t => {
  const { f, iris, irisId, goesOn, far } = await stopped(t);
  for (const [what, bodies] of resumes.filter(([, of]) => of("").length === 2)) {
    const [holds, resume] = bodies(irisId);
    await far.does(holds!);
    await far.writes(irisId, what);
    assert.equal(stateOf(f, what).state, "queued");
    await far.does(resume!);
    assert.deepEqual(await iris.reads(), [what]);
    assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"], what);
  }
});

test("the message service hears of a resume from afar as one that keeps the chains, also in a repeat", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), far = await phone(t, f), { messages } = f.app;
  const calls: unknown[][] = [], real = { freeze: messages.freeze, letGoOn: messages.letGoOn };
  let fails = false;
  messages.freeze = (...given) => { calls.push(["freeze", ...given]); if (fails) throw Error("disk is full"); real.freeze(...given); };
  messages.letGoOn = () => { calls.push(["letGoOn"]); real.letGoOn(); };
  t.after(() => Object.assign(messages, real));
  const did = () => calls.splice(0);
  await act(f, { kind: "freeze", enabled: true });
  await act(f, { kind: "freeze", enabled: false });
  await act(f, { kind: "pause", agentId: builderId, paused: false });
  // At the machine with exactly the arguments of before.
  assert.deepEqual(did(), [["freeze", true], ["freeze", false], ["letGoOn"]]);
  await far.does({ kind: "pause", agentId: builderId, paused: true });
  await far.does({ kind: "pause", agentId: builderId, paused: false });
  assert.deepEqual(did(), []);
  // The service failed then, so a repeat of the same action does it.
  fails = true;
  const on = far.text({ kind: "freeze", enabled: true });
  assert.match(far.ran(await far.free(on), "freeze").summary, /did not follow/);
  const off = far.text({ kind: "freeze", enabled: false });
  assert.match(far.ran(await far.proven(off), "resume").summary, /did not follow/);
  fails = false;
  // The repeat of the freeze needs no proof, and what is stored by now is the resume.
  far.ran(await far.free(on), "freeze again");
  assert.deepEqual(did(), [["freeze", true, true], ["freeze", false, true], ["freeze", false, true]]);
});

const goesOnAll: Body = { kind: "chain_resume" };
// From a remote browser it says how many messages from there wait.
const letsGo = (waiting: number): Body => ({ ...goesOnAll, waiting });
const passing = (messages: number, chats = 1) => `Agents may go on writing to each other. All chains start again.${messages === 0 ? ""
  : ` ${messages} waiting ${messages === 1 ? "message" : "messages"} that you wrote in a remote browser may wake ${chats} ${chats === 1 ? "chat" : "chats"} past a wake limit.`}`;
// A chat that has had its one wake-up of this hour, and listens again.
async function atItsLimit(t: TestContext) {
  const f = await assembled(t), who = await chat(f, new Identity(), listenHello), agent = await f.start(who, "Moss", "builder"), far = await phone(t, f);
  const spent = () => f.view().waking!.total.lastHour;
  const listens = async () => { const open = watch(who); await settle(); return open; };
  const passes = () => f.app.messages.waitingFromOperator(agent).map(message => f.view().messages.find(item => item.id === message)!.text);
  await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 1 });
  const first = await listens();
  await far.writes(agent, "The one of this hour");
  assert.equal((await first.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), spent()], [["The one of this hour"], 1]);
  return { f, who, agent, far, spent, listens, passes };
}

test("letting agents go on from a remote browser takes a proof and starts the stopped chains", slow, async t => {
  const { f, iris, sableId, goesOn, far } = await stopped(t);
  // What the agent is told is true for a remote browser too.
  assert.match((await write(iris, sableId, "Once more")).reason!, /The operator has to let the agents go on, which is possible from a remote browser too/);
  assert.deepEqual(await far.free(far.text(letsGo(0))), refusal);
  assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  // Nobody waits, so the answer names no message.
  assert.equal(far.ran(await far.proven(far.text(letsGo(0))), "go on").summary, passing(0));
  assert.deepEqual([ended(f), await goesOn()], [0, null]);
});

test("letting agents go on from a remote browser wakes a chat past its wake limit, once and only for what waited", slow, async t => {
  const { f, who, agent, far, spent, listens, passes } = await atItsLimit(t);
  const open = await listens();
  await far.writes(agent, "Waits");
  await settle(150);
  assert.deepEqual([open.done, passes(), spent()], [false, [], 1]);
  assert.deepEqual(await far.free(far.text(letsGo(1))), refusal);
  await settle(150);
  assert.deepEqual([open.done, passes()], [false, []]);
  const text = far.text(letsGo(1));
  assert.equal(far.ran(await far.proven(text), "go on").summary, passing(1));
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([passes(), spent()], [["Waits"], 2]);
  // One that was let go before counts while it waits, because a page cannot tell it apart.
  assert.deepEqual((await far.proven(far.text(letsGo(0)))).body, { status: "denied", code: "stale",
    message: "1 message that you wrote in a remote browser waits now, more than this page said. Look at the latest state and decide again." });
  // It has not read yet. Nothing wakes it a second time for the same message.
  const again = await listens();
  assert.equal(far.ran(await far.proven(far.text(letsGo(1))), "again").summary, passing(0));
  await settle(150);
  assert.deepEqual([again.done, spent()], [false, 2]);

  // What he writes after the proof waits, also after a repeat of it and after each resume.
  await far.writes(agent, "After it");
  assert.equal(far.ran(await far.proven(text), "a repeat").duplicate, true);
  for (const [, bodies] of resumes) for (const body of bodies(agent)) await far.does(body);
  await settle(150);
  assert.deepEqual([again.done, passes(), spent(), stateOf(f, "After it").state], [false, ["Waits"], 2, "queued"]);
  // The next proof is for that one.
  assert.equal(far.ran(await far.proven(far.text(letsGo(2))), "the next").summary, passing(1));
  assert.equal((await again.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), spent()], [["Waits", "After it"], 3]);
});

test("a repeat that makes up for a fault lets no message go that was written after the proof", slow, async t => {
  const { f, agent, far, passes } = await atItsLimit(t), { messages } = f.app, { letGoOn } = messages;
  t.after(() => { messages.letGoOn = letGoOn; });
  // One of the machine passes anyway, so it is not counted.
  await tell(f, agent, "At the machine");
  await far.writes(agent, "Before");
  await far.writes(agent, "Before too");
  messages.letGoOn = () => { throw Error("disk is full"); };
  const text = far.text(letsGo(2));
  assert.equal(far.ran(await far.proven(text), "go on").summary, `${passing(2)} The message service did not follow. Check Messages.`);
  await far.writes(agent, "Later");
  messages.letGoOn = letGoOn;
  assert.equal(far.ran(await far.proven(text), "a repeat").duplicate, true);
  assert.deepEqual(passes(), ["At the machine", "Before", "Before too"]);
  // The service says that something has changed, also when no chain was stopped.
  let told = 0;
  t.after(messages.onChange(() => { told += 1; }));
  assert.equal(ended(f), 0);
  messages.letGoOn();
  assert.equal(told, 1);
});

test("a message that is written between the prompt and the touch refuses the go-on move, and nothing is let go", slow, async t => {
  const { f, who, agent, far, spent, listens, passes } = await atItsLimit(t), other = await phone(t, f), open = await listens();
  const stale = (n: number) => ({ status: 200, body: { status: "denied", code: "stale",
    message: `${n} messages that you wrote in a remote browser wait now, more than this page said. Look at the latest state and decide again.` } });
  await far.writes(agent, "One");
  // From this browser, and from another one.
  for (const [n, from] of [[2, far], [3, other]] as const) {
    const text = far.text(letsGo(n - 1));
    assert.deepEqual(await far.proven(text, () => from.writes(agent, `Number ${n}`)), stale(n));
    await settle(150);
    assert.deepEqual([open.done, passes(), spent()], [false, [], 1]);
    // No receipt, so it is no repeat of something that was done.
    assert.deepEqual(await far.free(text), refusal);
  }
  // With the number of now, and the receipt keeps it.
  assert.equal(far.ran(await far.proven(far.text(letsGo(3))), "three").summary, passing(3));
  const [entry] = f.app.actions.audit(null, 1);
  assert.deepEqual([entry!.kind, entry!.detail.waiting], ["chain_resume", 3]);
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), spent()], [["One", "Number 2", "Number 3"], 2]);
  // More than wait is no reason to refuse.
  await far.writes(agent, "Last");
  assert.equal(far.ran(await far.proven(far.text(letsGo(1_000))), "fewer").summary, passing(1));
});

test("a refused go-on move starts no stopped chain either", slow, async t => {
  const { f, irisId, goesOn, far } = await stopped(t), stops = async () => assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  const answer = await far.proven(far.text(letsGo(0)), () => far.writes(irisId, "Meanwhile"));
  assert.deepEqual([answer.status, (answer.body as { code?: string }).code], [200, "stale"]);
  await stops();
  // A page from before the number. It is told what helps.
  assert.deepEqual(await far.proven(far.text(goesOnAll)), { status: 200, body: { status: "denied", code: "invalid",
    message: "This page did not say how many messages it lets go. Load it again, then try again. Nothing changed." } });
  await stops();
  // A number that is none costs no touch.
  assert.deepEqual([-1, 1.5, 10_001, "1", null].map(waiting => far.asks({ ...goesOnAll, waiting })), [false, false, false, false, false]);
  assert.deepEqual([9_999, 10_000].map(waiting => far.asks(letsGo(waiting))), [true, true]);
  // The machine lets none go, so it takes no number, as before.
  for (const waiting of [0, 1]) {
    const outcome = await f.submit(letsGo(waiting));
    assert.deepEqual([outcome.status, "code" in outcome && outcome.code], ["denied", "invalid"]);
  }
  await stops();
  await act(f, goesOnAll);
  assert.deepEqual([ended(f), await goesOn()], [0, null]);
});

test("a group message that is let go counts once, and each chat that it can wake counts too", slow, async t => {
  const { f, who, agent, far, listens } = await atItsLimit(t);
  const fern = await chat(f, new Identity(), listenHello), fernId = await f.start(fern, "Fern", "builder");
  await act(f, { kind: "wake", agentId: fernId, enabled: true, perHour: 1 });
  const first = watch(fern);
  await settle();
  await far.writes(fernId, "The one of Fern");
  assert.equal((await first.answer()).end, "waiting");
  await fern.reads();
  const opens = [await listens(), watch(fern)];
  await settle();
  far.ran(await far.free(far.text(message({ kind: "group", ids: [agent, fernId] }, "To both"))), "a group");
  await settle(150);
  assert.deepEqual(opens.map(open => open.done), [false, false]);
  assert.equal(far.ran(await far.proven(far.text(letsGo(1))), "both").summary, passing(1, 2));
  for (const open of opens) assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), await fern.reads()], [["To both"], ["To both"]]);
});

test("ending the time without the operator starts no stopped chain, however often it is pressed", slow, async t => {
  const { f, goesOn, far } = await stopped(t);
  for (const press of [1, 2, 3]) {
    await far.does({ kind: "unattended", hours: null });
    assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"], `press ${press}`);
  }
});

test("a role communication limit of tier A where none was lets no message pass", slow, async t => {
  const f = await assembled(t), sable = await chat(f), iris = await chat(f), far = await phone(t, f);
  await f.start(sable, "Sable", "builder", { tier: "C", confirmed: true });
  const irisId = await f.start(iris, "Iris", "reviewer", { tier: "C", confirmed: true });
  assert.equal((await write(sable, irisId, "Without one")).error, "no_route");
  await far.does({ kind: "route", from: "builder", to: "reviewer", tier: "A" });
  assert.equal((await write(sable, irisId, "With A")).error, "route_tier");
  assert.deepEqual(await iris.reads(), []);
  await route(f, "builder", "reviewer", "B");
  assert.equal((await write(sable, irisId, "With B")).error, undefined);
});

test("letting agents go on wakes nobody while waking is turned off, and the same at the machine lets no message from afar go", slow, async t => {
  const { f, who, agent, far, spent, listens, passes } = await atItsLimit(t), open = await listens();
  await far.writes(agent, "Waits");
  // At the machine it is for the chains. A message that he writes there wakes the chat anyway.
  assert.equal((await act(f, goesOnAll)).summary, passing(0));
  await settle(150);
  assert.deepEqual([open.done, passes(), spent()], [false, [], 1]);
  for (const off of [{ kind: "wake_all", enabled: false }, { kind: "wake", agentId: agent, enabled: false, perHour: 1 }]) await act(f, off);
  await far.does(letsGo(1));
  await settle(150);
  assert.deepEqual([open.done, passes(), spent()], [false, ["Waits"], 1]);
  await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 1 });
  await settle(150);
  assert.equal(open.done, false);
  await act(f, { kind: "wake_all", enabled: true });
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([await who.reads(), spent()], [["Waits"], 2]);
});

test("one proof releases a stopped chain and a wake limit together", slow, async t => {
  const f = await assembled(t), far = await phone(t, f);
  const join = async (name: string, role: string) => { const who = await chat(f, new Identity(), listenHello); return { who, id: await f.start(who, name, role) }; };
  const sable = await join("Sable", "builder"), iris = await join("Iris", "reviewer");
  await route(f, "builder", "reviewer");
  await route(f, "reviewer", "builder");
  await act(f, { kind: "chain", limit: 1 });
  await act(f, { kind: "wake", agentId: iris.id, enabled: true, perHour: 1 });
  const first = watch(iris.who);
  await settle();
  assert.equal((await write(sable.who, iris.id, "Question")).error, undefined);
  assert.equal((await first.answer()).end, "waiting");
  await iris.who.reads();
  const answers = async () => (await write(iris.who, sable.id, "Answer")).error ?? null;
  assert.equal(await answers(), "chain_ended");
  const open = watch(iris.who);
  await settle();
  await far.writes(iris.id, "Waits");
  await settle(150);
  assert.deepEqual([open.done, ended(f)], [false, 1]);
  await far.does(letsGo(1));
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([ended(f), await answers(), await iris.who.reads()], [0, null, ["Waits"]]);
});

test("what was let go still passes the wake limit after a restart, and nothing else does", slow, async t => {
  const { f, who, agent, far } = await atItsLimit(t);
  await far.writes(agent, "Waits");
  await far.does(letsGo(1));
  await far.writes(agent, "Later");
  const [waits] = ["Waits"].map(text => f.view().messages.find(item => item.text === text)!.id);
  await f.restart();
  assert.deepEqual(f.app.messages.waitingFromOperator(agent), [waits]);
  const back = await chat(f, who.identity, listenHello), open = watch(back);
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual(await back.reads(), ["Waits", "Later"]);
});

test("a message for a role that was let go wakes the next holder of the role past its limit, and never leaves for the other own computer", slow, async t => {
  const { f, agent, far, spent } = await atItsLimit(t);
  const fern = await chat(f, new Identity(), listenHello), fernId = await f.start(fern, "Fern", "builder");
  await makePrimary(f, agent);
  await act(f, { kind: "wake_total", perHour: 1 });
  far.ran(await far.free(far.text(message({ kind: "role", role: "builder" }, "To the builder"))), "a role");
  assert.equal(stateOf(f, "To the builder").agent, agent);
  await far.does(letsGo(1));
  const open = watch(fern);
  await settle(150);
  assert.equal(open.done, false);
  await makePrimary(f, fernId);
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([await fern.reads(), spent()], [["To the builder"], 2]);

  const there = await boards(t), { host, away, sable, heronThere } = there, other = await phone(t, host);
  await makePrimary(host, sable.id);
  other.ran(await other.free(other.text(message({ kind: "role", role: "builder" }, "Let go"))), "a role");
  assert.equal(stateOf(host, "Let go").state, "queued");
  await other.does(letsGo(1));
  await makePrimary(host, heronThere);
  const { state, reason } = stateOf(host, "Let go");
  assert.ok(state === "unsupported" && reason!.endsWith(notThere), `${state} ${reason}`);
  await settle(150);
  assert.equal(away.view().messages.some(item => item.text === "Let go"), false);
});

// The message service cannot read or write its tables.
const tables = ["dash_deliveries", "dash_chain_ended"];
function failing(t: TestContext, f: Service) {
  const { messages } = f.app, { freeze } = messages;
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  // Only while it follows a freeze or a resume. All else in the service goes on.
  messages.freeze = (...given) => {
    for (const table of tables) db.exec(`ALTER TABLE ${table} RENAME TO ${table}_away`);
    try { freeze(...given); } finally { for (const table of tables) db.exec(`ALTER TABLE ${table}_away RENAME TO ${table}`); }
  };
  return () => { messages.freeze = freeze; };
}
const lost = /did not follow/;

test("a repeated freeze of the machine starts no chain when the resume came from afar", slow, async t => {
  const { f, goesOn, far } = await stopped(t), repair = failing(t, f);
  const { version, policyVersion } = f.view();
  const freezes = { kind: "freeze", enabled: true, operationId: "freeze-here", expectedVersion: version, policyVersion };
  assert.match((await act(f, freezes)).summary, lost);
  assert.match(far.ran(await far.proven(far.text({ kind: "freeze", enabled: false })), "resume").summary, lost);
  repair();
  const again = await act(f, freezes);
  assert.deepEqual([again.duplicate, lost.test(again.summary), f.view().frozen], [true, false, false]);
  assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
  // A resume of the machine after that starts them, as always.
  await act(f, { kind: "freeze", enabled: true });
  await act(f, { kind: "freeze", enabled: false });
  assert.deepEqual([ended(f), await goesOn()], [0, null]);
});

test("a free repeat from afar never finishes a resume of the machine that starts chains", slow, async t => {
  const { f, irisId, stop, goesOn, far } = await stopped(t);
  // Each thing that starts them after that.
  const starts: Body[][] = [[{ kind: "chain_resume" }], [{ kind: "pause", agentId: irisId, paused: false }],
    [{ kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }], [message(toAgent(irisId), "At the machine")]];
  for (const [n, bodies] of starts.entries()) {
    const repair = failing(t, f), freezes = far.text({ kind: "freeze", enabled: true });
    assert.match(far.ran(await far.free(freezes), "freeze").summary, lost);
    const { version, policyVersion } = f.view();
    const resumes = { kind: "freeze", enabled: false, operationId: `resume-here-${n}`, expectedVersion: version, policyVersion };
    assert.match((await act(f, resumes)).summary, lost);
    repair();
    assert.equal(far.ran(await far.free(freezes), "freeze again").duplicate, true);
    assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
    // Known and strict: his own repeat, and another resume of everything, say that work goes on, and
    // the chains stay stopped. The page shows them.
    for (const body of [resumes, { kind: "freeze", enabled: false }]) {
      assert.match((await act(f, body)).summary, /^Resumed work\. Earlier approvals must be given again\.$/);
      assert.deepEqual([ended(f), await goesOn()], [1, "chain_ended"]);
    }
    for (const body of bodies) await act(f, body);
    assert.deepEqual([ended(f), await goesOn()], [0, null], bodies[0]!.kind);
    await act(f, { kind: "chain_resume" });
    await stop();
  }
});

test("a freeze from afar ends the time without the operator, and a resume does not bring it back", slow, async t => {
  const { f } = await pair(t), far = await phone(t, f), until = () => f.view().chains!.unattended!.until;
  await act(f, { kind: "unattended", hours: 1 });
  assert.notEqual(until(), null);
  await far.does({ kind: "freeze", enabled: true });
  assert.equal(until(), null);
  await far.does({ kind: "freeze", enabled: false });
  assert.equal(until(), null);
});

test("messages from afar have ten places of their own, and those of the machine have theirs", slow, async t => {
  const f = await assembled(t), who = await chat(f, new Identity(), listenHello), agent = await f.start(who, "Moss", "builder"), far = await phone(t, f);
  const failed = (text: string) => { const { state, reason } = stateOf(f, text); return [state, /^Too many messages already wait/.test(reason ?? "")]; };
  const full = ["failed", true], waits = ["queued", false];
  await act(f, { kind: "wake", agentId: agent, enabled: true, perHour: 1 });
  await tell(f, agent, "The one of this hour");
  assert.equal((await watch(who).answer()).end, "waiting");
  await who.reads();
  const open = watch(who);
  await settle();
  for (let n = 1; n <= 11; n++) await far.writes(agent, `Afar ${n}`);
  assert.deepEqual([failed("Afar 10"), failed("Afar 11"), open.done], [waits, full, false]);
  // The machine still gets through, past the wake limit too.
  await tell(f, agent, "At the machine");
  assert.deepEqual(failed("At the machine"), waits);
  assert.equal((await open.answer()).end, "waiting");
  // An inbox call hands over ten.
  assert.deepEqual([(await who.reads()).length, await who.reads()], [10, ["At the machine"]]);

  // The other way round. An id of the machine in capitals takes none of the places from afar.
  // With nine from afar waiting the machine still has all its 50.
  for (let n = 1; n <= 9; n++) await far.writes(agent, `Again ${n}`);
  for (let n = 1; n <= 51; n++) await tell(f, agent, `Here ${n}`, { operationId: `RELAY:${n}` });
  assert.deepEqual([failed("Here 50"), failed("Here 51")], [waits, full]);
  for (const n of [10, 11]) await far.writes(agent, `Again ${n}`);
  assert.deepEqual([failed("Again 10"), failed("Again 11")], [waits, full]);
});

test("a message to an agent, a group or a role is free only when all its readers are on this computer", slow, async t => {
  const { host, sable, irisThere } = await own(t), far = await phone(t, host);
  const moss = await joins(host, "Moss", "reviewer");
  // A managed guest gets its messages from this service.
  const peer = await host.peer();
  const agent = await host.start(peer, "Guest", "builder");
  await far.closed(message(toAgent(agent), "Nobody knows how it takes messages"), "no kind yet");
  host.app.attachText(agent, () => true);
  const page = () => factsOfView(host.view(), host.app.sessions.clock());
  const cases: [string, To, "no" | "yes"][] = [
    ["here", toAgent(sable.id), "no"], ["a guest", toAgent(agent), "no"], ["there", toAgent(irisThere), "yes"], ["nobody", toAgent("nobody"), "yes"], ["himself", toAgent("operator"), "yes"],
    ["both here", { kind: "group", ids: [sable.id, moss.id] }, "no"], ["one there", { kind: "group", ids: [sable.id, irisThere] }, "yes"],
    ["one there first", { kind: "group", ids: [irisThere, sable.id] }, "yes"], ["the third one there", { kind: "group", ids: [sable.id, moss.id, irisThere] }, "yes"], ["one unknown", { kind: "group", ids: [sable.id, "nobody"] }, "yes"],
    ["a role here", { kind: "role", role: "builder" }, "no"], ["a role that nobody holds", { kind: "role", role: "orchestrator" }, "yes"]
  ];
  for (const [what, to, where] of cases) {
    const body = message(to, "Hello") as unknown as IntentBody;
    assert.equal(far.facts().elsewhere(to as never), where, what);
    assert.equal(moveOf(body, far.facts()), where === "no" ? "message" : "message_elsewhere", what);
    assert.equal(moveOf(body, page()), moveOf(body, far.facts()), `the page: ${what}`);
    if (where === "yes") await far.closed(message(to, "Hello"), what);
    else if (what !== "a guest") far.ran(await far.free(far.text(message(to, `Hello, ${what}`))), what);
  }
  for (const role of roles) assert.equal(moveOf(message({ kind: "role", role }, "x") as never, page()), moveOf(message({ kind: "role", role }, "x") as never, far.facts()), role);
  // The action layer takes no such group. If it did, nobody would be known.
  assert.equal(far.facts().elsewhere({ kind: "group", ids: [] }), "yes");
  // What only looks like a plain message.
  for (const more of [{ sender: "operator" }, { own: true }, { fromAfar: false }, { origin: "x" }]) {
    await far.closed(message(toAgent(sable.id), "Hello", more), JSON.stringify(more));
  }
  // A confirmation of a secret is not free, and a proof for it can begin. One that was given for
  // something else does not count for it, even past the door.
  const secretly = () => message(toAgent(sable.id), "Hello", { secretConfirmedFor: [sable.id] }), seen = host.view().messages.length;
  assert.deepEqual(await far.free(far.text(secretly())), refusal);
  assert.equal(far.asks(secretly()), true);
  const covered = await host.app.actions.submit(JSON.parse(far.text(secretly())), { transport: "relay", session: "s", covered: { method: "passkey", at: 1 } });
  assert.deepEqual(covered.status === "denied" && [covered.code, covered.message], ["forbidden", secretAtTheMachine]);
  assert.equal(host.view().messages.length, seen);
  far.ran(await far.proven(far.text(secretly())), "with a proof for it");
  assert.equal(host.view().messages.length, seen + 1);
  // An id of the local page is none of a remote browser, and the other way round.
  assert.deepEqual(await far.free(far.text(message(toAgent(sable.id), "Local")).replace("relay:", "local:")), refusal);
  assert.equal((await host.submit({ ...message(toAgent(sable.id), "Local"), operationId: "relay:local" })).status, "denied");

  // The page counts the end of a working session to the millisecond, as the service does.
  const builder: To = { kind: "role", role: "builder" }, view = host.view();
  const { expires } = view.agents.find(item => item.id === sable.id)!.session! as { expires: number };
  assert.deepEqual([expires - 1, expires].map(now => factsOfView(view, now).elsewhere(builder as never)), ["no", "yes"]);
  assert.deepEqual([expires - 1, expires].map(now => factsOfView(view, now).elsewhere(toAgent(sable.id) as never)), ["no", "no"]);

  // Its holder has ended, so the next one can be anybody. It has access, so by itself it is still known.
  host.time.advance(2 * hour + 1);
  await turn();
  assert.deepEqual([far.facts().elsewhere({ kind: "role", role: "builder" }), far.facts().elsewhere(toAgent(sable.id) as never)], ["yes", "no"]);
  assert.deepEqual([page().elsewhere(builder as never), page().elsewhere(toAgent(sable.id) as never)], ["yes", "no"]);
  await far.closed(message(builder, "Hello"), "an ended holder");
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  assert.equal(far.facts().elsewhere(toAgent(sable.id) as never), "yes");
});

test("a message from afar never reaches the other own computer, where it would start chains", slow, async t => {
  const { host, away, iris, irisThere } = await own(t), far = await phone(t, host);
  const moss = await joins(away, "Moss", "builder");
  await openRoutes(away);
  await act(away, { kind: "chain", limit: 1 });
  assert.equal((await write(moss, iris.id, "Question")).error, undefined);
  await iris.reads();
  assert.equal((await write(iris, moss.id, "Answer")).error, "chain_ended");
  await far.closed(message(toAgent(irisThere), "From afar"), "there");
  await settle(150);
  assert.deepEqual([ended(away), away.view().messages.some(item => item.text === "From afar")], [1, false]);
  await tell(host, irisThere, "At the machine");
  await until(() => ended(away) === 0, "the chain there");
});

test("a message from afar whose role moves to the other own computer while it waits ends with the reason", slow, async t => {
  const pair = await boards(t), { host, away, awayId, sable, heron, heronThere } = pair, far = await phone(t, host);
  await makePrimary(host, sable.id);
  const role: To = { kind: "role", role: "builder" };
  const here = async (text: string) => { far.ran(await far.free(far.text(message(role, text))), text); assert.equal(stateOf(host, text).state, "queued"); };
  const gone = (text: string) => {
    const { agent, state, reason } = stateOf(host, text);
    assert.deepEqual([agent, state], [heronThere, "unsupported"], `${text}: ${reason}`);
    assert.ok(reason!.endsWith(notThere), reason!);
  };
  // One of the machine goes there with the role.
  await here("Waits");
  confirmed(await host.submit(message(role, "At the machine")));
  await makePrimary(host, heronThere);
  gone("Waits");
  await until(() => away.view().messages.some(item => item.text === "At the machine"), "the message of the machine");
  assert.deepEqual(await heron.reads(), ["At the machine"]);
  await until(() => stateOf(host, "At the machine").state === "delivered", "the receipt");
  // Now the role is held there.
  await far.closed(message(role, "Held there"), "held there");

  // While everything is frozen it waits. It ends with the resume.
  await makePrimary(host, sable.id);
  await freeze(host, true);
  await here("Frozen");
  await makePrimary(host, heronThere);
  assert.equal(stateOf(host, "Frozen").state, "queued");
  await freeze(host, false);
  gone("Frozen");

  // And while that computer is not linked it does not wait for the link. Behind one that does,
  // it waits as long as that one, and leaves no more than before.
  await makePrimary(host, sable.id);
  await freeze(host, true);
  await here("Not linked");
  confirmed(await host.submit(message(role, "Waits for the link")));
  await here("Behind it");
  await makePrimary(host, heronThere);
  await cut(host, away, awayId);
  await freeze(host, false);
  gone("Not linked");
  for (const text of ["Waits for the link", "Behind it"]) assert.equal(stateOf(host, text).state, "queued");
  await until(() => { host.time.advance(1_000); away.time.advance(1_000); return away.view().messages.some(item => item.text === "Waits for the link"); }, "the link");
  await until(() => stateOf(host, "Behind it").state !== "queued", "the end of the last one");
  gone("Behind it");
  await settle(150);
  assert.deepEqual(away.view().messages.map(item => item.text), ["At the machine", "Waits for the link"]);
  // It is over for good, also after the role came back.
  await makePrimary(host, sable.id);
  for (const text of ["Waits", "Frozen", "Not linked", "Behind it"]) gone(text);
});

test("only the id says that a message came from afar, and whoever hands it over is told", slow, async t => {
  const { f, irisId } = await pair(t), far = await phone(t, f), { messages } = f.app;
  await far.writes(irisId, "From afar");
  await tell(f, irisId, "relay: at the machine");
  confirmed(await f.submit({ ...message(toAgent(irisId), "An id with the word"), operationId: "op.relay:1" }));
  const ids = f.view().messages.map(item => item.id);
  assert.deepEqual(ids.map(id => messages.read(id)!.fromAfar), [true, false, false]);
  assert.deepEqual(messages.waitingFor(irisId), ids);
  assert.deepEqual(messages.waitingFromOperator(irisId), ids.slice(1));
});
