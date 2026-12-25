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
import { cut, freeze, joins, openRoutes, write } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import { boards, makePrimary } from "./ar12-own-tasks-kit.js";
import { chat, opId, pair, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { listenHello, watch } from "./ar12-wake-kit.js";

const slow = { timeout: 120_000 };
const refusal = { status: 403, body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } };
const notThere = "Not sent. You wrote it in a remote browser, and this agent is on another computer, where it could lift limits. Write it at the machine.";
type Body = { kind: string; [field: string]: unknown };
type To = { kind: "agent"; id: string } | { kind: "role"; role: string } | { kind: "group"; ids: string[] };
const toAgent = (id: string): To => ({ kind: "agent", id });
const message = (to: To, text: string, more: object = {}): Body => ({ kind: "message", to, text, taskId: null, replyTo: null, ackRequested: false, ...more });

let operations = 0;
// A signed-in browser with a passkey, before the door of this service.
async function phone(t: TestContext, f: Service) {
  const key = device(), of = await ready(t, 1, true, { passkeyOf: () => key.row() });
  Object.defineProperty(of.clock, "now", { get: f.time.clock });
  Object.defineProperty(of.steady, "now", { get: f.time.steady });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { clock } = f.app.sessions, none = () => null;
  const role = createRoleFacts({ db, clock, trusted: machine => f.machine(machine)?.host === true || f.app.devices.proven(machine),
    frozenAt: () => false, wakeOf: none, numberOf: none, restarts: () => undefined });
  const proofs = createProofs({ state: of.state, read: parseIntent, ...role, clock: f.time.clock, steady: f.time.steady });
  const access = createAccess({ state: f.app.state, actions: f.app.actions, clock: f.time.clock, steady: f.time.steady, timers: f.time.timers, bounds: defaults });
  t.after(() => access.stop());
  const door = access.relay({ mayAct: proofs.allows, history: true });
  const session = door.begin({ id: id(1), expires: f.time.clock() + 30 * 24 * hour })!;
  const tab: ProofChannel = { browser: id(1), handshake: createHash("sha256").update("line").digest(), session, isOpen: () => true };
  type Reply = Awaited<ReturnType<typeof door.submit>>;
  const free = (text: string) => door.submit(session, { value: JSON.parse(text) as object }, () => {}, null);
  function text(body: Body) {
    const { version, policyVersion } = f.view();
    return JSON.stringify({ operationId: `relay:${++operations}`, expectedVersion: version, ...body.kind === "message" ? {} : { policyVersion }, ...body });
  }
  async function proven(text: string) {
    const begun = proofs.begin(tab, { type: "prove_begin", purpose: "action", body: text });
    assert.ok(begun.ok, text);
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
    facts: role.facts, text, free, proven, ran,
    writes: async (to: string, words: string, more: object = {}) => ran(await free(text(message(toAgent(to), words, more))), words),
    // As a page does it: a resume with the passkey, everything else without.
    does: async (body: Body) => ran(await (body.paused === false || body.enabled === false ? proven : free)(text(body)), JSON.stringify(body)),
    async closed(body: Body, what: string) {
      const seen = f.view().messages.length;
      assert.deepEqual(await free(text(body)), refusal, what);
      assert.equal(proofs.begin(tab, { type: "prove_begin", purpose: "action", body: text(body) }).ok, false, what);
      assert.equal(f.view().messages.length, seen, what);
    }
  };
}
const act = async (f: Service, body: Body) => confirmed(await f.submit(body));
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
  assert.deepEqual([await answers(await newest()), await says(3)], ["write_limit", "write_limit"]);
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
    ["one there first", { kind: "group", ids: [irisThere, sable.id] }, "yes"], ["one unknown", { kind: "group", ids: [sable.id, "nobody"] }, "yes"],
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
  for (const more of [{ sender: "operator" }, { own: true }, { fromAfar: false }, { origin: "x" }, { secretConfirmedFor: [sable.id] }]) {
    await far.closed(message(toAgent(sable.id), "Hello", more), JSON.stringify(more));
  }
  // An id of the local page is none of a remote browser, and the other way round.
  assert.deepEqual(await far.free(far.text(message(toAgent(sable.id), "Local")).replace("relay:", "local:")), refusal);
  assert.equal((await host.submit({ ...message(toAgent(sable.id), "Local"), operationId: "relay:local" })).status, "denied");

  // Its holder has ended, so the next one can be anybody. It has access, so by itself it is still known.
  host.time.advance(2 * hour + 1);
  await turn();
  assert.deepEqual([far.facts().elsewhere({ kind: "role", role: "builder" }), far.facts().elsewhere(toAgent(sable.id) as never)], ["yes", "no"]);
  await far.closed(message({ kind: "role", role: "builder" }, "Hello"), "an ended holder");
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
