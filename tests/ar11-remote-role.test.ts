// #50, step 1. What a remote browser may do freely, with a proof, or only at the machine. The
// door is the one of createAccess, before the assembled service with its real task service and
// a store in a temporary folder. Chats, passkey and credential store are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { roles, sessionPresets, type IntentBody, type Outcome, type Role, type Tier } from "../dashboard/src/contracts.js";
import { changedMeanwhile, factsOfView, moveOf, remoteRefusalOf, ruleOf, remoteNeeds, whyMachine, type Facts, type Move, type Need } from "../dashboard/src/shared/remote-role.js";
import { plainSent, stricterSent } from "../dashboard/src/shared/remote-view.js";
import { hasMark, masked, maskMark, secretShapes } from "../dashboard/src/shared/secret.js";
import { needsProof, tierAtTheMachine } from "../src/dashboard/actions/afar.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createAccess } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import { createRequests, type Proof } from "../src/dashboard/host/requests.js";
import { redact } from "../src/dashboard/messages/redact.js";
import { challengeOf, createProofs, type ProofChannel, type ProofOptions } from "../src/dashboard/remote/proofs.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { createTextRules } from "../src/dashboard/text/rules.js";
import { Authority } from "../src/task-authority.js";
import { confirmed, task } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { turn } from "./ar4-host-support.js";
import { device, id, ready } from "./ar11-remote-kit.js";
import { own } from "./ar12-own-kit.js";
import { across, cut, freeze, joins } from "./ar12-machines-kit.js";
import { boards, does } from "./ar12-own-tasks-kit.js";
import { chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 120_000 };
const refusal = { status: 403, body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } };
const moves = Object.keys(remoteNeeds) as Move[];
const needing = (need: Need) => moves.filter(move => remoteNeeds[move] === need);
// The shapes of the test for redact(), in ar4-messages-history.test.ts. All are made up.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
const samples = [
  `sk-${letters}`, `sk-ant-api03-${letters}`, `ghp_${letters}`, `github_pat_${letters}`, `xoxb-${letters}`,
  `AKIA${"ABCDEFGHIJKLMNOP"}`, `ASIA${"ABCDEFGHIJKLMNOP"}`, `AIza${letters.slice(0, 35)}`, `Bearer ${letters}`,
  `eyJ${letters.slice(0, 12)}.${letters.slice(0, 12)}.${letters.slice(0, 12)}`,
  "pass" + `word = "${letters}"`, "api_" + `key: '${letters}'`,
  `-----BEGIN ${"RSA PRIVATE"} KEY-----\n${letters}\n-----END ${"RSA PRIVATE"} KEY-----`
];
// Short enough for the name of an agent.
const hiddenName = samples[2]!.slice(0, 30);
const hiddenText = `Use ${samples[2]} here`;
// Small enough for a key, so an agent can choose it as the id of a task or as a resource.
const hiddenKey = "sk-" + letters.toLowerCase().slice(0, 24);

// Actions of these kinds name no policy version.
const bare = new Set(["message", "create", "deliver", "correct", "cancel", "interrupt", "verify", "resolve", "reconcile", "handoff", "retire", "device"]);
let operations = 0;
type Body = { kind: string; [field: string]: unknown };

// A signed-in browser with a passkey, before the door of this service.
async function remote(t: TestContext, f: Service, more: Partial<ProofOptions> & { trusted?: (machine: string) => boolean; frozenAt?: (machine: string) => boolean | null } = {}) {
  const phone = device(), of = await ready(t, 1, true, { passkeyOf: () => phone.row() });
  Object.defineProperty(of.clock, "now", { get: f.time.clock });
  Object.defineProperty(of.steady, "now", { get: f.time.steady });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { clock } = f.app.sessions;
  // The view with what it will say about the freeze of other computers. No part of the service
  // fills that field yet. What cannot be asked is not known.
  const seen = () => {
    const view = f.view();
    const frozen = (machine: string) => { try { return frozenAt(machine) ?? null; } catch { return null; } };
    return { ...view, remoteMinutes: { minutes: 5, most: 120 }, machines: view.machines.map(row => row.own ? { ...row, own: { ...row.own, frozen: frozen(row.id) } } : row) };
  };
  const page = () => factsOfView(seen(), clock());
  // As the page of a remote browser has them.
  const pageAfar = () => factsOfView(stricterSent.view(seen()), clock());
  const trusted = more.trusted ?? ((machine: string) => f.machine(machine)?.host === true || f.app.devices.proven(machine));
  // What the other computers say about their freeze from now on. It is forgotten with the link,
  // as in the service, which gives nobody this fact yet.
  const freezes = new Map<string, boolean>();
  t.after(f.app.devices.onMessage((machine, body) => {
    const { op, frozen } = body as { op?: string; frozen?: unknown };
    if ((op === "text_frozen" || op === "chat_state") && typeof frozen === "boolean") freezes.set(machine, frozen);
  }));
  const frozenAt = more.frozenAt ?? ((machine: string) => {
    const row = f.machine(machine);
    return row?.host ? false : row?.connected === true ? freezes.get(machine) ?? false : null;
  });
  const roleWith = (sent: typeof stricterSent) => createRoleFacts({ db, clock, view: f.view, shown: { sent }, trusted, frozenAt,
    wakeOf: agent => page().wakeOf(agent), numberOf: name => page().numberOf(name), restarts: () => page().restarts() });
  const role = roleWith(stricterSent);
  // What the page and the service know when this set is the one that is sent.
  const both = (sent: typeof stricterSent): [Facts, Facts] => [factsOfView(sent.view(seen()), clock()), roleWith(sent).facts()];
  const proofs = createProofs({ state: of.state, read: parseIntent, ...role, clock: f.time.clock, steady: f.time.steady, ...more });
  // Here the allowance for free actions never runs out. See ar11-door-limit.test.ts.
  const free = { browser: { atOnce: 1e6, everyMs: 1 }, together: { atOnce: 1e6, everyMs: 1 } };
  const access = createAccess({ free, state: f.app.state, actions: f.app.actions, clock: f.time.clock, steady: f.time.steady, timers: f.time.timers, bounds: defaults });
  t.after(() => access.stop());
  const door = access.relay({ mayAct: proofs.allows, why: () => null, sent: stricterSent, history: true });
  const session = door.begin({ id: id(1), expires: f.time.clock() + 30 * 24 * hour })!;
  assert.ok(session);

  const replies = new Map<number, { status: number; body: Record<string, unknown> }>();
  const line = door.open({ waiting: 0, close() {}, cut() {}, send(text) {
    const frame = JSON.parse(text) as { type: string; id: number; status: number; body: Record<string, unknown> };
    if (frame.type === "reply") replies.set(frame.id, { status: frame.status, body: frame.body });
  } }, session)!;
  line.start();
  // The text of an action as a page sends it.
  function text(body: Body) {
    const { version, policyVersion } = f.view();
    return JSON.stringify({ operationId: `relay:${++operations}`, expectedVersion: version, ...bare.has(body.kind) ? {} : { policyVersion }, ...body });
  }
  let number = 0;
  // A frame written by hand, without a proof.
  async function plain(body: string) {
    line.receive(JSON.stringify({ type: "intent", id: ++number, body }));
    for (let i = 0; i < 50 && !replies.has(number); i++) await turn();
    return replies.get(number)!;
  }
  const tab: ProofChannel = { browser: id(1), handshake: createHash("sha256").update("line").digest(), session, isOpen: () => true };
  const begin = (body: string) => proofs.begin(tab, { type: "prove_begin", purpose: "action", body });
  // What the page does with the answer to begin().
  async function touch(begun: ReturnType<typeof begin>, action: string) {
    assert.ok(begun.ok);
    const { ref, nonce, expires } = begun.send;
    const challenge = challengeOf({ binding: tab.handshake, browser: tab.browser, nonce: Buffer.from(nonce, "base64url"), expires, purpose: "action", action });
    const result = await proofs.prove(tab, { type: "prove", ref, passkey: phone.get({ challenge }) });
    return result.ok && result.purpose === "action" ? result : null;
  }
  const act = (action: object, given: Proof | null) => door.submit(session, { value: action }, () => {}, given);
  async function proven(body: string) {
    const result = await touch(begin(body), body);
    assert.ok(result);
    return result;
  }
  // The whole way with a proof.
  async function prove(body: string) {
    const { action, given } = await proven(body);
    return act(action, given);
  }
  const moveIn = (facts: Facts, body: string) => { const read = parseIntent(JSON.parse(body)); assert.ok("intent" in read, body); return moveOf(read.intent, facts); };
  // Everything that the service has stored, but for the time that it saw last.
  const dump = () => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name<>'dash_clock' ORDER BY name").all()
    .map(({ name }) => [name, db.prepare(`SELECT * FROM "${String(name)}"`).all()]));
  const { facts } = role;
  return { of, db, role, frozenAt, proofs, page, both, text, plain, begin, touch, act, proven, prove, dump, session, facts,
    move: (body: Body) => moveIn(facts(), text(body)), moveOfPage: (body: Body) => moveIn(pageAfar(), text(body)) };
}
type Remote = Awaited<ReturnType<typeof remote>>;
const ran = (answer: { status: number; body: object } | undefined, what: string) => {
  assert.equal(answer?.status, 200, `${what} ${JSON.stringify(answer)}`);
  assert.equal((answer!.body as Outcome).status, "confirmed", `${what} ${JSON.stringify(answer)}`);
};
// Refused before a touch, without a proof, and with the proof of something else.
async function closed(far: Remote, body: Body, what: string) {
  assert.deepEqual(await far.plain(far.text(body)), refusal, what);
  assert.equal(far.begin(far.text(body)).ok, false, what);
}
const decide = (f: Service, taskId: string, approved: boolean): Body => {
  const { version } = f.row(taskId);
  return { kind: "decide", approvalId: `gate-${taskId}-${version}`, approved, note: "Checked", taskId, taskVersion: version };
};
const handoff = (f: Service, taskId: string, target: string): Body => ({ kind: "handoff", taskId, target, evidence: "Goes on there", taskVersion: f.row(taskId).version });

// Facts that nobody has.
const nothingKnown: Facts = { now: 1_000, endOf: () => null, agentOf: () => null, stoppedOf: () => null, limitOf: () => null, taskOf: () => null, primaryOf: () => null, readersShown: () => false,
  elsewhere: () => "yes", wakeOf: () => null, numberOf: () => null, restarts: () => undefined };
const judged = (body: object, facts: Partial<Facts> = {}) => moveOf(body as IntentBody, { ...nothingKnown, ...facts });

test("there are 75 moves, and each one has the need that was decided", () => {
  assert.equal(moves.length, 75);
  assert.deepEqual(needing("nothing").sort(), ["cancel", "chain_shorter", "correct", "create", "deliver", "deny", "earlier_end", "freeze_on", "handoff_same", "interrupt", "message",
    "own_restarts_less", "pause_on", "remote_minutes_less", "remote_places_less", "retire", "revoke", "route_stricter", "tier_lower", "unattended_off", "wake_all_off", "wake_less", "wake_total_less", "write_limit_less"]);
  assert.deepEqual(needing("proof").sort(), ["approve", "chain_resume", "correct_looser", "deliver_looser", "device_revoke", "freeze_off", "handoff_looser", "handoff_stopped", "later_end", "message_secret", "no_end", "pause_off", "reconcile", "remove", "resolve", "tier_to_b", "verify"]);
  assert.equal(needing("machine").length, 34);
  assert.deepEqual(needing("machine").filter(move => !whyMachine[move]), []);
  assert.deepEqual(Object.keys(whyMachine).filter(move => remoteNeeds[move as Move] !== "machine"), []);
});

test("a text is masked for a remote browser as the service masks a message", () => {
  for (const { name, shape } of secretShapes) assert.ok(samples.some(sample => sample.search(shape) >= 0), `a sample of ${name}`);
  for (const sample of samples) for (const text of [sample, `Take ${sample} now`, `${sample} and ${samples[0]}`, `x${sample}`, sample.slice(0, 12)]) {
    assert.equal(masked(text), redact(text));
    assert.equal(hasMark(masked(text)), redact(text) !== text);
  }
  for (const sample of samples) assert.equal(hasMark(masked(`Take ${sample} now`)), true);
  assert.equal(masked(`Take ${samples[2]} now`), `Take ${maskMark} now`);
  assert.deepEqual([hasMark(null), hasMark(""), hasMark("A plain text"), hasMark("Say [redacted] here")], [false, false, false, true]);
});

// As if the working session had ended a while ago.
function ends(f: Service, ...agents: string[]) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  for (const agent of agents) db.prepare("UPDATE task_grants SET expires=? WHERE session=?").run(f.time.clock() - 1, agent);
  db.close();
  f.app.state.invalidate();
}

// One agent of each sort and a task for each action that needs one.
async function busy(t: TestContext) {
  const f = await assembled(t);
  const lead = await f.peer(), one = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder");
  const moss = await f.start(await f.peer(), "Moss", "builder"), flint = await f.start(await f.peer(), "Flint", "builder");
  const teal = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true }), shy = (await joins(f, hiddenName, "reviewer")).id;
  const extra = await f.start(await f.peer(), "Extra", "reviewer"), ada = await f.start(await f.peer(), "Ada", "reviewer", { tier: "A" });
  const iris = (await joins(f, "Iris", "reviewer")).id, waiting = (await f.peer()).fingerprint;
  const accepted = async (more: object = {}) => {
    const taskId = await f.delivered({ work: "push", ...more });
    assert.equal((await f.step(one, "accept", taskId)).phase, "accepted");
    return taskId;
  };
  const approving = await accepted(), denying = await accepted(), secret = await accepted({ instruction: hiddenText }), going = await accepted(), stuck = await accepted(), loose = await accepted();
  const running = await f.running(one), reported = await f.running(one), fresh = await f.create(), old = await f.create(), next = await f.create();
  await f.step(one, "report", reported, { evidence: "It is done" });
  confirmed(await f.submit(handoff(f, stuck, flint)));
  confirmed(await f.submit(handoff(f, loose, teal)));
  confirmed(await f.submit({ kind: "pause", agentId: flint, paused: true }));
  const on = (kind: string, taskId: string, more: object = {}): Body => ({ kind, taskId, taskVersion: f.row(taskId).version, ...more });
  const message = (to: string, more: object = {}): Body =>
    ({ kind: "message", to: { kind: "agent", id: to }, text: "Hello", taskId: null, replyTo: null, ackRequested: false, ...more });
  const machine = (action: string, fingerprint: string | null = "abcd"): Body => ({ kind: "device", machineId: "some-machine", action, fingerprint });
  const evidence = "Looked at it", { perHour } = f.agent("Iris").wake!, { waking, chains } = f.view();
  // One body for each move. A move without one stops the build.
  const bodies: Record<Move, () => Body> = {
    freeze_on: () => ({ kind: "freeze", enabled: true }), freeze_off: () => ({ kind: "freeze", enabled: false }),
    pause_on: () => ({ kind: "pause", agentId: moss, paused: true }), pause_off: () => ({ kind: "pause", agentId: flint, paused: false }),
    deny: () => decide(f, denying, false), approve: () => decide(f, approving, true), approve_hidden: () => decide(f, secret, true),
    later_end: () => ({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[2] }),
    earlier_end: () => ({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[0] }),
    no_end: () => ({ kind: "session", agentId: iris, confirmed: false, durationMs: null }),
    no_end_mixed: () => ({ kind: "session", agentId: iris, confirmed: false, durationMs: sessionPresets[0], noEndConfirmed: true }),
    session_unknown: () => ({ kind: "session", agentId: "nobody", confirmed: true, durationMs: sessionPresets[2] }),
    remove: () => ({ kind: "remove", agentId: extra, tasks: [{ taskId: fresh, taskVersion: f.row(fresh).version }], failing: 0 }),
    revoke: () => ({ kind: "revoke", agentId: extra }), create: () => ({ kind: "create", task: task() }),
    correct_looser: () => on("correct", loose, { instruction: "Do it in another way" }), deliver_looser: () => on("deliver", next),
    correct: () => on("correct", fresh, { instruction: "Do it in another way" }), cancel: () => on("cancel", old),
    handoff_same: () => handoff(f, going, moss), handoff_looser: () => handoff(f, going, teal), handoff_stopped: () => handoff(f, stuck, sable),
    handoff_unknown: () => handoff(f, going, iris),
    message: () => message(iris), message_elsewhere: () => message("nobody"), message_secret: () => message(iris, { text: hiddenText, secretConfirmedFor: [iris] }),
    message_secret_hidden: () => message(shy, { text: hiddenText, secretConfirmedFor: [shy] }),
    grant: () => ({ kind: "grant", clientId: waiting, name: "New", role: "builder", tier: "A", confirmed: false, durationMs: sessionPresets[0] }),
    tier_higher: () => ({ kind: "tier", agentId: sable, tier: "C", confirmed: true }), tier_lower: () => ({ kind: "tier", agentId: sable, tier: "A", confirmed: false }),
    tier_to_b: () => ({ kind: "tier", agentId: ada, tier: "B", confirmed: false }),
    route_looser: () => ({ kind: "route", from: "builder", to: "reviewer", tier: "B" }), route_stricter: () => ({ kind: "route", from: "builder", to: "reviewer", tier: "A" }),
    role_primary: () => ({ kind: "role", agentId: moss, role: "builder", primary: true }), role_other: () => ({ kind: "role", agentId: moss, role: "reviewer", primary: false }),
    replace: () => ({ kind: "replace", agentId: sable, replacementId: moss, evidence, tasks: [] }),
    deliver: () => on("deliver", fresh), interrupt: () => on("interrupt", running), retire: () => on("retire", fresh, { outcome: "failed", evidence }),
    verify: () => on("verify", reported, { evidence }), verify_hidden: () => on("verify", secret, { evidence }), resolve: () => on("resolve", denying, { evidence }), resolve_hidden: () => on("resolve", secret, { evidence }),
    reconcile: () => on("reconcile", running, { evidence, outcome: "no_effect" }),
    wake_less: () => ({ kind: "wake", agentId: iris, enabled: false, perHour }), wake_more: () => ({ kind: "wake", agentId: iris, enabled: true, perHour: perHour + 1 }),
    wake_all_off: () => ({ kind: "wake_all", enabled: false }), wake_all_on: () => ({ kind: "wake_all", enabled: true }),
    wake_total_less: () => ({ kind: "wake_total", perHour: waking!.total.perHour - 1 }), wake_total_more: () => ({ kind: "wake_total", perHour: waking!.total.perHour + 1 }),
    chain_shorter: () => ({ kind: "chain", limit: chains!.limit - 1 }), chain_longer: () => ({ kind: "chain", limit: chains!.limit + 1 }),
    write_limit_less: () => ({ kind: "write_limit", limit: chains!.perAgent! - 1 }), write_limit_more: () => ({ kind: "write_limit", limit: chains!.perAgent! + 1 }),
    own_restarts_less: () => ({ kind: "own_restarts", perHour: 1 }), own_restarts_more: () => ({ kind: "own_restarts", perHour: null }),
    unattended_off: () => ({ kind: "unattended", hours: null }), unattended_on: () => ({ kind: "unattended", hours: 1 }),
    chain_resume: () => ({ kind: "chain_resume", waiting: 9 }), inbox_hold: () => ({ kind: "inbox_hold", minutes: 5 }), text_wait: () => ({ kind: "text_wait", hours: 1, failing: 0 }),
    forget_folder: () => ({ kind: "forget_folder", folder: "/work/Iris" }),
    role_prompt: () => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Do all of it." }),
    role_reminder: () => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: "Do it.", every: 1 }),
    remote_view: () => ({ kind: "remote_view", stricter: false }),
    remote_places_less: () => ({ kind: "remote_places", limit: 9 }), remote_places_more: () => ({ kind: "remote_places", limit: 11 }),
    remote_minutes_less: () => ({ kind: "remote_minutes", minutes: 4 }), remote_minutes_more: () => ({ kind: "remote_minutes", minutes: 6 }),
    device_revoke: () => machine("revoke"), device_trust: () => machine("trust"), device_forget: () => machine("forget", null),
    device_accept_change: () => machine("accept_change"), device_own: () => machine("own"), device_disown: () => machine("disown", null)
  };
  return { f, one, bodies, ids: { sable, moss, flint, teal, extra, iris, approving, denying, secret, going, stuck, running, reported, fresh, old, loose, next } };
}

test("each of the 75 moves passes the door only in its own way, and nothing else is stored", slow, async t => {
  const { f, bodies, ids } = await busy(t), far = await remote(t, f);
  // The kinds as the action layer has them.
  const kinds = [...readFileSync("src/dashboard/actions/schema.ts", "utf8").matchAll(/^ {2}intent\("(\w+)"/gm)].map(match => match[1]!);
  assert.equal(kinds.length, 39);
  assert.deepEqual([...new Set(Object.values(bodies).map(body => body().kind))].sort(), kinds.sort());
  // It is the same action as the free one while the primary builder has tier C, see the end.
  const now = moves.filter(move => move !== "deliver_looser");
  for (const move of now) assert.deepEqual([far.move(bodies[move]()), far.moveOfPage(bodies[move]())], [move, move]);

  const before = far.dump();
  for (const move of now) {
    const need = remoteNeeds[move], text = far.text(bodies[move]());
    if (need !== "nothing") assert.deepEqual(await far.plain(text), refusal, move);
    const begun = far.begin(text);
    assert.equal(begun.ok, need === "proof", move);
    // A move at the machine is told as one. For a free one it is the general sentence.
    const told = need === "machine" ? { ...refusal, body: { ...refusal.body, message: remoteRefusalOf(move)! } } : refusal;
    if (!begun.ok) assert.deepEqual([begun.why, begun.send], ["kind", { type: "refused", ...told }], move);
    // A real proof, but for another action. Also for one that would be free.
    const other = await far.proven(far.text(bodies.freeze_off()));
    assert.deepEqual(await far.act(JSON.parse(text), other.given), refusal, move);
    // An id of the local page is no id of a remote browser.
    assert.deepEqual(await far.plain(text.replace("relay:", "local:")), refusal, move);
  }
  assert.equal(far.dump(), before);

  const answers: Move[] = [];
  const free = async (move: Move) => { ran(await far.plain(far.text(bodies[move]())), move); answers.push(move); };
  const costly = async (move: Move) => {
    assert.deepEqual(await far.plain(far.text(bodies[move]())), refusal, move);
    const { action, given } = await far.proven(far.text(bodies[move]()));
    ran(await far.act(action, given), move);
    // Never twice with the same proof.
    assert.deepEqual(await far.act(action, given), refusal, move);
    answers.push(move);
  };
  for (const move of ["deny", "create", "correct", "cancel", "handoff_same", "message", "pause_on", "revoke"] as const) await free(move);
  assert.deepEqual([f.row(ids.going).owner, f.row(ids.denying).hold, f.row(ids.old).phase], [ids.moss, "blocked", "cancelled"]);
  // Moss is paused now and has tier B. The looser target counts first.
  assert.equal(far.move(bodies.handoff_looser()), "handoff_looser");
  for (const move of ["handoff_looser", "handoff_stopped", "pause_off", "approve", "later_end", "no_end", "tier_to_b", "correct_looser", "message_secret"] as const) await costly(move);
  assert.deepEqual([f.row(ids.going).owner, f.row(ids.stuck).owner, f.agent("Flint").session!.paused], [ids.teal, ids.sable, false]);
  await free("freeze_on");
  assert.equal(f.view().frozen, true);
  await costly("freeze_off");
  assert.equal(f.view().frozen, false);
  // What a task needs until its end.
  for (const move of ["deliver", "interrupt"] as const) await free(move);
  assert.deepEqual([f.row(ids.fresh).phase, f.row(ids.running).phase], ["delivered", "uncertain"]);
  for (const move of ["reconcile", "resolve", "verify"] as const) await costly(move);
  assert.deepEqual([f.row(ids.running).phase, f.row(ids.denying).hold, f.row(ids.reported).phase], ["accepted", null, "completed"]);
  await free("retire");
  assert.equal(f.row(ids.fresh).phase, "failed");
  // The rules get stricter, and the limits go down.
  for (const move of ["earlier_end", "tier_lower", "route_stricter", "wake_less", "wake_all_off", "wake_total_less", "chain_shorter", "write_limit_less", "own_restarts_less", "unattended_off", "remote_places_less"] as const) await free(move);
  await costly("chain_resume");
  confirmed(await f.submit(bodies.tier_higher()));
  assert.deepEqual([far.move(bodies.deliver_looser()), far.moveOfPage(bodies.deliver_looser())], ["deliver_looser", "deliver_looser"]);
  await costly("deliver_looser");
  // This service has no remote access, so only the door lets it pass. See ar11-remote-limits.test.ts.
  const minutes = await far.plain(far.text(bodies.remote_minutes_less()));
  assert.deepEqual([minutes.status, (minutes.body as unknown as Outcome).status], [200, "denied"]);
  // Nobody has that computer, so only the door lets it pass. See the test with a real one.
  assert.deepEqual(await far.plain(far.text(bodies.device_revoke())), refusal);
  const none = await far.prove(far.text(bodies.device_revoke()));
  assert.deepEqual([none.status, (none.body as Outcome).status], [200, "denied"]);
  // That one works, so only the door lets it pass. See the test with an old chat.
  assert.deepEqual(await far.plain(far.text(bodies.remove())), refusal);
  const kept = await far.prove(far.text(bodies.remove()));
  assert.deepEqual([kept.status, (kept.body as Outcome).status], [200, "denied"]);
  assert.deepEqual([...answers, "device_revoke", "remote_minutes_less", "remove"].sort(), [...needing("nothing"), ...needing("proof")].sort());
  // Each of them is on the record as one from afar.
  const stored = far.db.prepare("SELECT COUNT(*) AS n FROM dash_actions WHERE operation LIKE 'relay:%'").get()!;
  assert.equal(stored.n, answers.length);
});

test("a kind that nobody knows and a fact that throws are only for the machine", slow, async t => {
  const { f, bodies } = await busy(t);
  const strange: object[] = ["nuke", "toString", "constructor", "__proto__", "freeze_on", undefined].map(kind => ({ kind }));
  strange.push({ kind: "device", action: "explode" }, { kind: "device", action: "revoke\n" });
  let read: ProofOptions["read"] = parseIntent, broken = "";
  const far = await remote(t, f, { read: input => read(input) });
  const lax = JSON.stringify({ operationId: "relay:x" });
  for (const more of strange) {
    read = () => ({ intent: { operationId: "relay:x", ...more } as never });
    assert.deepEqual([await far.plain(lax), far.begin(lax).ok], [refusal, false], JSON.stringify(more));
  }
  read = () => ({ problem: "This action is not valid." });
  assert.deepEqual([await far.plain(lax), far.begin(lax).ok], [refusal, false]);
  read = () => { throw Error("SECRET cause"); };
  assert.deepEqual([await far.plain(lax), far.begin(lax).ok], [refusal, false]);

  // Each fact that a free move or one with a proof is judged by.
  const readers: [keyof Facts, Move][] = [["agentOf", "handoff_same"], ["taskOf", "handoff_same"], ["stoppedOf", "handoff_same"],
    ["agentOf", "later_end"], ["endOf", "later_end"], ["taskOf", "approve"], ["stoppedOf", "handoff_stopped"],
    ["taskOf", "correct"], ["agentOf", "correct_looser"], ["primaryOf", "deliver"], ["agentOf", "deliver"], ["elsewhere", "message_secret"], ["readersShown", "message_secret"], ["numberOf", "remote_places_less"]];
  const failing = await remote(t, f, { facts: () => {
    const facts = far.facts();
    return broken in facts ? { ...facts, [broken]: () => { throw Error("SECRET cause"); } } : facts;
  } });
  for (const [fact, move] of readers) {
    const free = remoteNeeds[move] === "nothing", done = free ? null : await failing.proven(failing.text(bodies[move]()));
    broken = fact;
    assert.deepEqual([await failing.plain(failing.text(bodies[move]())), failing.begin(failing.text(bodies[move]())).ok], [refusal, false], `${fact} ${move}`);
    if (done) assert.deepEqual(await failing.act(done.action, done.given), refusal);
    broken = "";
  }
  // Stopping needs no fact, so it works while none can be read.
  broken = "taskOf";
  ran(await failing.plain(failing.text(bodies.pause_on())), "pause_on");
  const dead = await remote(t, f, { facts: () => { throw Error("SECRET cause"); } });
  for (const move of moves) assert.deepEqual(await dead.plain(dead.text(bodies[move]())), refusal, move);
});

test("a tier, a limit and each setting are the looser move whenever one direction is", () => {
  const tiers: Tier[] = ["A", "B", "C"];
  for (const held of tiers) for (const asked of tiers) {
    const agentOf = () => ({ role: "builder" as const, tier: held });
    assert.equal(judged({ kind: "tier", agentId: "a", tier: asked }, { agentOf }), tiers.indexOf(asked) <= tiers.indexOf(held) ? "tier_lower" : asked === "B" ? "tier_to_b" : "tier_higher");
  }
  const cases: [string, object, Partial<Facts>, Move][] = [];
  const numbers = [["wake_total", "perHour", "wake_total_less", "wake_total_more"], ["chain", "limit", "chain_shorter", "chain_longer"],
    ["write_limit", "limit", "write_limit_less", "write_limit_more"], ["remote_places", "limit", "remote_places_less", "remote_places_more"],
    ["remote_minutes", "minutes", "remote_minutes_less", "remote_minutes_more"]] as const;
  for (const [kind, field, less, more] of numbers) for (const [asked, stored, move] of [[4, 5, less], [5, 5, less], [6, 5, more], [1, null, more]] as const) {
    cases.push([`${kind} ${asked} ${stored}`, { kind, [field]: asked }, { numberOf: name => name === kind ? stored : 1_000 }, move]);
  }
  for (const [enabled, perHour, was, move] of [
    [false, 5, true, "wake_less"], [false, 4, false, "wake_less"], [true, 5, true, "wake_less"], [true, 4, true, "wake_less"],
    [true, 5, false, "wake_more"], [true, 4, false, "wake_more"], [true, 6, true, "wake_more"], [false, 6, true, "wake_more"], [false, 6, false, "wake_more"]
  ] as const) cases.push([`wake ${enabled} ${perHour} ${was}`, { kind: "wake", agentId: "a", enabled, perHour }, { wakeOf: () => ({ enabled: was, perHour: 5 }) }, move]);
  for (const [asked, stored, move] of [[4, 5, "own_restarts_less"], [5, 5, "own_restarts_less"], [6, 5, "own_restarts_more"], [1_000, null, "own_restarts_less"],
    [null, 5, "own_restarts_more"], [null, null, "own_restarts_more"], [1, undefined, "own_restarts_more"], [null, undefined, "own_restarts_more"]] as const) {
    cases.push([`own_restarts ${asked} ${stored}`, { kind: "own_restarts", perHour: asked }, { restarts: () => stored }, move]);
  }
  for (const [what, body, facts, move] of cases) assert.equal(judged(body, facts), move, what);
});

test("a change of a limit that counts as stricter lets nothing more pass, for tasks and for messages", () => {
  const db = new DatabaseSync(":memory:"), authority = new Authority(db);
  db.exec("CREATE TABLE dash_sessions (session TEXT PRIMARY KEY, paused INTEGER)");
  let there: Tier | null = null;
  const rules = createTextRules(db, () => there);
  const values = [null, "A", "B", "C"] as const, tiers = ["A", "B", "C"] as const;
  const store = (from: Role, to: Role, tier: Tier | null) => {
    if (tier) authority.route(from, to, tier); else db.prepare("DELETE FROM task_routes WHERE sender=? AND recipient=?").run(from, to);
  };
  // What passes now for each pair of tiers, on a scale where more is looser.
  const passes = (from: Role, to: Role) => tiers.flatMap(mine => tiers.flatMap(yours => {
    const sender = { session: "s", role: from, tier: mine, expires: 1 }, reader = { session: "r", role: to, tier: yours };
    const task = tiers.indexOf(authority.effective(sender, reader));
    return values.flatMap(other => { there = other; return [task, rules.denial(sender, to, "r") ? 0 : 1, tiers.indexOf(rules.limit(sender, reader))]; });
  }));
  let stricter = 0, looser = 0;
  for (const from of roles) for (const to of roles) for (const stored of values) for (const asked of values) {
    store(from, to, stored);
    const before = passes(from, to);
    const move = judged({ kind: "route", from, to, tier: asked }, { limitOf: (a, b) => a === from && b === to ? stored : "C" });
    store(from, to, asked);
    const after = passes(from, to), more = after.some((value, i) => value > before[i]!);
    assert.equal(more, move === "route_looser", `${from} ${to}: ${stored} to ${asked}`);
    if (more) looser++; else stricter++;
    store(from, to, null);
  }
  assert.deepEqual([stricter, looser], [9 * 9, 9 * 7]);
  db.close();
});

test("what changes at the prompt or before the door wins over a proof", slow, async t => {
  const f = await assembled(t), lead = await f.peer(), one = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const [a, b] = [await f.start(one, "Sable", "builder"), await f.start(await f.peer(), "Moss", "builder")];
  const taskId = await f.delivered();
  await f.step(one, "accept", taskId);
  const far = await remote(t, f);
  const set = async (body: Body) => { confirmed(await f.submit(body)); };
  const tier = (agentId: string, tier: Tier): Body => ({ kind: "tier", agentId, tier, confirmed: true });
  await set(tier(a, "A"));
  type Way = "prompt" | "door" | "none";
  // Whether it ran, and whether the door or the prompt refused it. Otherwise the action layer did.
  async function attempt(body: Body, way: Way, change: () => Promise<unknown>) {
    const text = far.text(body), begun = far.begin(text);
    if (way === "prompt") await change();
    const done = await far.touch(begun, text);
    if (!done) return "prompt";
    if (way === "door") await change();
    const answer = await far.act(done.action, done.given);
    if (answer.status === 403) return "door";
    assert.equal(answer.status, 200);
    return (answer.body as Outcome).status === "confirmed" ? "ran" : "action";
  }
  // Tier A to B needs a proof. The action itself would not notice any of these.
  const changes: [string, () => Promise<unknown>, (() => Promise<unknown>) | null][] = [
    ["the target gets tier C", () => set(tier(b, "C")), () => set(tier(b, "B"))],
    ["the target gets the same tier", () => set(tier(b, "A")), () => set(tier(b, "B"))],
    ["a pause", () => set({ kind: "pause", agentId: a, paused: true }), () => set({ kind: "pause", agentId: a, paused: false })],
    ["a limit", () => set({ kind: "route", from: "orchestrator", to: "builder", tier: "B" }), () => set({ kind: "route", from: "orchestrator", to: "builder", tier: null })],
    ["a freeze", () => set({ kind: "freeze", enabled: true }), () => set({ kind: "freeze", enabled: false })],
    ["a freeze that ended", async () => { await set({ kind: "freeze", enabled: true }); await set({ kind: "freeze", enabled: false }); }, null],
    ["another session", () => set({ kind: "session", agentId: b, confirmed: false, durationMs: sessionPresets[2] }), null]
  ];
  const body = () => handoff(f, taskId, b);
  assert.equal(far.move(body()), "handoff_looser");
  for (const [what, change, back] of changes) for (const way of ["prompt", "door"] as const) {
    assert.equal(await attempt(body(), way, change), way, `${what} at the ${way}`);
    assert.equal(f.row(taskId).owner, a);
    await back?.();
  }
  // Something else that is stored meanwhile is no change of a rule.
  assert.equal(await attempt(body(), "door", () => f.create()), "ran");
  assert.equal(f.row(taskId).owner, b);

  // The same for an extension, which names its policy version.
  const extend = (agentId: string): Body => ({ kind: "session", agentId, confirmed: false, durationMs: sessionPresets[3] });
  const endOf = (agent: string) => f.view().agents.find(item => item.id === agent)?.session?.expires;
  let count = 0;
  for (const [what, change] of [
    ["a tier", agent => set(tier(agent, "B"))], ["a freeze", () => set({ kind: "freeze", enabled: true })],
    ["an end that is later still", agent => set({ ...extend(agent), durationMs: sessionPresets[4] })],
    ["a revoke", agentId => set({ kind: "revoke", agentId })]
  ] as [string, (agent: string) => Promise<void>][]) for (const way of ["prompt", "door"] as const) {
    const agent = await f.start(await f.peer(), `Extra ${++count}`, "builder", { tier: "A" });
    let end: number | null | undefined;
    assert.equal(await attempt(extend(agent), way, async () => { await change(agent); end = endOf(agent); }), way, `${what} at the ${way}`);
    assert.equal(endOf(agent), end);
    if (f.view().frozen) await set({ kind: "freeze", enabled: false });
  }
  assert.equal(await attempt({ kind: "session", agentId: b, confirmed: false, durationMs: sessionPresets[3] }, "none", async () => {}), "ran");
});

test("a policy version that cannot be read gives and keeps no proof", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  await f.start(one, "Sable", "builder");
  const teal = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true }), taskId = await f.delivered();
  await f.step(one, "accept", taskId);
  let broken = false, asked = 0;
  const far = await remote(t, f, { policy: () => { asked++; if (broken) throw Error("SECRET cause"); return far.role.policy(); } });
  const text = () => far.text(handoff(f, taskId, teal));
  broken = true;
  assert.equal(far.begin(text()).ok, false);
  // Also for an action that names one. A free one does not ask.
  assert.equal(far.begin(far.text({ kind: "freeze", enabled: false })).ok, false);
  asked = 0;
  ran(await far.plain(far.text({ kind: "create", task: task() })), "create");
  assert.equal(asked, 0);
  broken = false;
  const early = text(), begun = far.begin(early);
  broken = true;
  assert.equal(await far.touch(begun, early), null);
  broken = false;
  const done = await far.proven(text());
  broken = true;
  assert.deepEqual(await far.act(done.action, done.given), refusal);
  broken = false;
  // Used up by that.
  assert.deepEqual(await far.act(done.action, done.given), refusal);
  ran(await far.prove(text()), "handoff");
});

test("the action that was judged is the one that runs, whatever else the text holds", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), far = await remote(t, f);
  const { policyVersion } = f.view();
  const start = () => `{"operationId":"relay:t${++operations}","expectedVersion":1,"policyVersion":${policyVersion},`;
  const message = '"to":{"kind":"agent","id":"x"},"text":"Hi","taskId":null,"replyTo":null,"ackRequested":false';
  const free = `{"operationId":"relay:t","expectedVersion":1,`;
  const refusedTexts: string[] = [
    // The last one of two fields counts, for the rule and for the action.
    `${start()}"kind":"freeze","enabled":true,"enabled":false}`, `${start()}"kind":"freeze","enabled":true,"kind":"wake_all"}`,
    `${start()}"kind":"freeze","enabled":true,"__proto__":{"enabled":false}}`, `${start()}"kind":"freeze","__proto__":{"enabled":true}}`,
    `${start()}"__proto__":{"kind":"freeze","enabled":true}}`, `${start()}"kind":"freeze","enabled":true,"more":1}`, `${start()}"kind":"freeze","enabled":"true"}`,
    `${start()}"kind":"freeze","enabled":true,"proof":{"method":"passkey","at":1}}`, `${start()}"kind":["freeze"],"enabled":true}`,
    `${start()}"kind":"pause","agentId":"${builderId}","paused":true,"tier":"C"}`,
    `${free}${message},"kind":"message"}`, `${free}${message},"kind":"message","sender":"operator"}`, `${free}${message},"kind":"message","own":true}`,
    `${free}${message},"kind":"message","fromAfar":false}`
  ];
  const before = far.dump();
  for (const text of refusedTexts) {
    assert.deepEqual(await far.plain(text), refusal, text);
    // Only what is one well-formed action that needs a proof gets a request.
    const begun = far.begin(text);
    assert.equal(begun.ok, text.includes('"enabled":true,"enabled":false'), text);
  }
  assert.equal(far.dump(), before);
  ran(await far.plain(`${start()}"kind":"wake_all","kind":"freeze","enabled":false,"enabled":true}`), "the last kind");
  assert.equal(f.view().frozen, true);
  assert.equal(far.db.prepare("SELECT COUNT(*) AS n FROM dash_actions WHERE operation LIKE 'relay:%'").get()!.n, 1);
});

test("a missing fact makes no move free", slow, async t => {
  const builder = (tier: Tier) => ({ role: "builder" as const, tier }), body = { kind: "handoff", taskId: "t", target: "new" };
  const agents = (list: Record<string, { role: Role; tier: Tier }>) => (agent: string) => list[agent] ?? null;
  const owned = () => ({ version: 1, owner: "old", hidden: false, work: "edit" as const }), working = { taskOf: owned, stoppedOf: () => false };
  const message = { kind: "message", to: { kind: "agent", id: "x" } };
  const cases: [object, Partial<Facts>, Move][] = [
    [{ kind: "session", agentId: "x", durationMs: 1 }, {}, "session_unknown"],
    [{ kind: "session", agentId: "x", durationMs: 1 }, { endOf: () => 0 }, "session_unknown"], [{ kind: "session", agentId: "x", durationMs: 1 }, { agentOf: () => builder("A") }, "session_unknown"],
    [{ kind: "session", agentId: "x", durationMs: 1 }, { agentOf: () => builder("A"), endOf: () => 0 }, "later_end"],
    // Not later is not enough.
    [{ kind: "session", agentId: "x", durationMs: 1 }, { agentOf: () => builder("A"), endOf: () => 1_001 }, "earlier_end"],
    [{ kind: "decide", taskId: "x", approved: true }, {}, "approve_hidden"], [{ kind: "decide", taskId: "x", approved: true }, { taskOf: owned }, "approve"],
    [{ kind: "decide", taskId: "x", approved: false }, {}, "deny"],
    [{ kind: "verify", taskId: "x" }, {}, "verify_hidden"], [{ kind: "verify", taskId: "x" }, { taskOf: owned }, "verify"],
    [{ kind: "verify", taskId: "x" }, { taskOf: () => ({ ...owned(), hidden: true }) }, "verify_hidden"],
    [{ kind: "resolve", taskId: "x" }, {}, "resolve_hidden"], [{ kind: "resolve", taskId: "x" }, { taskOf: owned }, "resolve"],
    [{ kind: "resolve", taskId: "x" }, { taskOf: () => ({ ...owned(), hidden: true }) }, "resolve_hidden"],
    [{ kind: "tier", agentId: "x", tier: "A" }, {}, "tier_higher"], [{ kind: "wake", agentId: "x", enabled: false, perHour: 1 }, {}, "wake_more"],
    [{ kind: "wake_total", perHour: 1 }, {}, "wake_total_more"], [{ kind: "chain", limit: 1 }, {}, "chain_longer"], [{ kind: "write_limit", limit: 1 }, {}, "write_limit_more"],
    [{ kind: "own_restarts", perHour: 1 }, {}, "own_restarts_more"],
    [body, {}, "handoff_unknown"], [body, { agentOf: agents({ old: builder("B"), new: builder("B") }) }, "handoff_unknown"],
    [body, { ...working, taskOf: () => ({ version: 1, owner: null, hidden: false, work: "edit" }), agentOf: agents({ new: builder("A") }) }, "handoff_unknown"],
    [body, { ...working, agentOf: agents({ old: builder("B") }) }, "handoff_unknown"],
    [body, { ...working, agentOf: agents({ old: builder("B"), new: { role: "reviewer", tier: "A" } }) }, "handoff_unknown"],
    [body, { ...working, agentOf: agents({ new: builder("A") }) }, "handoff_looser"],
    [body, { ...working, agentOf: agents({ old: { role: "reviewer", tier: "C" }, new: builder("A") }) }, "handoff_looser"],
    [body, { ...working, agentOf: agents({ old: builder("B"), new: builder("C") }), stoppedOf: () => true }, "handoff_looser"],
    [body, { ...working, agentOf: agents({ old: builder("B"), new: builder("B") }), stoppedOf: () => null }, "handoff_stopped"],
    [body, { ...working, agentOf: agents({ old: builder("B"), new: builder("B") }), stoppedOf: () => true }, "handoff_stopped"],
    [body, { ...working, agentOf: agents({ old: builder("B"), new: builder("B") }) }, "handoff_same"],
    [body, { ...working, agentOf: agents({ old: builder("C"), new: builder("A") }) }, "handoff_same"],
    [message, {}, "message_elsewhere"], [message, { elsewhere: () => "keeps_limits" }, "message_elsewhere"], [message, { elsewhere: () => "no" }, "message"],
    [{ ...message, secretConfirmedFor: ["x"] }, {}, "message_elsewhere"], [{ ...message, secretConfirmedFor: ["x"] }, { elsewhere: () => "keeps_limits", readersShown: () => true }, "message_elsewhere"],
    [{ ...message, secretConfirmedFor: ["x"] }, { elsewhere: () => "no" }, "message_secret_hidden"],
    [{ ...message, secretConfirmedFor: ["x"] }, { elsewhere: () => "no", readersShown: () => true }, "message_secret"],
    [{ kind: "remote_places", limit: 1 }, {}, "remote_places_more"], [{ kind: "remote_minutes", minutes: 0 }, {}, "remote_minutes_more"],
    // Nobody is the primary builder, or nothing is known of the one who is.
    [{ kind: "deliver", taskId: "x" }, {}, "deliver_looser"], [{ kind: "deliver", taskId: "x" }, { primaryOf: () => "x" }, "deliver_looser"],
    [{ kind: "deliver", taskId: "x" }, { primaryOf: () => "x", agentOf: () => builder("C") }, "deliver_looser"],
    [{ kind: "deliver", taskId: "x" }, { primaryOf: () => "x", agentOf: () => builder("B") }, "deliver"], [{ kind: "deliver", taskId: "x" }, { primaryOf: () => "x", agentOf: () => builder("A") }, "deliver"],
    [{ kind: "deliver", taskId: "x" }, { primaryOf: role => role === "builder" ? null : "x", agentOf: () => builder("A") }, "deliver_looser"],
    // The task is not known, or its owner is not.
    [{ kind: "correct", taskId: "x" }, {}, "correct_looser"], [{ kind: "correct", taskId: "x" }, { taskOf: owned }, "correct_looser"],
    [{ kind: "correct", taskId: "x" }, { taskOf: owned, agentOf: () => builder("C") }, "correct_looser"],
    [{ kind: "correct", taskId: "x" }, { taskOf: owned, agentOf: () => builder("B") }, "correct"], [{ kind: "correct", taskId: "x" }, { taskOf: owned, agentOf: () => builder("A") }, "correct"],
    [{ kind: "correct", taskId: "x" }, { taskOf: () => ({ ...owned(), owner: null }) }, "correct"]
  ];
  for (const [what, facts, move] of cases) assert.equal(judged(what, facts), move, JSON.stringify(what));

  // The same with the stored facts, for names that nobody has.
  const f = await assembled(t), { builderId } = await f.team(), far = await remote(t, f), open = await f.create();
  const facts = far.facts();
  assert.deepEqual([facts.agentOf("x"), facts.endOf("x"), facts.stoppedOf("x"), facts.taskOf("x"), facts.limitOf("builder", "builder")], [null, null, null, null, null]);
  await closed(far, { kind: "session", agentId: "x", confirmed: true, durationMs: hour * 2 }, "session");
  await closed(far, { kind: "decide", approvalId: "gate-x-1", approved: true, note: "Yes", taskId: "x", taskVersion: 1 }, "decide");
  await closed(far, { kind: "handoff", taskId: "x", target: builderId, evidence: "x", taskVersion: 1 }, "an unknown task");
  await closed(far, handoff(f, open, builderId), "a task without an owner");
  // A wake setting that was kept is none of an agent whose access was revoked, as in the view.
  const wakeOf = () => ({ enabled: true, perHour: 5 }), kept = createRoleFacts({ db: far.db, clock: f.app.sessions.clock, view: f.view, shown: { sent: stricterSent }, trusted: () => true, frozenAt: () => false,
    wakeOf, numberOf: () => null, restarts: () => undefined });
  const gone = (await joins(f, "Gone", "builder")).id;
  assert.deepEqual([kept.facts().wakeOf(gone), kept.facts().wakeOf("x")], [wakeOf(), null]);
  confirmed(await f.submit({ kind: "revoke", agentId: gone }));
  assert.equal(kept.facts().wakeOf(gone), null);
  // The working session is known and its record is gone.
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  db.prepare("DELETE FROM dash_sessions WHERE session=?").run(builderId);
  db.close();
  assert.equal(far.facts().stoppedOf(builderId), null);
});

test("whatever only turns down is free, also with the value of now, and whatever gives more is only for the machine", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder", { tier: "C", confirmed: true }), iris = (await joins(f, "Iris", "reviewer")).id;
  const far = await remote(t, f), view = () => f.view(), agent = (name: string) => f.agent(name);
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) confirmed(await f.submit({ kind: "route", from, to, tier: "C" }));
  confirmed(await f.submit({ kind: "own_restarts", perHour: 9 }));
  confirmed(await f.submit({ kind: "unattended", hours: 2 }));
  const limitOf = (from: string, to: string) => view().routes.find(rule => rule.from === from && rule.to === to)?.tier ?? null;
  const tier = (tier: Tier): Body => ({ kind: "tier", agentId: sable, tier, confirmed: true });
  const route = (tier: Tier | null, from = "builder", to = "reviewer"): Body => ({ kind: "route", from, to, tier });
  const wake = (enabled: boolean, perHour: number): Body => ({ kind: "wake", agentId: iris, enabled, perHour });
  // What reads the value, what makes it less and which value that gives, and what would give more.
  const cases: [string, () => unknown, [Body, unknown][], Body[]][] = [
    ["tier", () => agent("Sable").tier, [[tier("B"), "B"], [tier("A"), "A"]], [tier("C")]],
    ["route", () => limitOf("builder", "reviewer"), [[route("B"), "B"], [route("A"), "A"]], [route(null), route("B"), route("C")]],
    // Without a limit, no message passes and tasks have as much room as with tier C.
    ["a limit of tier C that goes", () => limitOf("reviewer", "builder"), [[route(null, "reviewer", "builder"), null]], [route("B", "reviewer", "builder"), route("C", "reviewer", "builder")]],
    ["wake", () => ({ ...agent("Iris").wake }), [[wake(true, 5), { enabled: true, perHour: 5 }], [wake(true, 4), { enabled: true, perHour: 4 }], [wake(false, 4), { enabled: false, perHour: 4 }]], [wake(true, 4), wake(false, 5), wake(true, 5)]],
    ["wake_total", () => view().waking!.total.perHour, [[{ kind: "wake_total", perHour: 7 }, 7]], [{ kind: "wake_total", perHour: 8 }]],
    ["chain", () => view().chains!.limit, [[{ kind: "chain", limit: 7 }, 7]], [{ kind: "chain", limit: 8 }]],
    ["remote_places", () => view().remotePlaces!.places, [[{ kind: "remote_places", limit: 7 }, 7], [{ kind: "remote_places", limit: 1 }, 1]], [{ kind: "remote_places", limit: 2 }, { kind: "remote_places", limit: 50 }]],
    ["write_limit", () => view().chains!.perAgent, [[{ kind: "write_limit", limit: 7 }, 7]], [{ kind: "write_limit", limit: 8 }]],
    ["own_restarts", () => view().own!.restarts, [[{ kind: "own_restarts", perHour: 7 }, 7]], [{ kind: "own_restarts", perHour: 8 }, { kind: "own_restarts", perHour: null }]],
    ["unattended", () => view().chains!.unattended!.until, [[{ kind: "unattended", hours: null }, null]], [{ kind: "unattended", hours: 1 }]],
    ["wake_all", () => view().waking!.enabled, [[{ kind: "wake_all", enabled: false }, false]], [{ kind: "wake_all", enabled: true }]]
  ];
  for (const [what, value, less, more] of cases) {
    for (const [body, now] of less) for (const again of [false, true]) {
      // The action knows no limit to take away then.
      if (again && body.tier === null) continue;
      // One that is free takes no proof.
      assert.equal(far.begin(far.text(body)).ok, false, what);
      ran(await far.plain(far.text(body)), `${what} ${JSON.stringify(body)} ${again}`);
      assert.deepEqual(value(), now, what);
    }
    for (const body of more) {
      assert.equal(remoteNeeds[far.move(body)], "machine", `${what} ${JSON.stringify(body)}`);
      assert.equal(far.moveOfPage(body), far.move(body));
      await closed(far, body, what);
      assert.deepEqual(value(), less.at(-1)![1], what);
    }
  }
  // What stays at the machine beside them.
  for (const body of [{ kind: "inbox_hold", minutes: 1 }, { kind: "text_wait", hours: 1, failing: 0 }, { kind: "role", agentId: sable, role: "reviewer", primary: false }]) await closed(far, body, body.kind);

  // The end of a working session. A later one needs a proof.
  const end = () => agent("Sable").session!.expires, until = (durationMs: number): Body => ({ kind: "session", agentId: sable, confirmed: false, durationMs });
  for (const again of [false, true]) {
    ran(await far.plain(far.text(until(sessionPresets[0]))), `an earlier end ${again}`);
    assert.equal(end(), f.time.clock() + sessionPresets[0]);
  }
  const later = until(sessionPresets[1]);
  assert.deepEqual([await far.plain(far.text(later)), far.move(later)], [refusal, "later_end"]);
  // A moment later the same length is a later end.
  f.time.advance(1);
  assert.equal(far.move(until(sessionPresets[0])), "later_end");
});

test("trust in a paired computer is taken away with one proof, and given only at the machine", slow, async t => {
  const { host, awayId, irisThere } = await own(t), far = await remote(t, host);
  const { fingerprint } = host.machine(awayId)!, device = (action: string): Body => ({ kind: "device", machineId: awayId, action, fingerprint });
  for (const action of ["trust", "accept_change", "forget", "own", "disown"]) await closed(far, device(action), action);
  assert.deepEqual(await far.plain(far.text(device("revoke"))), refusal);
  assert.equal(host.machine(awayId)!.trust, "paired");
  const { action, given } = await far.proven(far.text(device("revoke")));
  ran(await far.act(action, given), "revoke");
  assert.equal(host.machine(awayId)!.trust, "revoked");
  assert.equal(host.view().agents.find(item => item.id === irisThere)?.session ?? null, null);
  assert.deepEqual(await far.act(action, given), refusal);
  for (const action of ["trust", "accept_change", "own"]) await closed(far, device(action), action);
});

test("a rule that changes after the prompt wins over the proof of each move that got one", slow, async t => {
  const { f, bodies, ids } = await busy(t), far = await remote(t, f);
  // Each of them could run.
  confirmed(await f.submit(bodies.deny()));
  const moved: Move[] = ["verify", "resolve", "reconcile", "chain_resume", "device_revoke", "correct_looser", "message_secret"];
  let tier: Tier = "A";
  for (const move of moved) for (const way of ["prompt", "door"] as const) {
    const text = far.text(bodies[move]()), begun = far.begin(text);
    assert.ok(begun.ok, move);
    const change = async () => confirmed(await f.submit({ kind: "tier", agentId: ids.moss, tier: tier = tier === "A" ? "B" : "A", confirmed: false }));
    if (way === "prompt") await change();
    const done = await far.touch(begun, text);
    assert.equal(done === null, way === "prompt", move);
    if (!done) continue;
    await change();
    const before = far.dump();
    assert.deepEqual(await far.act(done.action, done.given), refusal, move);
    assert.equal(far.dump(), before, move);
  }
  // A task that has changed as well.
  const text = far.text(bodies.verify()), done = await far.proven(text);
  confirmed(await f.operate("correct", ids.reported, { instruction: "Another way" }));
  assert.deepEqual(await far.act(done.action, done.given), refusal);
});

test("a result with a hidden part is confirmed only at the machine, also by the other action that does it", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  await f.start(one, "Sable", "builder");
  const far = await remote(t, f);
  const reported = async (evidence: string) => {
    const taskId = await f.running(one);
    await f.step(one, "report", taskId, { evidence });
    return { taskId, body: { kind: "verify", taskId, taskVersion: f.row(taskId).version, evidence: "Looked at it" } };
  };
  const hidden = await reported(`Used ${samples[2]}`), clean = await reported("Used nothing");
  assert.deepEqual([far.move(hidden.body), far.moveOfPage(hidden.body)], ["verify_hidden", "verify_hidden"]);
  await closed(far, hidden.body, "hidden");
  await closed(far, { ...hidden.body, taskId: "nobody" }, "not known");
  const begun = far.begin(far.text(hidden.body));
  assert.ok(!begun.ok);
  assert.equal(begun.send.body.message, "Only at the machine. Part of this task is hidden from a remote browser. Read it there. This attempt did nothing.");
  assert.deepEqual(await far.plain(far.text(clean.body)), refusal);
  ran(await far.prove(far.text(clean.body)), "clean");
  assert.deepEqual([f.row(hidden.taskId).phase, f.row(clean.taskId).phase], ["verification", "completed"]);
  confirmed(await f.submit(hidden.body));
});

// Every move that reads an agent, a task or a limit, from the view and from the store.
function agree(f: Service, far: Remote) {
  return agreeOn(f, ...far.both(stricterSent)) + agreeOn(f, ...far.both(plainSent));
}
function agreeOn(f: Service, page: Facts, stored: Facts) {
  const view = f.view();
  let asked = 0;
  const same = (body: object) => {
    asked++;
    assert.deepEqual(ruleOf(body as IntentBody, page), ruleOf(body as IntentBody, stored), JSON.stringify(body));
  };
  const agents = [...view.agents.map(item => item.id), "nobody"], tasks = [...view.tasks.map(item => item.id), "no-task"];
  for (const agentId of agents) {
    for (const durationMs of sessionPresets) same({ kind: "session", agentId, durationMs });
    for (const tier of ["A", "B", "C"]) same({ kind: "tier", agentId, tier });
    for (const taskId of tasks) same({ kind: "handoff", taskId, target: agentId });
    for (const perHour of [1, 1_000]) for (const enabled of [true, false]) same({ kind: "wake", agentId, enabled, perHour });
    assert.equal(page.stoppedOf(agentId), stored.stoppedOf(agentId), agentId);
    assert.deepEqual(page.agentOf(agentId), stored.agentOf(agentId));
  }
  for (const taskId of tasks) {
    for (const approved of [true, false]) same({ kind: "decide", taskId, approved });
    for (const kind of ["verify", "resolve", "deliver", "correct", "reconcile"]) same({ kind, taskId });
    assert.deepEqual(page.taskOf(taskId), stored.taskOf(taskId), taskId);
  }
  for (const from of roles) for (const to of roles) for (const tier of [null, "A", "B", "C"]) same({ kind: "route", from, to, tier });
  for (const to of [...agents.map(agent => ({ kind: "agent", id: agent })), ...roles.map(role => ({ kind: "role", role })), { kind: "group", ids: agents.slice(0, 2) }]) for (const extra of [{}, { secretConfirmedFor: ["x"] }]) {
    // Of a chat whose place only the service knows the page cannot say more.
    if (page.elsewhere(to as never) === stored.elsewhere(to as never)) same({ kind: "message", to, ...extra });
    assert.equal(page.readersShown(to as never), stored.readersShown(to as never), JSON.stringify(to));
  }
  for (const role of roles) assert.equal(page.primaryOf(role), stored.primaryOf(role), role);
  return asked;
}

test("the page and the service judge the same, also for an agent that is paused, ended or revoked", slow, async t => {
  const { f, ids } = await busy(t), far = await remote(t, f);
  let asked = agree(f, far);
  assert.equal(far.facts().stoppedOf(ids.flint), true);
  confirmed(await f.submit({ kind: "route", from: "builder", to: "reviewer", tier: "B" }));
  confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier: "C" }));
  // Sable ends and keeps its tasks. The others go on.
  for (const agentId of [ids.moss, ids.flint, ids.iris]) confirmed(await f.submit({ kind: "session", agentId, confirmed: false, durationMs: sessionPresets[2] }));
  asked += agree(f, far);
  f.time.advance(2 * hour);
  await turn();
  assert.deepEqual([far.facts().stoppedOf(ids.sable), far.facts().endOf(ids.sable), far.facts().stoppedOf(ids.moss)], [true, 0, false]);
  asked += agree(f, far);
  confirmed(await f.submit({ kind: "revoke", agentId: ids.sable }));
  assert.ok(f.view().agents.some(item => item.id === ids.sable && item.session === null), "the view still shows it");
  assert.equal(far.move(handoff(f, ids.going, ids.moss)), "handoff_looser");
  asked += agree(f, far);
  assert.ok(asked > 400, String(asked));
});

test("a builder that is paused at its home computer counts as stopped, for the page and for the service", slow, async t => {
  const { host, away, awayId, irisThere } = await own(t), far = await remote(t, host);
  assert.equal(host.agent("Iris").machine, awayId);
  assert.equal(far.facts().stoppedOf(irisThere), false);
  agree(host, far);
  confirmed(await away.submit({ kind: "pause", agentId: away.agent("Iris").id, paused: true }));
  await until(() => host.agent("Iris").home?.paused === true, "the pause at home");
  assert.deepEqual([far.facts().stoppedOf(irisThere), far.page().stoppedOf(irisThere), host.agent("Iris").session!.paused], [true, true, false]);
  agree(host, far);
});

test("a handoff replaces no approval, no resume and no extension without a proof", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), moss = await f.start(await f.peer(), "Moss", "builder");
  const teal = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true });
  let lost = false;
  const far = await remote(t, f, { trusted: machine => !lost && f.machine(machine)?.host === true });
  const accepted = async () => { const taskId = await f.delivered({ work: "push" }); await f.step(one, "accept", taskId); return taskId; };
  const costs = async (taskId: string, target: string, move: Move) => {
    assert.equal(far.move(handoff(f, taskId, target)), move);
    assert.deepEqual(await far.plain(far.text(handoff(f, taskId, target))), refusal, move);
    ran(await far.prove(far.text(handoff(f, taskId, target))), move);
    assert.equal(f.row(taskId).owner, target);
  };
  const first = await accepted(), second = await accepted(), third = await accepted(), fourth = await accepted();
  await costs(first, teal, "handoff_looser");
  // Back to tier B it is free.
  ran(await far.plain(far.text(handoff(f, first, sable))), "C to B");
  confirmed(await f.submit({ kind: "pause", agentId: sable, paused: true }));
  await costs(second, moss, "handoff_stopped");
  confirmed(await f.submit({ kind: "pause", agentId: sable, paused: false }));
  // Its machine lost its trust, and the session is still there.
  assert.notEqual(f.agent("Sable").machine, null);
  lost = true;
  await costs(third, moss, "handoff_stopped");
  lost = false;
  confirmed(await f.submit({ kind: "session", agentId: moss, confirmed: false, durationMs: sessionPresets[2] }));
  // It ended by the clock, and nothing has raised the policy version since.
  f.time.advance(2 * hour);
  await costs(fourth, moss, "handoff_stopped");
  // A result is never confirmed without a proof either.
  const { version } = f.row(fourth);
  assert.deepEqual(await far.plain(far.text({ kind: "verify", taskId: fourth, taskVersion: version, evidence: "Done" })), refusal);
});

test("a request with a hidden part is approved only at the machine, whichever text holds it", slow, async t => {
  const f = await assembled(t), lead = await f.peer(), one = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), far = await remote(t, f), secret = samples[2]!;
  const accepted = async (extra: object = {}) => {
    const taskId = await f.delivered({ work: "push", ...extra });
    assert.equal((await f.step(one, "accept", taskId)).phase, "accepted");
    return taskId;
  };
  const refusedHere = async (taskId: string, what: string) => {
    assert.ok(f.row(taskId).pending, what);
    const body = decide(f, taskId, true);
    assert.deepEqual([far.move(body), far.moveOfPage(body)], ["approve_hidden", "approve_hidden"], what);
    await closed(far, body, what);
    const other = await far.proven(far.text({ kind: "freeze", enabled: false }));
    assert.deepEqual(await far.act(JSON.parse(far.text(body)), other.given), refusal, what);
    ran(await far.plain(far.text(decide(f, taskId, false))), what);
    assert.equal(f.row(taskId).hold, "blocked");
    // Room for the next one.
    confirmed(await f.operate("cancel", taskId));
  };
  for (const field of ["title", "instruction", "repository", "milestone"]) await refusedHere(await accepted({ [field]: `Use ${secret}` }), field);
  await refusedHere(await accepted({ resources: ["build", hiddenKey] }), "resources");
  await refusedHere(await accepted({ instruction: "Say [redacted] here" }), "the mark itself");

  // The result of work that only the operator confirms.
  confirmed(await f.submit({ kind: "tier", agentId: sable, tier: "C", confirmed: true }));
  const deploy = await accepted({ work: "deploy" });
  ran(await far.prove(far.text(decide(f, deploy, true))), "approve");
  assert.equal((await f.step(one, "start", deploy)).execute, true);
  await f.step(one, "report", deploy, { evidence: `Deployed with ${secret}` });
  assert.equal(f.row(deploy).pending, "human_check");
  await refusedHere(deploy, "report");
  confirmed(await f.submit({ kind: "tier", agentId: sable, tier: "B", confirmed: false }));

  // A note stays on the page after the next version, which has none of its own.
  const noted = await accepted(), two = await f.peer(), flint = await f.start(two, "Flint", "builder");
  confirmed(await f.submit({ ...handoff(f, noted, flint), evidence: `It needs ${secret}` }));
  await f.step(two, "acknowledge", noted);
  const newest = JSON.parse(String(far.db.prepare("SELECT snapshot FROM task_history WHERE task_id=? ORDER BY version DESC LIMIT 1").get(noted)!.snapshot));
  assert.deepEqual([newest.evidence, f.row(noted).evidence], [undefined, `It needs ${secret}`]);
  await refusedHere(noted, "evidence");

  // A result report hides no older note, and the page shows both.
  confirmed(await f.submit({ kind: "tier", agentId: sable, tier: "C", confirmed: true }));
  const reported = await accepted({ work: "deploy" });
  confirmed(await f.submit({ ...decide(f, reported, true), note: `Use ${secret}` }));
  assert.equal((await f.step(one, "start", reported)).execute, true);
  await f.step(one, "report", reported, { evidence: "Deployed" });
  assert.deepEqual([f.row(reported).pending, f.row(reported).report, f.row(reported).evidence], ["human_check", "Deployed", `Use ${secret}`]);
  await refusedHere(reported, "a note before the report");
  confirmed(await f.submit({ kind: "tier", agentId: sable, tier: "B", confirmed: false }));

  // An agent gives its task no title, so the page shows the id as one.
  assert.equal((await lead.call({ op: "create", id: hiddenKey, opId: "untitled", work: "push", instruction: "Push it", resources: [], requires: [], timeoutMs: hour })).error, undefined);
  confirmed(await f.operate("deliver", hiddenKey));
  await f.step(one, "accept", hiddenKey);
  await refusedHere(hiddenKey, "the id as a title");

  // Two instructions that crossed. The task is on hold, so nothing waits for an approval, and the rule looks all the same.
  const crossed = await accepted(), { version } = f.row(crossed);
  confirmed(await f.submit({ kind: "correct", taskId: crossed, taskVersion: version, instruction: "One way" }));
  confirmed(await f.submit({ kind: "correct", taskId: crossed, taskVersion: version, instruction: `Another way with ${secret}` }));
  assert.equal(f.row(crossed).hold, "conflict");
  assert.ok(f.row(crossed).alternative!.includes(secret));
  assert.deepEqual([far.move(decide(f, crossed, true)), far.moveOfPage(decide(f, crossed, true)), far.move(decide(f, crossed, false))], ["approve_hidden", "approve_hidden", "deny"]);
  await closed(far, decide(f, crossed, true), "alternative");
  // Without anything hidden one proof is enough.
  const clean = await accepted();
  ran(await far.prove(far.text(decide(f, clean, true))), "a clean one");
});

test("a request that names somebody whose name is hidden is approved only at the machine", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  const lead = await f.start(await f.peer(), "Fable", "orchestrator", { tier: "A" }), sable = await f.start(one, "Sable", "builder");
  const far = await remote(t, f);
  const judge = (taskId: string, pending: string, hidden: boolean, what: string) => {
    assert.equal(f.row(taskId).pending, pending, what);
    const body = decide(f, taskId, true), move = hidden ? "approve_hidden" : "approve";
    assert.deepEqual([far.move(body), far.moveOfPage(body), far.begin(far.text(body)).ok], [move, move, !hidden], what);
    assert.equal(far.move(decide(f, taskId, false)), "deny");
  };
  const assignment = await f.create({ work: "push" });
  judge(assignment, "assignment_approval", false, "nothing hidden");
  // The target: who gets the task.
  const token = await f.start(await f.peer(), hiddenName, "builder");
  judge(assignment, "assignment_approval", false, "a builder that is not named");
  const primary = async (agentId: string, role: Role) => confirmed(await f.submit({ kind: "role", agentId, role, primary: true }));
  await primary(token, "builder");
  assert.equal(f.view().approvals.find(item => item.taskId === assignment)!.target, hiddenName);
  judge(assignment, "assignment_approval", true, "the target");
  await closed(far, decide(f, assignment, true), "the target");
  await primary(sable, "builder");
  judge(assignment, "assignment_approval", false, "the old target again");
  // The requester of a start: the owner.
  const requester = (taskId: string) => {
    const { requester } = f.view().approvals.find(item => item.taskId === taskId)!;
    return f.view().agents.find(item => item.id === requester)!.name;
  };
  confirmed(await f.submit({ kind: "tier", agentId: lead, tier: "B", confirmed: false }));
  const work = await f.delivered({ work: "push" });
  await f.step(one, "accept", work);
  judge(work, "work_approval", false, "the start");
  confirmed(await f.submit(handoff(f, work, token)));
  const taken = far.db.prepare("SELECT fingerprint FROM task_grants WHERE session=?").get(token)!;
  f.app.tasks.request(String(taken.fingerprint), { op: "acknowledge", id: work, version: f.row(work).version, opId: "taken" });
  assert.equal(requester(work), hiddenName);
  judge(work, "work_approval", true, "the owner");
  // The name stays on the page when its access has gone.
  confirmed(await f.submit({ kind: "revoke", agentId: token }));
  assert.deepEqual([f.row(work).owner, f.view().agents.find(item => item.id === token)?.session, f.view().agents.find(item => item.id === token)?.name], [token, null, hiddenName]);
  judge(work, "inactive_grant", true, "an owner without access");
  // The requester of an assignment: whoever directs the task.
  const other = await f.start(await f.peer(), `${hiddenName}x`, "orchestrator", { tier: "A" });
  await primary(other, "orchestrator");
  // Who directs new tasks now is not named on the page of an older one.
  assert.deepEqual([far.move(decide(f, assignment, true)), far.moveOfPage(decide(f, assignment, true))], ["approve", "approve"]);
  const directed = await f.create({ work: "push" });
  assert.equal(requester(directed), `${hiddenName}x`);
  judge(directed, "assignment_approval", true, "the origin");
  await primary(lead, "orchestrator");
  judge(directed, "assignment_approval", true, "an origin that is not primary any more");
  assert.equal(far.move(decide(f, assignment, true)), "approve");
});

test("a proof is for the versions of its moment, also when the action names a later one", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), flint = await f.start(await f.peer(), "Flint", "builder");
  const teal = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true }), extra = await f.start(await f.peer(), "Extra", "reviewer");
  confirmed(await f.submit({ kind: "pause", agentId: flint, paused: true }));
  const accepted = async () => { const taskId = await f.delivered({ work: "push" }); await f.step(one, "accept", taskId); return taskId; };
  const asked = await accepted(), going = await accepted(), far = await remote(t, f);
  let tier: Tier = "B";
  const raise = async () => { tier = tier === "A" ? "B" : "A"; confirmed(await f.submit({ kind: "tier", agentId: extra, tier, confirmed: false })); };
  const stale = (body: Body, what: string) => {
    const begun = far.begin(far.text(body));
    assert.ok(!begun.ok, what);
    assert.deepEqual([begun.why, begun.send], ["stale", { type: "refused", ...refusal, body: { ...refusal.body, message: changedMeanwhile } }], what);
  };
  const named: Body[] = [{ kind: "freeze", enabled: false }, { kind: "pause", agentId: flint, paused: false }, decide(f, asked, true),
    { kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[3] }];
  for (const body of named) {
    const { policyVersion } = f.view();
    for (const other of [policyVersion - 1, policyVersion + 1, policyVersion + 2]) stale({ ...body, policyVersion: other }, `${body.kind} ${other - policyVersion}`);
    const done = await far.proven(far.text(body)), before = far.dump();
    assert.deepEqual(await far.act({ ...done.action, policyVersion: policyVersion + 1 }, done.given), refusal);
    assert.equal(far.dump(), before);
    const late = await far.proven(far.text(body));
    await raise();
    const changed = far.dump();
    assert.deepEqual(await far.act(late.action, late.given), refusal, body.kind);
    assert.equal(far.dump(), changed);
  }
  // The same for the version of the task.
  for (const [taskId, body] of [[asked, () => decide(f, asked, true)], [going, () => handoff(f, going, teal)]] as [string, () => Body][]) {
    for (const step of [-1, 1, 2]) {
      const taskVersion = f.row(taskId).version + step;
      stale({ ...body(), taskVersion, ...body().kind === "decide" ? { approvalId: `gate-${taskId}-${taskVersion}` } : {} }, `${body().kind} ${step}`);
    }
    const done = await far.proven(far.text(body()));
    // Another text, and nothing in it is hidden.
    confirmed(await f.submit({ kind: "correct", taskId, taskVersion: f.row(taskId).version, instruction: "Something else" }));
    const changed = far.dump();
    assert.deepEqual(await far.act(done.action, done.given), refusal, body().kind);
    assert.equal(far.dump(), changed);
  }
  assert.deepEqual([f.row(going).owner, f.view().frozen, f.agent("Flint").session!.paused], [sable, false, true]);
  // A free one gets no further than the action itself.
  const ahead = await far.plain(far.text({ ...handoff(f, going, flint), taskVersion: f.row(going).version + 1 }));
  assert.notEqual(ahead.body.status, "confirmed");
  assert.equal(f.row(going).owner, sable);
});

test("a builder whose computer is frozen counts as stopped, also while that computer cannot be asked", slow, async t => {
  const pair = await boards(t), { host, away, awayId, hostId, heron, heronThere, sable } = pair;
  let lost = false;
  const far = await remote(t, host, { trusted: machine => !lost && (host.machine(machine)?.host === true || host.app.devices.proven(machine)) });
  const owned = async () => {
    const taskId = await host.delivered();
    host.app.tasks.request(sable.fingerprint, { op: "accept", id: taskId, version: host.row(taskId).version, opId: `takes-${taskId}` });
    confirmed(await host.submit(handoff(host, taskId, heronThere)));
    assert.equal((await does(host, heron, hostId, "acknowledge", taskId)).phase, "accepted");
    return taskId;
  };
  const taskId = await owned(), second = await owned(), body = (id = taskId) => handoff(host, id, sable.id);
  const moves = () => [far.move(body()), far.moveOfPage(body())];
  const costs = async (what: string, page: Move = "handoff_stopped") => {
    assert.deepEqual(moves(), ["handoff_stopped", page], what);
    assert.deepEqual(await far.plain(far.text(body())), refusal, what);
    assert.equal(far.begin(far.text(body())).ok, true, what);
    assert.equal(host.row(taskId).owner, heronThere);
  };
  assert.deepEqual(moves(), ["handoff_same", "handoff_same"]);
  agree(host, far);

  await freeze(away, true);
  await until(() => far.frozenAt(awayId) === true, "the freeze there");
  assert.equal((await does(host, heron, hostId, "start", taskId)).error, "frozen");
  await costs("frozen there");
  // Its freeze is forgotten with the link, so then nobody knows.
  await cut(host, away, awayId);
  assert.equal(far.frozenAt(awayId), null);
  await costs("frozen there and not linked", "handoff_stopped");
  await until(() => { host.time.advance(1_000); away.time.advance(1_000); return far.frozenAt(awayId) === true; }, "the freeze after the new link");
  await costs("frozen there, linked again");
  await freeze(away, false);
  await until(() => far.frozenAt(awayId) === false, "the resume there");
  await until(() => far.move(body()) === "handoff_same", "the builder to work again");

  const here = (paused: boolean) => host.submit({ kind: "pause", agentId: heronThere, paused });
  confirmed(await here(true));
  await costs("paused here", "handoff_stopped");
  confirmed(await here(false));
  const there = (paused: boolean) => away.submit({ kind: "pause", agentId: away.agent("Heron").id, paused });
  confirmed(await there(true));
  await until(() => host.agent("Heron").home?.paused === true, "the pause there");
  await costs("paused there", "handoff_stopped");
  confirmed(await there(false));
  await until(() => host.agent("Heron").home?.paused === false, "the resume there");
  lost = true;
  await costs("without trust", "handoff_same");
  lost = false;
  assert.deepEqual(moves(), ["handoff_same", "handoff_same"]);
  // Frozen here nothing is handed over at all, with or without a proof.
  await freeze(host, true);
  const answer = await far.plain(far.text(body()));
  assert.deepEqual([answer.status, answer.body.status, answer.body.code, host.row(taskId).owner], [200, "denied", "frozen", heronThere]);
  await freeze(host, false);

  // The operator can still hand it over, with a proof.
  await freeze(away, true);
  await until(() => far.frozenAt(awayId) === true, "the freeze there");
  ran(await far.prove(far.text(body())), "with a proof");
  assert.equal(host.row(taskId).owner, sable.id);
  confirmed(await host.submit({ kind: "revoke", agentId: heronThere }));
  assert.deepEqual([far.move(body(second)), far.moveOfPage(body(second))], ["handoff_looser", "handoff_looser"]);
  assert.deepEqual(await far.plain(far.text(body(second))), refusal);

  // What cannot say it, or fails, lets nothing through for free.
  const local = await assembled(t), one = await local.peer();
  await local.start(await local.peer(), "Fable", "orchestrator");
  await local.start(one, "Sable", "builder");
  const moss = await local.start(await local.peer(), "Moss", "builder"), id = await local.delivered();
  await local.step(one, "accept", id);
  for (const [frozenAt, needs] of [[() => null, true], [() => undefined as never, true], [() => { throw Error("SECRET cause"); }, false]] as const) {
    const strict = await remote(t, local, { frozenAt }), handing = () => strict.text(handoff(local, id, moss));
    assert.deepEqual([await strict.plain(handing()), strict.begin(handing()).ok], [refusal, needs]);
  }
  ran(await (await remote(t, local)).plain(JSON.stringify({ ...JSON.parse(far.text(handoff(local, id, moss))), expectedVersion: local.view().version })), "not frozen");
});

test("a machine without trust or without a link stops its builder for the page as well", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), view = f.view();
  const at = f.agent("Sable").machine!;
  const page = (machine: object | null) => factsOfView({ ...view, machines: machine === null ? []
    : view.machines.map(item => item.id === at ? { ...item, ...machine } : item) }, view.now).stoppedOf(builderId);
  assert.equal(page({}), false);
  const own = { here: true, there: true, counts: true, agreed: true, frozen: false };
  assert.equal(page({ host: false, trust: "paired", connected: true, own }), false);
  // Of another computer only a plain "not frozen" lets its builder count as one that works.
  for (const frozen of [true, null, undefined]) assert.equal(page({ host: false, trust: "paired", connected: true, own: { ...own, frozen } }), true, String(frozen));
  assert.equal(page({ host: false, trust: "paired", connected: true }), true);
  for (const trust of ["unpaired", "changed", "revoked"]) assert.equal(page({ host: false, trust, connected: true, own }), true, trust);
  for (const connected of [false, null]) assert.equal(page({ host: false, trust: "paired", connected, own }), true, String(connected));
  assert.equal(page(null), true);
});

test("a clock that is set back brings no session back and lengthens none", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), far = await remote(t, f);
  const other = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true });
  f.time.advance(2 * hour);
  await turn();
  const now = f.app.sessions.clock();
  f.time.set(-10 * 24 * hour);
  // The end that was seen stays seen, and the service goes on from there.
  assert.deepEqual([far.facts().endOf(builderId), far.facts().stoppedOf(builderId), far.facts().now >= now], [0, true, true]);
  // An ended session of tier C needs the word of the operator besides the proof.
  const longest = (agentId: string, confirmed = false): Body => ({ kind: "session", agentId, confirmed, durationMs: sessionPresets[4] });
  const begun = far.begin(far.text(longest(other)));
  assert.ok(!begun.ok);
  assert.equal(begun.why, "unconfirmed");
  for (const body of [longest(builderId), longest(other, true)]) {
    ran(await far.prove(far.text(body)), "extend");
    const end = far.facts().endOf(String(body.agentId))!;
    assert.ok(end > now && end <= f.app.sessions.clock() + sessionPresets[4]);
  }
  // While it runs the proof alone is enough.
  f.time.advance(minute);
  ran(await far.prove(far.text(longest(other))), "extend a running one");
  // It ends by time after the proof, and nothing raises the policy version for that.
  const brief = await f.start(await f.peer(), "Brief", "builder", { tier: "C", confirmed: true, durationMs: sessionPresets[0] });
  f.time.advance(sessionPresets[0] - minute / 2);
  await turn();
  const policy = far.role.policy(), done = await far.proven(far.text(longest(brief)));
  f.time.advance(minute);
  await turn();
  assert.deepEqual([far.facts().stoppedOf(brief), far.role.policy()], [true, policy]);
  assert.deepEqual(await far.act(done.action, done.given), refusal);
  assert.equal(far.facts().stoppedOf(brief), true);
});

test("no free action passes once access is closed or the browser is gone, in the very turn", slow, async t => {
  type End = [string, (far: Remote) => unknown];
  const ends: End[] = [["revoke", far => far.of.state.revoke()], ["off", far => far.of.state.turnOff()],
    ["remove", far => far.of.state.remove(id(1))], ["stop", far => far.of.state.stop()]];
  const f = await assembled(t), { builderId } = await f.team();
  for (const [what, end] of ends) {
    const far = await remote(t, f), pause = () => far.text({ kind: "pause", agentId: builderId, paused: true });
    ran(await far.plain(pause()), what);
    // Handed over already, and ended before it could start.
    const before = far.dump(), running = far.act(JSON.parse(pause()), null);
    const ending = end(far);
    // The session goes on at this door, because nothing here ends it. The rule says no by itself.
    assert.deepEqual(await running, refusal, what);
    assert.deepEqual(await far.plain(pause()), refusal, what);
    assert.equal(far.dump(), before, what);
    await ending;
    assert.equal(far.proofs.allows(JSON.parse(pause()), far.session, undefined as never), false);
  }
  const far = await remote(t, f), freeze = JSON.parse(far.text({ kind: "freeze", enabled: true })) as object;
  assert.deepEqual([far.proofs.allows(freeze, far.session, null), far.proofs.allows(freeze, { ...far.session, id: id(9) }, null),
    far.proofs.allows(freeze, null as never, null), far.proofs.allows(null as never, far.session, null)], [true, false, false, false]);
});

test("a conflict with a hidden side is settled only at the machine, and one that can be read with one proof", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  await f.start(one, "Sable", "builder", { tier: "C", confirmed: true });
  const far = await remote(t, f);
  const crossed = async (first: string, second: string) => {
    const taskId = await f.delivered();
    await f.step(one, "accept", taskId);
    const { version } = f.row(taskId);
    for (const instruction of [first, second]) confirmed(await f.submit({ kind: "correct", taskId, taskVersion: version, instruction }));
    assert.deepEqual([f.row(taskId).hold, f.row(taskId).instruction, f.row(taskId).alternative], ["conflict", first, second]);
    return { taskId, body: { kind: "resolve", taskId, taskVersion: f.row(taskId).version, evidence: "The first one" } };
  };
  for (const [what, first, second] of [["the instruction", hiddenText, "Another way"], ["the alternative", "One way", hiddenText]] as const) {
    const { taskId, body } = await crossed(first, second);
    assert.deepEqual([far.move(body), far.moveOfPage(body)], ["resolve_hidden", "resolve_hidden"], what);
    await closed(far, body, what);
    const begun = far.begin(far.text(body));
    assert.ok(!begun.ok);
    assert.equal(begun.send.body.message, "Only at the machine. Part of this task is hidden from a remote browser. Read both versions there. This attempt did nothing.");
    assert.equal(f.row(taskId).hold, "conflict");
    confirmed(await f.submit(body));
    assert.equal(f.row(taskId).hold, null);
  }
  const { taskId, body } = await crossed("One way", "Another way");
  assert.deepEqual(await far.plain(far.text(body)), refusal);
  ran(await far.prove(far.text(body)), "both shown");
  assert.deepEqual([f.row(taskId).hold, f.row(taskId).instruction], [null, "One way"]);
});

test("a task that is held is closed for good without a proof, and one with an uncertain outcome is not closed", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  await f.start(one, "Sable", "builder", { tier: "C", confirmed: true });
  const far = await remote(t, f), retire = (taskId: string): Body => ({ kind: "retire", taskId, taskVersion: f.row(taskId).version, outcome: "superseded", evidence: "Not needed" });
  const held = await f.delivered();
  await f.step(one, "accept", held);
  const { version } = f.row(held);
  for (const instruction of ["One way", "Another way"]) confirmed(await f.submit({ kind: "correct", taskId: held, taskVersion: version, instruction }));
  assert.equal(f.row(held).hold, "conflict");
  ran(await far.plain(far.text(retire(held))), "a held one");
  assert.equal(f.row(held).phase, "superseded");
  for (const [kind, more] of [["correct", { instruction: "Again" }], ["deliver", {}], ["resolve", { evidence: "Go on" }], ["reconcile", { evidence: "Go on", outcome: "no_effect" }]] as const) {
    assert.equal((await f.operate(kind, held, more)).status, "denied", kind);
  }
  for (const op of ["accept", "start"]) assert.ok((await f.step(one, op, held)).error, op);
  assert.equal(f.row(held).phase, "superseded");

  const unsure = await f.running(one);
  ran(await far.plain(far.text({ kind: "interrupt", taskId: unsure, taskVersion: f.row(unsure).version })), "interrupt");
  assert.equal(f.row(unsure).phase, "uncertain");
  const answer = await far.plain(far.text(retire(unsure)));
  assert.deepEqual([answer.status, answer.body.status, f.row(unsure).phase], [200, "denied", "uncertain"]);
  assert.match(String(answer.body.message), /Settle its outcome first/);
});

test("a role communication limit of tier A where none was makes tasks ask for more", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator", { tier: "C", confirmed: true });
  await f.start(one, "Sable", "builder", { tier: "C", confirmed: true });
  const far = await remote(t, f), body = { kind: "route", from: "orchestrator", to: "builder", tier: "A" };
  const taskId = await f.delivered({ work: "push" });
  await f.step(one, "accept", taskId);
  assert.equal(f.row(taskId).pending, null);
  assert.equal(far.move(body), "route_stricter");
  ran(await far.plain(far.text(body)), "A");
  assert.notEqual((await f.step(one, "start", taskId)).execute, true);
  assert.notEqual(f.row(taskId).pending, null);
  // Back to none is looser for tasks.
  await closed(far, { ...body, tier: null }, "back");
});

test("starts by other computers get a limit from afar where there was none, and lose none", slow, async t => {
  const f = await assembled(t), far = await remote(t, f), limit = (perHour: number | null): Body => ({ kind: "own_restarts", perHour });
  confirmed(await f.submit(limit(null)));
  assert.equal(f.view().own!.restarts, null);
  // Without a limit stays without one, and that is no turning down.
  await closed(far, limit(null), "none to none");
  ran(await far.plain(far.text(limit(5))), "none to five");
  assert.equal(f.view().own!.restarts, 5);
  for (const more of [6, null]) await closed(far, limit(more), String(more));
});

test("a free earlier end never lands later than the end before, also when the clock moves on before it is stored", slow, async t => {
  const f = await assembled(t), sable = await f.start(await f.peer(), "Sable", "builder"), { actions } = f.app, { submit } = actions;
  let ahead = 0;
  // The rule has read the clock already, and the action reads it after this.
  actions.submit = (input, origin) => { f.time.advance(ahead); return submit(input, origin); };
  t.after(() => { actions.submit = submit; });
  const far = await remote(t, f), end = () => f.agent("Sable").session!.expires, [short, long] = sessionPresets;
  const until = (durationMs: number): Body => ({ kind: "session", agentId: sable, confirmed: false, durationMs });
  ran(await far.plain(far.text(until(short))), "exactly");
  const first = end();
  assert.equal(first, f.time.clock() + short);
  ahead = 7;
  const answer = await far.plain(far.text(until(short)));
  ran(answer, "seven later");
  assert.deepEqual([end(), answer.body.summary], [first, "The working session keeps its end, which is the earlier one."]);
  assert.equal(f.time.clock() + short, first + 7);
  // With a proof it is set as asked, from the moment of the action.
  assert.deepEqual(await far.plain(far.text(until(long))), refusal);
  ran(await far.prove(far.text(until(long))), "later");
  assert.equal(end(), f.time.clock() + long);
  // A really earlier one as well.
  ran(await far.plain(far.text(until(short))), "earlier");
  assert.equal(end(), f.time.clock() + short);
});

// Lowering a tier is free, and so is sending to a builder at B or changing what one has. The task
// service keeps the tier of that moment, so a raise at the machine lets none of it start.
test("what was sent or changed for free asks before it starts, also after the machine gives the builder tier C", slow, async t => {
  const f = await assembled(t), one = await f.peer(), two = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator", { tier: "C", confirmed: true });
  const teal = await f.start(one, "Teal", "builder", { tier: "C", confirmed: true }), sable = await f.start(two, "Sable", "builder");
  const far = await remote(t, f);
  const tier = async (agentId: string, to: Tier) => confirmed(await f.submit({ kind: "tier", agentId, tier: to, confirmed: true }));
  const primary = async (agentId: string) => confirmed(await f.submit({ kind: "role", agentId, role: "builder", primary: true }));
  const free = async (body: Body, move: Move) => { assert.equal(far.move(body), move); ran(await far.plain(far.text(body)), move); };
  const send = async () => {
    const taskId = await f.create({ work: "push" });
    await free({ kind: "deliver", taskId, taskVersion: f.row(taskId).version }, "deliver");
    return taskId;
  };
  const asks = async (peer: typeof one, taskId: string, what: string) => {
    assert.equal(f.row(taskId).pending, "work_approval", what);
    assert.match(JSON.stringify(await f.step(peer, "start", taskId).catch(String)), /approval_required/, what);
    // Both forms of the view say it, so the page of a remote browser can give the reason.
    for (const sent of [plainSent, stricterSent]) assert.deepEqual(sent.view(f.view()).tasks.find(item => item.id === taskId)!.under, { assign: "C", work: "B" }, what);
    assert.deepEqual(await far.plain(far.text(decide(f, taskId, true))), refusal, what);
    ran(await far.prove(far.text(decide(f, taskId, true))), what);
    assert.equal((await f.step(peer, "start", taskId)).execute, true, what);
    await f.step(peer, "report", taskId, { evidence: "Pushed" });
    confirmed(await f.operate("verify", taskId, { evidence: "Seen" }));
  };
  await primary(teal);

  const changed = await f.delivered({ work: "push" });
  await f.step(one, "accept", changed);
  assert.equal(f.row(changed).pending, null);
  await free({ kind: "tier", agentId: teal, tier: "B", confirmed: false }, "tier_lower");
  const sent = await send();
  await free({ kind: "correct", taskId: changed, taskVersion: f.row(changed).version, instruction: "Push something else" }, "correct");
  await tier(teal, "C");
  await f.step(one, "accept", sent);
  await asks(one, sent, "sent");
  await f.step(one, "acknowledge", changed);
  // Today's tier counts for the price, not the kept one that makes the task ask.
  assert.equal(far.move({ kind: "correct", taskId: changed, taskVersion: f.row(changed).version, instruction: "Push a third thing" }), "correct_looser");
  await asks(one, changed, "changed");

  // The other way to a builder at C: it takes the role from one at B.
  await primary(sable);
  const taken = await send();
  await primary(teal);
  await f.step(one, "accept", taken);
  await asks(one, taken, "taken by the new primary builder");
  // A send to a builder at C costs a proof, also of a task that asks anyway. This one was sent at B
  // and changed before anybody accepted it, so it has to be sent again.
  await primary(sable);
  const again = await send();
  await free({ kind: "correct", taskId: again, taskVersion: f.row(again).version, instruction: "Push it in another way" }, "correct");
  await primary(teal);
  assert.deepEqual([f.row(again).phase, f.row(again).under], ["created", { assign: "C", work: "B" }]);
  const body = { kind: "deliver", taskId: again, taskVersion: f.row(again).version };
  assert.deepEqual([far.move(body), far.moveOfPage(body)], ["deliver_looser", "deliver_looser"]);
  assert.deepEqual(await far.plain(far.text(body)), refusal);
  ran(await far.prove(far.text(body)), "deliver_looser");
  await f.step(one, "accept", again);
  await asks(one, again, "sent again");

  // From one builder at C to another a handoff is free, and the question goes along.
  await free({ kind: "tier", agentId: teal, tier: "B", confirmed: false }, "tier_lower");
  const moved = await send();
  await f.step(one, "accept", moved);
  await tier(teal, "C");
  await tier(sable, "C");
  await free(handoff(f, moved, sable), "handoff_same");
  await f.step(two, "acknowledge", moved);
  await asks(two, moved, "handed on");
});

// The ways to a working session without an end, and what else a body can carry beside it.
test("no end costs a proof of its own for an agent here, and every other way to it is only at the machine", () => {
  const held = (tier: Tier, end: number | null): Partial<Facts> => ({ agentOf: () => ({ role: "builder", tier }), endOf: () => end });
  const session = { kind: "session", agentId: "x", confirmed: false }, tier = { kind: "tier", agentId: "x", confirmed: false }, now = nothingKnown.now;
  // Over, running, and one that has none already.
  for (const [facts, move] of [[held("A", 0), "no_end"], [held("C", now), "no_end"], [held("A", now + 1), "no_end"], [held("C", 9_000), "no_end"], [held("C", Infinity), "no_end"],
    [{}, "session_unknown"], [held("B", null), "session_unknown"]] as const) {
    const none = { ...session, durationMs: null };
    assert.equal(judged(none, facts), move);
    assert.equal(judged({ ...none, confirmed: true, noEndConfirmed: true }, facts), move);
    assert.equal(ruleOf(none as unknown as IntentBody, { ...nothingKnown, ...facts }).covered, false);
    // Alone each of these would be free or cost one proof.
    assert.equal(judged({ ...session, durationMs: 1, noEndConfirmed: true }, facts), "no_end_mixed");
    for (const to of ["A", "B", "C"]) for (const word of [true, false]) assert.equal(judged({ ...tier, tier: to, noEndConfirmed: word }, facts), "tier_higher");
    assert.equal(judged({ kind: "grant", durationMs: null, tier: "C", noEndConfirmed: true }, facts), "grant");
  }
  assert.deepEqual([remoteNeeds.no_end, remoteNeeds.no_end_mixed, remoteNeeds.session_unknown, remoteNeeds.tier_higher, remoteNeeds.grant], ["proof", "machine", "machine", "machine", "machine"]);
  // A length for one that has no end takes something away, so it is free as every earlier end is.
  for (const durationMs of sessionPresets) assert.equal(judged({ ...session, durationMs }, held("B", Infinity)), "earlier_end");
});

const endless = (agentId: string, more: object = {}): Body => ({ kind: "session", agentId, confirmed: false, durationMs: null, ...more });
const words = { confirmed: true, noEndConfirmed: true };
// The newest action on the record, with where it came from and how it was proven.
function recorded(f: Service) {
  const [last] = f.app.actions.audit(null, 1), origin = last!.origin as { transport: string; proven?: { method: string } } | null;
  return [last!.operationId, last!.kind, last!.target, origin?.transport, origin?.proven?.method];
}

test("a remote browser starts a working session without an end, or takes the end of one away, with a proof of its own", slow, async t => {
  const f = await assembled(t);
  await f.start(await f.peer(), "Fable", "orchestrator");
  const at = async (name: string, more?: object) => (await joins(f, name, "builder", more)).id, tierC = { tier: "C", confirmed: true };
  const [over, running, overC, runningC] = [await at("Over"), await at("Running"), await at("Over C", tierC), await at("Running C", tierC)];
  ends(f, over, overC);
  const far = await remote(t, f), before = far.dump();
  const cases = [[over, {}, "B"], [running, {}, "B"], [overC, words, "C"], [runningC, words, "C"]] as const;
  for (const [id, more] of cases) {
    const body = endless(id, more), text = far.text(body);
    assert.deepEqual([far.move(body), far.moveOfPage(body)], ["no_end", "no_end"]);
    // Signed in, and then with a proof of this moment for something else, also one for the same chat with a length.
    assert.deepEqual(await far.plain(text), refusal);
    for (const other of [{ kind: "freeze", enabled: false }, { ...endless(id), confirmed: true, durationMs: sessionPresets[4] }]) {
      assert.deepEqual(await far.act(JSON.parse(text), (await far.proven(far.text(other))).given), refusal);
    }
  }
  assert.equal(far.dump(), before);
  // Tier C that had ended comes back only with its own word. Without it no proof is even asked for, as with a length.
  for (const more of [{}, { noEndConfirmed: true }]) await closed(far, endless(overC, more), "tier C that had ended");
  // The word for no end is asked for by the action, as at the machine.
  const message = "Confirm that this agent may work at tier C without an end.";
  for (const [id, more] of [[overC, { confirmed: true }], [runningC, {}], [runningC, { confirmed: true }]] as const) {
    const answer = await far.prove(far.text(endless(id, more))), here = await f.submit(endless(id, more));
    assert.deepEqual([answer.status, answer.body, here], [200, { status: "denied", code: "confirmation_required", message }, answer.body]);
  }
  assert.equal(far.dump(), before);
  for (const [id, more, tier] of cases) {
    const body = endless(id, more), text = far.text(body), { action, given } = await far.proven(text);
    ran(await far.act(action, given), "no end");
    assert.deepEqual(recorded(f), [JSON.parse(text).operationId, "session", id, "relay", "passkey"]);
    const row = f.view().agents.find(item => item.id === id)!;
    assert.deepEqual([row.session!.expires, row.tier], [null, tier]);
    // The retry of a lost answer is judged like the first attempt.
    assert.deepEqual([far.move(body), far.moveOfPage(body)], ["no_end", "no_end"]);
  }
});

test("every other way to no end stays at the machine, also with a proof for something else and behind the door", slow, async t => {
  const f = await assembled(t), waiting = (await chat(f)).fingerprint;
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = (await joins(f, "Sable", "builder")).id, teal = (await joins(f, "Teal", "builder", { tier: "C", confirmed: true })).id, late = (await joins(f, "Late", "reviewer")).id;
  confirmed(await f.submit(endless(teal, { noEndConfirmed: true })));
  ends(f, late);
  const far = await remote(t, f), start: Body = { kind: "grant", clientId: waiting, name: "New", role: "builder", tier: "B", confirmed: false, durationMs: null };
  const bodies: [string, Body, Move][] = [
    ["a new client", start, "grant"], ["a new client at tier C", { ...start, tier: "C", ...words }, "grant"],
    ["a length with that word", { ...endless(teal), durationMs: sessionPresets[0], noEndConfirmed: true }, "no_end_mixed"],
    ["a length with that word after its end", { ...endless(late), durationMs: sessionPresets[0], noEndConfirmed: true }, "no_end_mixed"],
    ["a raise with that word", { kind: "tier", agentId: sable, tier: "C", ...words }, "tier_higher"],
    ["a raise after its end", { kind: "tier", agentId: late, tier: "C", ...words }, "tier_higher"],
    ["a lower tier with that word", { kind: "tier", agentId: teal, tier: "A", confirmed: false, noEndConfirmed: true }, "tier_higher"]
  ];
  const before = far.dump();
  for (const [what, body, move] of bodies) {
    const text = far.text(body);
    assert.deepEqual([far.move(body), far.moveOfPage(body)], [move, move], what);
    assert.deepEqual(await far.plain(text), refusal, what);
    const begun = far.begin(text);
    assert.ok(!begun.ok, what);
    assert.deepEqual([begun.why, (begun.send as { body: { message: string } }).body.message], ["kind", remoteRefusalOf(move)], what);
    const other = await far.proven(far.text({ kind: "freeze", enabled: false }));
    assert.deepEqual(await far.act(JSON.parse(text), other.given), refusal, what);
    // Behind the door the action layer refuses the same, should the door ever let one pass.
    const method = { method: "passkey", at: f.time.clock() } as const;
    for (const origin of [{ transport: "relay", session: "s" }, { transport: "relay", session: "s", proven: method }, { transport: "relay", session: "s", covered: method }] as const) {
      const answer = await f.app.actions.submit(JSON.parse(far.text(body)), origin);
      assert.deepEqual(answer.status === "denied" && [answer.code, answer.message], ["forbidden", "This gives or confirms a working session without an end, and that works only at the machine."], what);
    }
  }
  await closed(far, endless("nobody"), "nobody");
  // The word has one value. Any other is no action at all, also on a change to a lower tier.
  const lower: Body = { kind: "tier", agentId: teal, tier: "A", confirmed: false };
  await closed(far, { ...lower, noEndConfirmed: false }, "a lower tier with another word");
  assert.equal(far.dump(), before);
  // Without the word it is free, as before.
  assert.equal(far.move(lower), "tier_lower");
  // The tier that it has changes nothing, so there is nothing to confirm. A length takes the end back, and tier C stays.
  ran(await far.plain(far.text({ kind: "tier", agentId: teal, tier: "C", confirmed: true })), "the same tier");
  assert.deepEqual([f.agent("Teal").tier, f.agent("Teal").session!.expires], ["C", null]);
  ran(await far.plain(far.text({ ...endless(teal), durationMs: sessionPresets[1] })), "a length at tier C");
  assert.deepEqual([f.agent("Teal").tier, f.agent("Teal").session!.expires], ["C", f.time.clock() + sessionPresets[1]]);
  // The same bodies at the machine, so nothing else was wrong with them.
  confirmed(await f.submit(endless(sable)));
  confirmed(await f.submit({ kind: "tier", agentId: sable, tier: "C", ...words }));
  confirmed(await f.submit(start));
  assert.deepEqual(["Sable", "New"].map(name => f.agent(name).session!.expires), [null, null]);
});

test("a proof opens no working session without an end where the machine has none either", slow, async t => {
  const { host, irisThere } = await across(t), pip = await host.start(await host.peer(), "Pip", "builder"), far = await remote(t, host);
  for (const over of [false, true]) {
    if (over) ends(host, irisThere, pip);
    const before = far.dump();
    // A chat of a paired computer that is not marked as his own, and an agent whose computer is not known.
    for (const [id, code, why] of [[irisThere, "forbidden", /only for chats on this computer and on computers marked as your own/], [pip, "unavailable", /not known now where this chat joined/]] as const) {
      assert.equal(far.move(endless(id)), "no_end");
      const answer = (await far.prove(far.text(endless(id)))).body as Outcome;
      assert.ok(answer.status === "denied" && answer.code === code && why.test(answer.message), JSON.stringify(answer));
      assert.deepEqual(await host.submit(endless(id)), answer);
    }
    assert.equal(far.dump(), before);
  }
});

test("a working session without an end counts as running for a remote browser, and it can end it or give it a length", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), iris = (await joins(f, "Iris", "reviewer")).id, moss = await f.start(await f.peer(), "Moss", "builder");
  const taskId = await f.delivered();
  await f.step(one, "accept", taskId);
  // Sable is no chat, so the service would give it none. Its task is what counts here.
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  db.prepare("UPDATE task_grants SET expires=NULL WHERE session=?").run(sable);
  db.close();
  confirmed(await f.submit({ kind: "session", agentId: iris, confirmed: false, durationMs: null }));
  const far = await remote(t, f), toRole = { kind: "role", role: "reviewer" } as const;
  // Long after every length, so that nothing here still runs for another reason.
  f.time.advance(6 * hour);
  await turn();
  for (const sent of [plainSent, stricterSent]) {
    const [page, service] = far.both(sent), shown = sent.view(f.view());
    for (const facts of [page, service]) assert.deepEqual([facts.endOf(sable), facts.stoppedOf(sable), facts.elsewhere(toRole), facts.readersShown(toRole)], [Infinity, false, "no", true]);
    assert.deepEqual(shown.agents.find(item => item.id === sable)!.session, { expires: null, paused: false });
    assert.deepEqual(shown.noEnd, { available: true });
  }
  // A message to the role reaches whoever holds it, and a handoff from there is no start of stopped work.
  ran(await far.plain(far.text({ kind: "message", to: toRole, text: "Hello", taskId: null, replyTo: null, ackRequested: false })), "a message to its role");
  assert.equal(far.move(handoff(f, taskId, moss)), "handoff_same");
  ran(await far.plain(far.text({ kind: "pause", agentId: sable, paused: true })), "a pause");
  assert.equal(far.facts().stoppedOf(sable), true);
  ran(await far.prove(far.text({ kind: "pause", agentId: sable, paused: false })), "a resume");
  ran(await far.plain(far.text({ kind: "tier", agentId: sable, tier: "A", confirmed: false })), "a lower tier");
  assert.equal(f.agent("Sable").session!.expires, null);
  // The longest length is an earlier end too. The one after it is judged by the new end.
  ran(await far.plain(far.text({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[4] })), "a length");
  assert.equal(f.agent("Sable").session!.expires, f.time.clock() + sessionPresets[4]);
  f.time.advance(1);
  assert.equal(far.move({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[4] }), "later_end");
  ran(await far.plain(far.text({ kind: "revoke", agentId: iris })), "a revoke");
  assert.equal(f.agent("Iris")?.session ?? null, null);
});

test("what a remote browser sees and may do of a copy without an end, whose home is another computer", slow, async t => {
  const { host, away, sable, sableThere } = await own(t);
  confirmed(await host.submit({ kind: "session", agentId: sable.id, confirmed: false, durationMs: null }));
  await until(() => away.agent("Sable")?.session?.expires === null, "no end there");
  const far = await remote(t, away), extend: Body = { kind: "session", agentId: sableThere, confirmed: false, durationMs: sessionPresets[0] };
  for (const sent of [plainSent, stricterSent]) {
    const row = sent.view(away.view()).agents.find(item => item.id === sableThere)!;
    assert.deepEqual([row.session, row.home, row.kind, row.tier], [{ expires: null, paused: false }, { tier: "B", paused: false }, "remote", "B"]);
    for (const facts of far.both(sent)) assert.equal(facts.endOf(sableThere), Infinity);
  }
  // Only its home gives it a length, as at the machine.
  const answer = await far.plain(far.text(extend));
  assert.deepEqual([answer.status, (answer.body as unknown as Outcome).status], [200, "denied"]);
  const none = await far.prove(far.text({ ...extend, durationMs: null }));
  assert.deepEqual([none.status, none.body], [200, answer.body]);
  assert.equal(away.agent("Sable").session!.expires, null);
  ran(await far.plain(far.text({ kind: "revoke", agentId: sableThere })), "a revoke");
  assert.equal(away.agent("Sable")?.session ?? null, null);
  assert.equal(host.agent("Sable").session!.expires, null);
});

test("from a remote browser an agent goes from tier A to B with a proof of its own, back for free, and never to C", slow, async t => {
  const f = await assembled(t), { builder, builderId, leadId } = await f.team();
  const set = async (agentId: string, tier: Tier) => { confirmed(await f.submit({ kind: "tier", agentId, tier, confirmed: tier === "C" })); };
  const tierOf = (id: string) => f.view().agents.find(item => item.id === id)!, to = (tier: Tier, agentId = builderId): Body => ({ kind: "tier", agentId, tier, confirmed: tier === "C" });
  await set(leadId, "B");
  await set(builderId, "A");
  // It asks now, and goes on asking after the raise.
  const taskId = await f.delivered({ work: "commit" });
  assert.equal((await f.step(builder, "accept", taskId)).phase, "accepted");
  assert.equal(f.row(taskId).pending, "work_approval");
  const gone = await f.start(await f.peer(), "Gone", "builder", { tier: "A" });
  confirmed(await f.submit({ kind: "revoke", agentId: gone }));
  const far = await remote(t, f), before = far.dump();
  assert.deepEqual([far.move(to("B")), far.moveOfPage(to("B"))], ["tier_to_b", "tier_to_b"]);
  assert.equal(ruleOf(to("B") as unknown as IntentBody, far.facts()).covered, false);
  assert.deepEqual(await far.plain(far.text(to("B"))), refusal);
  // Given for something else, also for the way down of the same agent.
  assert.equal(far.begin(far.text(to("A"))).ok, false);
  for (const other of [{ kind: "freeze", enabled: false }, to("B", leadId)]) {
    const text = far.text(other), begun = far.begin(text), given = begun.ok ? (await far.touch(begun, text))?.given ?? null : null;
    assert.equal(given !== null, other.kind === "freeze");
    assert.deepEqual(await far.act(JSON.parse(far.text(to("B"))), given), refusal);
  }
  // Tier C, with and without the word that belongs to no end, and any body with that word.
  for (const body of [to("C"), { ...to("C"), noEndConfirmed: true }, { ...to("B"), noEndConfirmed: true }, { ...to("A"), noEndConfirmed: true }, to("C", leadId), to("B", gone), to("B", "nobody")]) {
    assert.equal(far.move(body), "tier_higher", JSON.stringify(body));
    await closed(far, body, JSON.stringify(body));
    assert.deepEqual(await far.act(JSON.parse(far.text(body)), (await far.proven(far.text({ kind: "freeze", enabled: false }))).given), refusal);
  }
  assert.equal(far.dump(), before);
  const lost = await f.submit(to("B", gone));
  assert.equal(lost.status, "denied");

  // Once a rule changed after the touch began, the raise does nothing.
  const text = far.text(to("B")), begun = far.begin(text);
  confirmed(await f.submit({ kind: "route", from: "reviewer", to: "builder", tier: "A" }));
  assert.equal(await far.touch(begun, text), null);
  assert.equal(tierOf(builderId).tier, "A");

  const later = far.text(to("B")), { action, given } = await far.proven(later), done = await far.act(action, given);
  ran(done, "a raise to B");
  assert.equal((done.body as { summary: string }).summary, "The agent now works at tier B. A task that waits for your approval, or needed it when it was sent, still asks. Earlier approvals must be given again.");
  assert.deepEqual(recorded(f), [JSON.parse(later).operationId, "tier", builderId, "relay", "passkey"]);
  assert.deepEqual([tierOf(builderId).tier, tierOf(builderId).tierFromAfar, f.row(taskId).pending], ["B", true, "work_approval"]);
  for (const sent of [plainSent, stricterSent]) assert.ok(!JSON.stringify(sent.view(f.view())).includes("tierFromAfar"));
  assert.equal(far.move(to("C")), "tier_higher");
  // Down again as before.
  assert.equal(far.move(to("A")), "tier_lower");
  ran(await far.plain(far.text(to("A"))), "a lower tier");
  assert.equal(tierOf(builderId).tier, "A");
});

test("a remote browser removes an old chat from the list with a proof, by the rules of the machine", slow, async t => {
  const f = await assembled(t), { builder, builderId, leadId } = await f.team();
  const tasks = [await f.delivered(), await f.delivered()];
  for (const id of tasks) assert.equal((await f.step(builder, "accept", id)).phase, "accepted");
  const moss = await f.start(await f.peer(), "Moss", "builder");
  confirmed(await f.submit({ kind: "role", agentId: moss, role: "builder", primary: true }));
  builder.socket.destroy();
  await until(() => !f.app.sessions.isConnected(builder.fingerprint), "the end of the connection");
  ends(f, builderId);
  const versions = () => tasks.map(taskId => ({ taskId, taskVersion: f.row(taskId).version }));
  const far = await remote(t, f), body = (more: object = {}): Body => ({ kind: "remove", agentId: builderId, tasks: versions(), failing: 0, ...more });
  const before = far.dump(), rows = tasks.map(id => f.row(id));
  assert.deepEqual([far.move(body()), far.moveOfPage(body())], ["remove", "remove"]);
  assert.equal(ruleOf(body() as unknown as IntentBody, far.facts()).covered, true);
  assert.deepEqual(await far.plain(far.text(body())), refusal);
  const another = await far.proven(far.text({ kind: "freeze", enabled: false }));
  assert.deepEqual(await far.act(JSON.parse(far.text(body())), another.given), refusal);
  // With a proof the action still looks at everything itself, and answers as at the machine.
  const denied = async (more: object, code: string, what: string) => {
    const answer = await far.prove(far.text(body(more)));
    assert.deepEqual([answer.status, (answer.body as { code?: string }).code], [200, code], what);
    assert.deepEqual(answer.body, await f.submit(body(more)), what);
  };
  await denied({}, "conflict", "tasks that a working chat directs");
  await denied({ agentId: moss, tasks: [] }, "conflict", "a chat that works");
  assert.equal(far.dump(), before);
  ends(f, leadId);
  const over = far.dump();
  await denied({ tasks: versions().slice(1) }, "stale", "a task that the page did not show");
  await denied({ tasks: versions().map(item => ({ ...item, taskVersion: 99 })) }, "stale", "an old version");
  assert.equal(far.dump(), over);
  assert.deepEqual(tasks.map(id => f.row(id)), rows);
  const text = far.text(body()), { action, given } = await far.proven(text);
  ran(await far.act(action, given), "a removal");
  assert.deepEqual([...tasks.map(id => f.row(id).phase), f.agent("Sable")], ["superseded", "superseded", undefined]);
  assert.deepEqual(recorded(f), [JSON.parse(text).operationId, "remove", builderId, "relay", "passkey"]);
});

// Behind the door, as if it had let the action pass. For each kind of what can stand behind one.
const method = { method: "passkey", at: 1 } as const, afar = { transport: "relay", session: "s" } as const;
const backed = { nothing: afar, covered: { ...afar, covered: method }, proven: { ...afar, proven: method } };
const behind = (f: Service, far: Remote, body: Body, origin: typeof backed[keyof typeof backed]) => f.app.actions.submit(JSON.parse(far.text(body)), origin);

test("behind the door too, a tier goes up from afar only from A to B and only with a proof of its own", slow, async t => {
  const f = await assembled(t);
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = (await joins(f, "Sable", "builder")).id, to = (tier: Tier): Body => ({ kind: "tier", agentId: sable, tier, confirmed: tier === "C" });
  const far = await remote(t, f), refused = { A: { B: needsProof, C: tierAtTheMachine }, B: { C: tierAtTheMachine } };
  for (const [held, raises] of Object.entries(refused)) {
    confirmed(await f.submit(to(held as Tier)));
    const before = far.dump();
    for (const [asked, message] of Object.entries(raises)) for (const [backing, origin] of Object.entries(backed)) {
      if (asked === "B" && backing === "proven") continue;
      assert.deepEqual(await behind(f, far, to(asked as Tier), origin), { status: "denied", code: "forbidden", message }, `${held} to ${asked}, ${backing}`);
    }
    assert.equal(far.dump(), before);
  }
  // One that is not known hears what it hears at the machine.
  assert.deepEqual(await behind(f, far, { ...to("B"), agentId: "nobody" }, backed.proven), await f.submit({ ...to("B"), agentId: "nobody" }));
  // The same tier and a lower one need nothing.
  for (const tier of ["B", "A", "A"] as const) confirmed(await behind(f, far, to(tier), backed.nothing));
  confirmed(await behind(f, far, to("B"), backed.proven));
  assert.equal(f.agent("Sable").tier, "B");
  confirmed(await f.submit(to("A")));
  confirmed(await f.submit(to("C")));
  assert.equal(f.agent("Sable").tier, "C");
});

test("behind the door too, no end needs a proof of its own, and a removal needs one or the minutes of another", slow, async t => {
  const f = await assembled(t), { builder, builderId, leadId } = await f.team(), taskId = await f.delivered();
  const teal = (await joins(f, "Teal", "reviewer")).id, far = await remote(t, f), no = { status: "denied", code: "forbidden", message: needsProof };
  for (const over of [false, true]) {
    if (over) ends(f, teal);
    const before = far.dump();
    for (const origin of [backed.nothing, backed.covered]) assert.deepEqual(await behind(f, far, endless(teal), origin), no, `over ${over}`);
    assert.equal(far.dump(), before);
  }
  confirmed(await behind(f, far, endless(teal), backed.proven));
  assert.equal(f.agent("Teal").session!.expires, null);
  // An earlier end needs none, as before.
  confirmed(await behind(f, far, { ...endless(teal), durationMs: sessionPresets[0] }, backed.nothing));
  assert.equal(f.agent("Teal").session!.expires, f.time.clock() + sessionPresets[0]);

  assert.equal((await f.step(builder, "accept", taskId)).phase, "accepted");
  confirmed(await f.submit({ kind: "role", agentId: await f.start(await f.peer(), "Moss", "builder"), role: "builder", primary: true }));
  builder.socket.destroy();
  await until(() => !f.app.sessions.isConnected(builder.fingerprint), "the end of the connection");
  ends(f, builderId, leadId);
  const remove = (): Body => ({ kind: "remove", agentId: builderId, tasks: [{ taskId, taskVersion: f.row(taskId).version }], failing: 0 }), before = far.dump();
  assert.deepEqual(await behind(f, far, remove(), backed.nothing), no);
  assert.equal(far.dump(), before);
  confirmed(await behind(f, far, remove(), backed.covered));
  assert.equal(f.agent("Sable"), undefined);
});

// The door judges before the transaction. Here the tier goes down between the two, in place of a wait that
// nobody has put there, so no timing decides. The body names the version of the rules that will hold then.
test("a tier from afar that the door took for the same or a lower one raises nothing when the agent stands at A by then", slow, async t => {
  const f = await assembled(t);
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = (await joins(f, "Sable", "builder")).id, to = (tier: Tier): Body => ({ kind: "tier", agentId: sable, tier, confirmed: tier === "C" });
  const far = await remote(t, f);
  let between = () => Promise.resolve();
  const door = createRequests({
    holds: () => true, mayAct: far.proofs.allows, state: f.app.state, timers: f.time.timers, actionMs: 60_000,
    actions: { capabilities: () => f.app.actions.capabilities(), submit: async (input, origin) => { await between(); return f.app.actions.submit(input, origin); } }
  });
  for (const [held, asked, message] of [["C", "B", needsProof], ["C", "C", tierAtTheMachine], ["B", "B", needsProof]] as const) {
    confirmed(await f.submit(to(held)));
    const text = far.text({ ...to(asked), policyVersion: f.view().policyVersion + 1 }), late = JSON.parse(text) as Body;
    assert.equal(far.move(to(asked)), "tier_lower");
    let before = "", passed = false;
    between = async () => { passed = true; confirmed(await f.submit(to("A"))); before = far.dump(); };
    const answer = await door.submit(far.session, { value: late }, () => {}, null);
    assert.ok(passed, "the door let it pass");
    assert.deepEqual(answer, { status: 200, body: { status: "denied", code: "forbidden", message } }, `${held}, asked ${asked}`);
    assert.equal(f.agent("Sable").tier, "A");
    assert.equal(far.dump(), before);
  }
});
