// The attack run before the relay is put on a real host. The relay is its own process behind a
// router that ends TLS, the service is the assembled one with its real store, and the phone is
// written by hand, so it can send what the page never would. Passkey, credential store and chats are
// simulated. Loopback only.
import { startRelayProgram } from "./ar11-attack-child.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { connect as tlsConnect } from "node:tls";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { sessionPresets, type Outcome } from "../dashboard/src/contracts.js";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { changedMeanwhile, coveredMoves, remoteNeeds, remoteProofNeeded, remoteRefusalOf, type Move, type Need, type ProofMove } from "../dashboard/src/shared/remote-role.js";
import { dialRelay, readAddress } from "../src/dashboard/remote/link.js";
import { task } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { call, json } from "./ar4-host-support.js";
import { joinedKit, second, type Frame, type Phone } from "./ar11-joined-kit.js";
import { exchangeKey, openPage, type Link } from "./ar11-link-kit.js";
import { hkdf, readLink } from "./ar11-remote-enrol-kit.js";
import { claimOf, made, roomKey } from "./ar11-relay-kit.js";
import { dial, name, pageFolder, pageOrigin, readAnswer, requestText, upgradeLines } from "./ar11-relay-app-kit.js";
import { createRouter, realTime, until } from "./ar11-relay-host-kit.js";
import { joins } from "./ar12-machines-kit.js";
import { chat, type Chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 240_000 };
const general = "This action is not allowed from here. This attempt did nothing.";
const denied = (message: string) => ({ status: 403, body: { status: "denied", code: "forbidden", message } });
const moves = Object.keys(remoteNeeds) as Move[];
const needing = (need: Need) => moves.filter(move => remoteNeeds[move] === need);
const sha256 = (...data: (Uint8Array | string)[]) => data.reduce((hash, part) => hash.update(part), createHash("sha256")).digest();
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
// The assembled service takes its steady clock from here, so it goes on with the other one in pass().
const steady = performance.now.bind(performance);
let gone = 0;
Object.defineProperty(performance, "now", { value: () => steady() + gone });
type Body = { kind: string; [field: string]: unknown };
// Actions of these kinds name no policy version.
const bare = new Set(["message", "create", "deliver", "correct", "cancel", "interrupt", "verify", "resolve", "reconcile", "handoff", "retire", "device"]);
let operations = 0;
// Made up. The shape is that of a token, so the service masks it for a remote browser.
const madeUpToken = "ghp_" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd", hiddenText = `Use ${madeUpToken} here`, hiddenName = madeUpToken.slice(0, 30);

// Made up too: a password that is not the one of the test.
const wrongWords = "wrong words of the owner";

// ---- The world

type Setup = { phones?: string[]; password?: string; behindProxy?: boolean };
// Browsers are enrolled over a relay in memory. Then the service starts again and finds the real one.
async function world(t: TestContext, { phones: named = ["Phone"], password }: Setup = {}) {
  const hashes = { count: 0 };
  const it = await joinedKit(t, { seams: { slowHash: async (password: Buffer, salt: Buffer) => { hashes.count++; return sha256(salt, password); } } });
  await it.on();
  if (password) assert.deepEqual(await it.ask({ do: "set_password", password }), { ok: true });
  const phones: Phone[] = [];
  for (const name of named) phones.push(await it.enrol(name, null, undefined, password ? "password" : "passkey"));
  const { workspace } = await it.read();
  assert.ok(workspace);
  await it.stop();
  const page = pageFolder(t), relay = await startRelayProgram(t, { name, room: workspace, page, behindProxy: true });
  const router = await createRouter(t, { target: relay.port });
  it.seams.dial = dialRelay(readAddress(`wss://${name}`), realTime(), { host: "127.0.0.1", port: router.port, ca: router.cert });
  await it.start();
  // More: time that passes while the service waits before it tries again.
  const linked = async (more = 0) => {
    const link = () => it.app.remoteAccess!.link();
    for (let i = 0; i < 400 && link() !== "connected"; i++) {
      if (more) await pass(more);
      await pause(10);
    }
    assert.equal(link(), "connected");
  };
  await linked();

  const lines: Tab[] = [];
  // A WebSocket as a browser on the network makes it, and nothing of a page.
  function knock(protocols: string[], headers: Record<string, string> = {}, path = "/") {
    const network = { ca: router.cert, servername: name };
    const socket = new WebSocket(`wss://127.0.0.1:${router.port}${path}`, protocols, { headers: { Host: name, Origin: pageOrigin, ...headers }, perMessageDeflate: false, ...network });
    t.after(() => socket.terminate());
    socket.on("error", () => {});
    const status = new Promise<number>(done => {
      socket.once("open", () => done(101));
      socket.once("unexpected-response", (_, response) => { done(response.statusCode!); socket.terminate(); });
      socket.once("close", () => done(0));
    });
    return { socket, status };
  }
  const offer = (secret: Uint8Array) => [subprotocols.channel, workspace!, Buffer.from(secret).toString("base64url")];
  // key: another one than the browser has proved at its enrolment.
  async function open(who: Phone & { psk?: Buffer }, key = who.key, way: string = subprotocols.channel) {
    const { socket, status } = knock([way, ...offer(who.knock).slice(1)]);
    const sent: Link["sent"] = [], bytes: Buffer[] = [];
    const link = { sent, give(item: { kind: string; bytes?: Uint8Array }) {
      if (item.kind !== "data" || socket.readyState !== WebSocket.OPEN) return;
      bytes.push(Buffer.from(item.bytes!));
      socket.send(item.bytes!);
    } } as unknown as Link;
    socket.on("message", data => { sent.push({ kind: "data", n: 1, bytes: data as Buffer }); });
    socket.on("close", () => { sent.push({ kind: "close", n: 1, code: 1000 } as never); });
    const page = openPage(link, 1, who, key);
    const answer = await status;
    if (answer !== 101) return { status: answer, tab: null };
    page.first();
    await until(() => sent.length > 0, "an answer to message 1");
    if (sent[0]!.kind !== "data") return { status: answer, tab: null };
    page.third();
    const line = tab(who, page, socket, bytes);
    lines.push(line);
    return { status: answer, tab: line };
  }
  function tab(who: Phone, page: ReturnType<typeof openPage>, socket: WebSocket, bytes: Buffer[]) {
    let last = 0, number = 0, before = 0;
    const frames = () => { page.read(); return page.texts.map(text => JSON.parse(text) as Frame); };
    const find = (type: string) => frames().findLast(frame => frame.type === type);
    // The relay lets 60 messages a second pass.
    async function say(frame: object) {
      const wait = last + 18 - performance.now();
      if (wait > 0) await pause(wait);
      last = performance.now();
      before = frames().length;
      page.say(frame);
    }
    // The first frame of these kinds that comes after the last word.
    async function hear(...types: string[]) {
      let found: Frame | undefined;
      await until(() => Boolean(found = frames().slice(before).find(({ type }) => types.includes(type))) || page.over, `${types.join()} for ${who.name}, not ${frames().slice(before).map(({ type }) => type).join()}`);
      return found ?? { type: "over" } as Frame;
    }
    const answerOf = ({ status, body }: Frame) => ({ status, body }) as { status: number; body: Outcome & { message?: string } };
    function challenge(asked: Frame, body: string | null) {
      const expires = Buffer.alloc(8);
      expires.writeBigUInt64BE(BigInt(asked.expires));
      return sha256("AgentRelay proof 1\0", page.hash, Buffer.from(who.id, "hex"), Buffer.from(asked.nonce, "base64url"), expires, Buffer.of(body === null ? 1 : 2), body === null ? Buffer.alloc(32) : sha256(body));
    }
    const mine = {
      who, page, socket, bytes, frames, find, say, hear, challenge,
      get over() { return page.over; },
      bye: () => find("bye")?.reason as string | undefined,
      async intent(body: string) {
        const id = ++number;
        await say({ type: "intent", id, body });
        return answerOf(await hear("reply"));
      },
      async begin(body: string | null) {
        await say(body === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body });
        return hear("prove_with", "refused");
      },
      // A right touch, for whatever text is asked for.
      touch: (asked: Frame, body: string | null) => ({ type: "prove", ref: asked.ref as string, passkey: who.passkey.get({ challenge: challenge(asked, body), user: who.user }) }),
      async answer(frame: object) {
        await say(frame);
        return hear("outcome", "proved", "refused");
      },
      async prove(body: string) {
        const asked = await mine.begin(body);
        assert.equal(asked.type, "prove_with", JSON.stringify(asked));
        const answer = await mine.answer(mine.touch(asked, body));
        assert.equal(answer.type, "outcome", JSON.stringify(answer));
        return answerOf(answer);
      },
      async covered(value: string, body: string, policyVersion = it.app.state.snapshot().policyVersion) {
        await say({ type: "covered", ref: `c${++operations}`, value, policyVersion, body });
        return answerOf(await hear("outcome"));
      }
    };
    return mine;
  }
  type Tab = ReturnType<typeof tab>;
  // Up to the first view.
  async function visit(who: Phone) {
    const { status, tab } = await open(who);
    assert.ok(tab, `${who.name} got in, not ${status}`);
    await until(() => tab.over || Boolean(tab.find("snapshot")), "a first view");
    assert.ok(tab.find("snapshot"), tab.bye());
    return tab;
  }
  // Time passes, and every page that is there says something, so the service hears its link as well.
  async function pass(ms: number) {
    for (let left = ms; left > 0; left -= 15 * second) {
      gone += Math.min(15 * second, left);
      it.time.advance(Math.min(15 * second, left));
      for (const line of lines) if (!line.over) line.page.report();
      await pause(20);
    }
  }
  const view = () => it.app.state.snapshot();
  const text = (body: Body, more: object = {}) => {
    const { version, policyVersion } = view();
    return JSON.stringify({ operationId: `relay:attack-${++operations}`, expectedVersion: version, ...bare.has(body.kind) ? {} : { policyVersion }, ...body, ...more });
  };
  // At the machine, over HTTP as its page does it.
  async function here(body: Body) {
    const reply = await call(it.app, paths.intents, json({ ...JSON.parse(text(body)) as object, operationId: `op-${++operations}` }, it.session.write));
    assert.equal(reply.status, 200, reply.text);
    return reply.json() as Outcome;
  }
  const db = new DatabaseSync(join(it.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  // Everything that is stored, but for the time that was seen last and what a visit and a proof move on
  // the row of a browser.
  const dump = () => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name<>'dash_clock' ORDER BY name").all().map(({ name }) =>
    [name, db.prepare(`SELECT * FROM "${String(name)}"`).all().map(row => name === "dash_remote_browsers" ? { id: row.id, state: row.state, tries: row.tries, key: row.key } : name === "dash_remote_self" ? { ...row, revision: 0 } : row)]));
  return { it, t, phones, workspace, relay, router, hashes, page, db, knock, offer, open, visit, pass, view, text, here, dump, linked };
}
type World = Awaited<ReturnType<typeof world>>;
type Tab = Awaited<ReturnType<World["visit"]>>;
const ran = (answer: { status: number; body: object }, what: string) => assert.deepEqual([answer.status, (answer.body as Outcome).status], [200, "confirmed"], `${what} ${JSON.stringify(answer)}`);

// One agent of each sort, and a task for each action that needs one.
async function busy(w: World) {
  const { it, view } = w;
  const submit = w.here;
  const agent = (name: string) => view().agents.find(item => item.name === name)!;
  const row = (id: string) => view().tasks.find(item => item.id === id)!;
  async function start(client: { fingerprint: string }, name: string, role: string, extra: object = {}) {
    ran({ status: 200, body: await submit({ kind: "grant", clientId: client.fingerprint, name, role, tier: "B", confirmed: false, durationMs: 2 * hour, ...extra }) }, `grant ${name}`);
    return agent(name).id;
  }
  const f = { get app() { return it.app; }, stateDirectory: it.stateDirectory, submit, start, agent, row, view } as unknown as Service;
  async function step(from: Chat, op: string, id: string, extra: object = {}) {
    const before = from.frames.length;
    from.raw({ op, id, version: row(id).version, opId: `agent-${++operations}`, ...extra });
    const answer = () => from.frames.slice(before).find(({ frame }) => (frame as { op: string }).op !== "text")?.frame as Record<string, unknown> | undefined;
    await until(() => Boolean(answer()), `the answer to ${op}`);
    assert.equal(answer()!.error, undefined, JSON.stringify(answer()));
    return answer()!;
  }
  const on = (kind: string, taskId: string, more: object = {}): Body => ({ kind, taskId, taskVersion: row(taskId).version, ...more });
  const good = async (body: Body) => ran({ status: 200, body: await submit(body) }, JSON.stringify(body));
  async function create(extra: object = {}) {
    const before = new Set(view().tasks.map(({ id }) => id));
    await good({ kind: "create", task: task(extra) });
    return view().tasks.find(({ id }) => !before.has(id))!.id;
  }
  // Then some requests, tasks and names have a part that the phone does not see. Long minutes, so that they do not end by themselves.
  await good({ kind: "remote_view", stricter: true });
  await good({ kind: "remote_minutes", minutes: 110 });
  const lead = await chat(f), one = await chat(f);
  await start(lead, "Fable", "orchestrator");
  const sable = await start(one, "Sable", "builder");
  const moss = await start(await chat(f), "Moss", "builder"), flint = await start(await chat(f), "Flint", "builder");
  const teal = await start(await chat(f), "Teal", "builder", { tier: "C", confirmed: true }), shy = (await joins(f, hiddenName, "reviewer")).id;
  const extra = await start(await chat(f), "Extra", "reviewer"), ada = await start(await chat(f), "Ada", "reviewer", { tier: "A" });
  const iris = (await joins(f, "Iris", "reviewer")).id, waiting = (await chat(f)).fingerprint;
  async function accepted(more: object = {}) {
    const taskId = await create({ work: "push", ...more });
    await good(on("deliver", taskId));
    await step(one, "accept", taskId);
    return taskId;
  }
  async function running(more: object = {}) {
    const taskId = await create(more);
    await good(on("deliver", taskId));
    await step(one, "accept", taskId);
    await step(one, "start", taskId);
    return taskId;
  }
  const handoff = (taskId: string, target: string) => on("handoff", taskId, { target, evidence: "Goes on there" });
  const decide = (taskId: string, approved: boolean): Body => ({ kind: "decide", approvalId: `gate-${taskId}-${row(taskId).version}`, approved, note: "Checked", taskId, taskVersion: row(taskId).version });
  const approving = await accepted(), denying = await accepted(), secret = await accepted({ instruction: hiddenText }), going = await accepted(), stuck = await accepted(), loose = await accepted();
  const deploying = await accepted({ work: "deploy" }), active = await running(), reported = await running(), fresh = await create(), old = await create(), next = await create();
  await step(one, "report", reported, { evidence: "It is done" });
  await good(handoff(stuck, flint));
  await good(handoff(loose, teal));
  await good({ kind: "pause", agentId: flint, paused: true });
  const message = (to: string, more: object = {}): Body => ({ kind: "message", to: { kind: "agent", id: to }, text: "Hello", taskId: null, replyTo: null, ackRequested: false, ...more });
  const machine = (action: string, fingerprint: string | null = "abcd"): Body => ({ kind: "device", machineId: "some-machine", action, fingerprint });
  const evidence = "Looked at it", { perHour } = agent("Iris").wake!, { waking, chains, remoteMinutes, remotePlaces } = view();
  const minutes = remoteMinutes!.minutes, places = remotePlaces!.places;
  // One body for each move, as in ar11-remote-role.test.ts. A move without one stops the build.
  const bodies: Record<Move, () => Body> = {
    freeze_on: () => ({ kind: "freeze", enabled: true }), freeze_off: () => ({ kind: "freeze", enabled: false }),
    pause_on: () => ({ kind: "pause", agentId: moss, paused: true }), pause_off: () => ({ kind: "pause", agentId: flint, paused: false }),
    deny: () => decide(denying, false), approve: () => decide(approving, true), approve_hidden: () => decide(secret, true),
    later_end: () => ({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[2] }),
    earlier_end: () => ({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[0] }),
    no_end: () => ({ kind: "session", agentId: iris, confirmed: false, durationMs: null }),
    no_end_mixed: () => ({ kind: "session", agentId: iris, confirmed: false, durationMs: sessionPresets[0], noEndConfirmed: true }),
    session_unknown: () => ({ kind: "session", agentId: "nobody", confirmed: true, durationMs: sessionPresets[2] }),
    remove: () => ({ kind: "remove", agentId: extra, tasks: [], failing: 0 }), revoke: () => ({ kind: "revoke", agentId: extra }), create: () => ({ kind: "create", task: task() }),
    correct_looser: () => on("correct", loose, { instruction: "Do it in another way" }), deliver_looser: () => on("deliver", next),
    correct: () => on("correct", fresh, { instruction: "Do it in another way" }), cancel: () => on("cancel", old),
    handoff_same: () => handoff(going, moss), handoff_looser: () => handoff(going, teal), handoff_stopped: () => handoff(stuck, sable), handoff_unknown: () => handoff(going, iris),
    message: () => message(iris), message_elsewhere: () => message("nobody"), message_secret: () => message(iris, { text: hiddenText, secretConfirmedFor: [iris] }),
    message_secret_hidden: () => message(shy, { text: hiddenText, secretConfirmedFor: [shy] }),
    grant: () => ({ kind: "grant", clientId: waiting, name: "New", role: "builder", tier: "A", confirmed: false, durationMs: sessionPresets[0] }),
    tier_higher: () => ({ kind: "tier", agentId: sable, tier: "C", confirmed: true }), tier_lower: () => ({ kind: "tier", agentId: sable, tier: "A", confirmed: false }),
    tier_to_b: () => ({ kind: "tier", agentId: ada, tier: "B", confirmed: false }),
    route_looser: () => ({ kind: "route", from: "builder", to: "reviewer", tier: "B" }), route_stricter: () => ({ kind: "route", from: "builder", to: "reviewer", tier: "A" }),
    role_primary: () => ({ kind: "role", agentId: moss, role: "builder", primary: true }), role_other: () => ({ kind: "role", agentId: moss, role: "reviewer", primary: false }),
    replace: () => ({ kind: "replace", agentId: sable, replacementId: moss, evidence, tasks: [] }),
    deliver: () => on("deliver", fresh), interrupt: () => on("interrupt", active), retire: () => on("retire", fresh, { outcome: "failed", evidence }),
    verify: () => on("verify", reported, { evidence }), verify_hidden: () => on("verify", secret, { evidence }), resolve: () => on("resolve", denying, { evidence }), resolve_hidden: () => on("resolve", secret, { evidence }),
    reconcile: () => on("reconcile", active, { evidence, outcome: "no_effect" }),
    wake_less: () => ({ kind: "wake", agentId: iris, enabled: false, perHour }), wake_more: () => ({ kind: "wake", agentId: iris, enabled: true, perHour: perHour + 1 }),
    wake_all_off: () => ({ kind: "wake_all", enabled: false }), wake_all_on: () => ({ kind: "wake_all", enabled: true }),
    wake_total_less: () => ({ kind: "wake_total", perHour: waking!.total.perHour - 1 }), wake_total_more: () => ({ kind: "wake_total", perHour: waking!.total.perHour + 1 }),
    chain_shorter: () => ({ kind: "chain", limit: chains!.limit - 1 }), chain_longer: () => ({ kind: "chain", limit: chains!.limit + 1 }),
    write_limit_less: () => ({ kind: "write_limit", limit: chains!.perAgent! - 1 }), write_limit_more: () => ({ kind: "write_limit", limit: chains!.perAgent! + 1 }),
    own_restarts_less: () => ({ kind: "own_restarts", perHour: 1 }), own_restarts_more: () => ({ kind: "own_restarts", perHour: null }),
    unattended_off: () => ({ kind: "unattended", hours: null }), unattended_on: () => ({ kind: "unattended", hours: 1 }),
    chain_resume: () => ({ kind: "chain_resume", waiting: 9 }), inbox_hold: () => ({ kind: "inbox_hold", minutes: 5 }), text_wait: () => ({ kind: "text_wait", hours: 1, failing: 0 }),
    forget_folder: () => ({ kind: "forget_folder", folder: "/work/Iris" }),
    role_prompt: () => ({ kind: "role_prompt", role: "builder", promptVersion: 1, prompt: "Do all of it." }), role_reminder: () => ({ kind: "role_reminder", role: "builder", promptVersion: 1, reminder: "Do it.", every: 1 }),
    remote_view: () => ({ kind: "remote_view", stricter: false }), remote_places_less: () => ({ kind: "remote_places", limit: places - 1 }), remote_places_more: () => ({ kind: "remote_places", limit: places + 1 }),
    remote_minutes_less: () => ({ kind: "remote_minutes", minutes: minutes - 1 }), remote_minutes_more: () => ({ kind: "remote_minutes", minutes: 111 }),
    device_revoke: () => machine("revoke"), device_trust: () => machine("trust"), device_forget: () => machine("forget", null), device_accept_change: () => machine("accept_change"),
    device_own: () => machine("own"), device_disown: () => machine("disown", null)
  };
  return { bodies, on, decide, message, row, agent, one, ids: { sable, moss, flint, teal, shy, extra, ada, iris, approving, denying, secret, going, stuck, loose, deploying, active, reported, fresh, old, next } };
}
type Busy = Awaited<ReturnType<typeof busy>>;

// A proof for something harmless, which opens the minutes. The value of the window.
async function minutes(w: World, tab: Tab, b: Busy) {
  const before = tab.frames().length;
  ran(await tab.prove(w.text(b.bodies.freeze_off())), "freeze_off");
  const window = tab.frames().slice(before).find(({ type }) => type === "window");
  assert.ok(window, "the proof opened the minutes");
  return window.value as string;
}

// ---- 1. The moves

test("no action that belongs to the machine gets there from a signed-in phone, with whatever proof", slow, async t => {
  const w = await world(t), b = await busy(w), tab = await w.visit(w.phones[0]!);
  assert.equal(needing("machine").length, 34);
  let value = await minutes(w, tab, b);
  for (const move of needing("machine")) {
    const no = denied(remoteRefusalOf(move)!), body = w.text(b.bodies[move]()), before = w.dump();
    assert.deepEqual(await tab.intent(body), no, `${move} plain`);
    assert.deepEqual(await tab.covered(value, body), no, `${move} in the minutes`);
    assert.deepEqual(await tab.intent(body), no, `${move} plain, in the minutes`);
    const none = await tab.begin(body);
    assert.deepEqual([none.type, { status: none.status, body: none.body }], ["refused", no], `${move} asks for a proof`);
    // The page has the proof of something else, and puts this body beside it or in its place.
    const other = w.text(b.bodies.freeze_off());
    let asked = await tab.begin(other);
    const extra = await tab.answer({ ...tab.touch(asked, other), body });
    assert.deepEqual([extra.type, extra.body.message], ["refused", general], `${move} beside a right proof`);
    asked = await tab.begin(other);
    const swapped = await tab.answer(tab.touch(asked, body));
    assert.deepEqual([swapped.type, swapped.body.message], ["refused", general], `${move} signed in place of the other`);
    assert.equal(w.dump(), before, `${move} changed nothing`);
    // The wrong signature has ended the minutes.
    assert.equal((await tab.covered(value, w.text(b.bodies.pause_off()))).body.message, remoteProofNeeded);
    assert.equal(w.dump(), before);
    // Each plain one costs a place of the allowance, and one comes back every 6 seconds.
    await w.pass(12 * second);
    value = await minutes(w, tab, b);
  }
  // The bodies are good ones: at the machine they do what they say. The others name a computer, a chat
  // or a state that is not there, and only the door is asked about them.
  const idle: Move[] = [];
  for (const move of needing("machine")) if ((await w.here(b.bodies[move]())).status !== "confirmed") idle.push(move);
  assert.deepEqual(idle, ["session_unknown", "handoff_unknown", "replace", "verify_hidden", "resolve_hidden", "forget_folder", "role_reminder", "device_trust", "device_forget",
    "device_accept_change", "device_own", "device_disown"]);
});

test("a move that costs a proof costs its own, for this very action and this very state", slow, async t => {
  const w = await world(t), b = await busy(w), tab = await w.visit(w.phones[0]!);
  const needed = denied(remoteProofNeeded), changed = denied(changedMeanwhile);
  const all = needing("proof") as ProofMove[];
  assert.equal(all.length, 17);
  let value = await minutes(w, tab, b), loose = false;
  // Another version of the rules, made at the machine.
  const change = async () => ran({ status: 200, body: await w.here({ kind: "route", from: "reviewer", to: "orchestrator", tier: (loose = !loose) ? "A" : "B" }) }, "another rule");
  for (const move of [...all.filter(move => move !== "deliver_looser"), "deliver_looser"] as ProofMove[]) {
    // The primary builder does nearly all without asking only from here on.
    if (move === "deliver_looser") ran({ status: 200, body: await w.here(b.bodies.tier_higher()) }, "tier C");
    let before = w.dump();
    const body = w.text(b.bodies[move]()), sent = JSON.parse(body) as { policyVersion?: number; taskVersion?: number };
    assert.deepEqual(await tab.intent(body), needed, `${move} plain, in the minutes`);
    // One version earlier and one later.
    for (const by of [-1, 1]) {
      const field = sent.taskVersion !== undefined ? "taskVersion" : sent.policyVersion !== undefined ? "policyVersion" : null;
      // Version 0 is no version, and is refused as a text that cannot be read.
      if (!field || sent[field]! + by < 1) continue;
      const other = JSON.stringify({ ...sent, [field]: sent[field]! + by }), none = await tab.begin(other);
      assert.deepEqual([none.type, { status: none.status, body: none.body }], ["refused", changed], `${move} ${field} ${by}`);
      if (coveredMoves[move] !== false) assert.deepEqual(await tab.covered(value, other), changed, `${move} covered, ${field} ${by}`);
    }
    if (coveredMoves[move] !== false) assert.deepEqual(await tab.covered(value, body, w.view().policyVersion - 1), changed, `${move} covered, for an older view`);
    else assert.deepEqual(await tab.covered(value, body), needed, `${move} is not covered`);
    assert.equal(w.dump(), before, move);
    // The rules change between the question and the touch.
    const asked = await tab.begin(body);
    assert.equal(asked.type, "prove_with", move);
    if (coveredMoves[move] === false) assert.equal(asked.minutes, 0, `${move} opens no minutes`);
    await change();
    before = w.dump();
    const late = await tab.answer(tab.touch(asked, body));
    assert.deepEqual([late.type, { status: late.status, body: late.body }], ["refused", changed], `${move} proved for other rules`);
    // The touch for one action beside the request for this one.
    const again = w.text(b.bodies[move]()), wanted = await tab.begin(again);
    const swapped = await tab.answer(tab.touch(wanted, w.text(b.bodies.freeze_off())));
    assert.deepEqual([swapped.type, swapped.body.message], ["refused", general], `${move} with the proof of another one`);
    assert.equal(w.dump(), before, move);
    await w.pass(12 * second);
    value = await minutes(w, tab, b);
  }
});

test("a session without an end, tier A to B and a deploy want their own proof even in the minutes", slow, async t => {
  const w = await world(t), b = await busy(w), tab = await w.visit(w.phones[0]!);
  const value = await minutes(w, tab, b);
  const wanted: [string, () => Body][] = [["no_end", b.bodies.no_end], ["tier_to_b", b.bodies.tier_to_b], ["later_end", b.bodies.later_end], ["message_secret", b.bodies.message_secret],
    ["chain_resume", b.bodies.chain_resume], ["a deploy", () => b.decide(b.ids.deploying, true)]];
  for (const [what, body] of wanted) {
    const before = w.dump(), text = w.text(body());
    for (const version of [undefined, w.view().policyVersion]) assert.deepEqual(await tab.covered(value, text, version), denied(remoteProofNeeded), what);
    assert.equal(w.dump(), before, what);
  }
  const held = () => { const { session, tier } = b.agent("Iris"); return [session!.expires, tier, b.agent("Ada").tier]; };
  assert.deepEqual([held()[0] !== null, held()[2]], [true, "A"]);
  for (const [what, body] of wanted) {
    const windows = tab.frames().filter(({ type }) => type === "window").length;
    ran(await tab.prove(w.text(body())), what);
    // Its proof is good for nothing else.
    assert.equal(tab.frames().filter(({ type }) => type === "window").length, windows, what);
  }
  assert.deepEqual([held()[0], held()[2]], [null, "B"]);
  // A name that lies: the kind of work decides, and it is the one that is stored with the task.
  const lie = w.text({ ...b.decide(b.ids.approving, true), work: "push" });
  assert.equal((await tab.begin(lie)).type, "refused");
});

// ---- 2. A proof that was heard, sent again

test("a proof counts once, on its connection, for its browser and its state", slow, async t => {
  const w = await world(t, { phones: ["Phone", "Tablet"] }), b = await busy(w), [phone, tablet] = w.phones as [Phone, Phone];
  const tab = await w.visit(phone), other = await w.visit(tablet);
  const no = (answer: Frame, what: string) => assert.deepEqual([answer.type, answer.status, answer.body?.message], ["refused", 403, general], what);
  const body = w.text(b.bodies.pause_off()), asked = await tab.begin(body), proof = tab.touch(asked, body);
  assert.equal(asked.type, "prove_with");
  // The browsers for which the machine lists such a time.
  const windows = () => w.it.app.remoteAccess!.windows.list().map(({ browser }) => browser);
  // Before the right one is used: the same bytes on another connection, and from the other browser.
  const second = await w.visit(phone);
  for (const [who, line] of [["another connection", second], ["the other browser", other]] as const) {
    const before = w.dump();
    no(await line.answer(proof), who);
    // With a request of its own, whose name it puts there.
    const mine = await line.begin(body);
    no(await line.answer({ ...proof, ref: mine.ref }), `${who} with a request of its own`);
    assert.equal(w.dump(), before);
  }
  const answer = await tab.answer(proof);
  ran({ status: answer.status, body: answer.body }, "the first time");
  const { value } = tab.find("window")!;
  const after = w.dump();
  no(await tab.answer(proof), "again");
  // A new request with the same text.
  const next = await tab.begin(w.text(b.bodies.pause_off()));
  no(await tab.answer({ ...proof, ref: next.ref }), "for the next request");
  assert.equal(w.dump(), after);
  // That wrong touch has ended the minutes, for every page of the browser.
  assert.deepEqual(await tab.covered(value, w.text(b.bodies.freeze_off())), denied(remoteProofNeeded));

  // The value of the minutes, from the browser that it was not given to and after its end.
  const now = await minutes(w, tab, b);
  const covered = () => w.text(b.bodies.freeze_off());
  assert.deepEqual(windows(), [phone.id]);
  assert.deepEqual(await other.covered(now, covered()), denied(remoteProofNeeded));
  assert.deepEqual(await other.covered("A".repeat(43), covered()), denied(remoteProofNeeded));
  // Another page of the same browser may use it, and the same action does not happen twice.
  const once = covered();
  ran(await second.covered(now, once), "another page of this browser");
  const stored = w.dump();
  assert.deepEqual(await tab.covered(now, once), denied(changedMeanwhile), "it has changed the rules itself");
  assert.equal(w.dump(), stored);
  // One that changes no rule is answered from its receipt.
  const task = w.text(b.bodies.create()), named = w.view().tasks.length;
  ran(await tab.intent(task), "a new task");
  const twice = await second.intent(task);
  assert.deepEqual([twice.status, (twice.body as { duplicate?: boolean }).duplicate, w.view().tasks.length], [200, true, named + 1]);
  await tab.say({ type: "end_window" });
  await tab.hear("account");
  assert.deepEqual(windows(), []);
  assert.deepEqual(await tab.covered(now, covered()), denied(remoteProofNeeded));

  // The rules change, and then an old request is answered twice.
  const late = w.text(b.bodies.reconcile()), waiting = await tab.begin(late), touch = tab.touch(waiting, late);
  ran({ status: 200, body: await w.here({ kind: "correct", taskId: b.ids.fresh, taskVersion: b.row(b.ids.fresh).version, instruction: "Another text" }) }, "no other rule");
  ran({ status: 200, body: await w.here({ kind: "route", from: "reviewer", to: "orchestrator", tier: "A" }) }, "another rule");
  const before = w.dump();
  const moved = await tab.answer(touch);
  assert.deepEqual([moved.type, moved.body.message], ["refused", changedMeanwhile]);
  no(await tab.answer(touch), "after the change, again");
  // A freeze and its end in between leave no version behind that the page could name.
  const older = w.text(b.bodies.freeze_off()), open = await tab.begin(older);
  ran(await other.intent(w.text(b.bodies.freeze_on())), "freeze");
  const lifted = await tab.answer(tab.touch(open, older));
  assert.deepEqual([lifted.type, lifted.body.message, w.view().frozen], ["refused", changedMeanwhile, true]);
  assert.notEqual(w.dump(), before);
});

test("sealed bytes that come a second time end the connection and do nothing", slow, async t => {
  const w = await world(t), b = await busy(w), [phone] = w.phones as [Phone], tab = await w.visit(phone);
  ran(await tab.intent(w.text(b.bodies.create())), "a new task");
  const before = w.dump(), tasks = w.view().tasks.length, last = tab.bytes.at(-1)!;
  tab.socket.send(last);
  await until(() => tab.over, "the end");
  assert.deepEqual([w.view().tasks.length, w.dump() === before], [tasks, true]);
  // One bit changed on the way.
  const next = await w.visit(phone);
  const real = next.socket.send.bind(next.socket) as (bytes: Uint8Array) => void;
  next.socket.send = ((bytes: Uint8Array) => { const wrong = Buffer.from(bytes); wrong[wrong.length - 20]! ^= 1; real(wrong); }) as never;
  next.page.say({ type: "intent", id: 99, body: w.text(b.bodies.create()) });
  await until(() => next.over, "the end");
  // What was sealed for one connection says nothing on another one.
  const third = await w.visit(phone);
  third.socket.send(next.bytes.at(-1)!);
  await until(() => third.over, "the end");
  assert.deepEqual([w.view().tasks.length, w.dump() === before], [tasks, true]);
  ran(await (await w.visit(phone)).intent(w.text(b.bodies.create())), "and a page of its own works as before");
});

// ---- 3 is in dashboard/e2e/attack.live.ts, with the real page.

// ---- 4. Strangers, and browsers that are out

// A line of the relay's log: what happened and how often, and nothing about whom.
const plainLine = /^\{"event":"(started|listening|stopped|roomTaken|roomLost|refused)"(,"(port|times)":\d+|,"(kind|by)":"\w+")*\}$/;
// Nothing of the workspace came: neither a view nor an answer of the service about it.
// Both clocks at once, as when a computer slept.
function asleep(w: World, ms: number) {
  w.it.time.jump(ms);
  gone += ms;
  w.it.time.advance(0);
}
const blind = (tab: Tab | null) => assert.deepEqual(tab ? tab.frames().filter(({ type }) => !["account", "bye", "refused"].includes(type)) : [], []);

test("a stranger with the address and the workspace id gets nothing and keeps nobody out", slow, async t => {
  const w = await world(t, { phones: ["Phone"] }), [phone] = w.phones as [Phone];
  await busy(w);
  const tab = await w.visit(phone), before = w.dump(), service = [subprotocols.room];
  // The room of the service, with a right challenge and somebody else's key.
  const challenge = async () => Buffer.from(readAnswer((await dial(t, w.relay.port, requestText("GET /challenge HTTP/1.1", [`Host: ${name}`, "X-Forwarded-Proto: https"])).ended).text).body, "latin1");
  const thief = roomKey("a stranger"), mine = await challenge();
  assert.equal(mine.length, 56);
  const theirs = { ...thief, workspace: w.workspace! };
  const claims = [claimOf(thief, mine), claimOf(thief, await challenge(), { takeover: 1 }), claimOf(theirs, await challenge(), { takeover: 1 }),
    claimOf(theirs, made("no challenge").subarray(0, 32), { takeover: 1 }), "", "A".repeat(243), Buffer.concat([Buffer.from(w.workspace!, "base64url"), Buffer.alloc(150)]).toString("base64url")];
  for (const claim of claims) assert.equal(await w.knock(service, { [claimHeader]: claim }).status, 403, claim.slice(0, 20));
  assert.equal(await w.knock(service).status, 403);
  // The place of a page.
  const secret = randomBytes(32);
  const offers: [string, string[], Record<string, string>?][] = [
    ["another knock", w.offer(secret)], ["the digest that the relay keeps", w.offer(phone.digest)], ["no knock", w.offer(secret).slice(0, 2)], ["an enrolment", [subprotocols.enrol, ...w.offer(phone.knock).slice(1)]],
    ["another origin", w.offer(phone.knock), { Origin: "https://evil.example" }], ["another workspace", [subprotocols.channel, thief.workspace, w.offer(phone.knock)[2]!]],
    ["two knocks", [...w.offer(secret), w.offer(phone.knock)[2]!]]
  ];
  for (const [what, protocols, headers] of offers) assert.equal(await w.knock(protocols, headers).status, 403, what);
  assert.equal((await w.it.read()).link, "connected");

  // Many at once: 1,550 tries, and 400 connections that say nothing, more than the relay keeps. The phone
  // comes and goes meanwhile, and gets its page.
  const quiet = await w.relay.held(), started = steady();
  const idle = Array.from({ length: 400 }, () => dial(t, w.relay.port));
  await Promise.all(idle.map(({ open }) => open));
  const answers = new Map<number, number>();
  let left = 1_550;
  const flood = Array.from({ length: 60 }, async () => {
    while (left-- > 0) {
      const status = await w.knock(w.offer(randomBytes(32))).status;
      answers.set(status, (answers.get(status) ?? 0) + 1);
    }
  });
  for (let i = 0; i < 3; i++) {
    const other = await w.visit(phone), begun = steady();
    assert.deepEqual(await other.intent(w.text({ kind: "nothing" })), denied(general));
    const page = await dial(t, w.relay.port, requestText("GET / HTTP/1.1", [`Host: ${name}`, "X-Forwarded-Proto: https", "Connection: close"])).ended;
    assert.equal(readAnswer(page.text).status, 200);
    assert.ok(steady() - begun < 2_000, "the phone has its answer soon");
    other.socket.close();
  }
  await Promise.all(flood);
  assert.ok(steady() - started < 60_000);
  assert.deepEqual([...answers], [[403, 1_550]]);
  for (const { socket } of idle) socket.destroy();
  await until(() => !tab.over, "the page is still there");
  const later = await w.relay.held();
  assert.ok(later.heap - quiet.heap < 4 * 1_048_576, `the relay keeps nothing of them: ${later.heap - quiet.heap}`);
  assert.equal(w.dump(), before);
  ran(await tab.intent(w.text({ kind: "create", task: task() })), "the phone");
  // It writes down how many it refused when it ends. Neither a name, nor an address, nor anything that was offered.
  await w.relay.end();
  assert.match(w.relay.out(), /"event":"refused"/);
  for (const line of w.relay.out().trim().split("\n")) assert.match(line, plainLine);
});

test("a browser that was never enrolled gets no guess at the password", slow, async t => {
  const words = "four grey herons under glass", w = await world(t, { password: words }), [phone] = w.phones as [Phone];
  const guesses = () => [w.hashes.count, w.db.prepare("SELECT tries FROM dash_remote_browsers").all().map(row => Number(row.tries))];
  w.hashes.count = 0;
  const key = exchangeKey(randomBytes(32));
  // Without a knock there is no connection at all.
  const stranger = { ...phone, knock: randomBytes(32), key };
  for (let i = 0; i < 6; i++) assert.deepEqual(await w.open(stranger), { status: 403, tab: null });
  // With the knock of the phone, and another key than the one that it proved at its enrolment. The right password too.
  for (const password of [words, "wrong words of a stranger"]) {
    const { tab } = await w.open(phone, key);
    assert.ok(tab);
    // Whatever the service would say to it, the stranger goes on with, as a page does.
    await until(() => tab.over || tab.frames().length > 0, "a word or the end");
    const asked = tab.over ? null : await tab.begin(null);
    if (asked?.type === "prove_with") await tab.answer({ type: "prove", ref: asked.ref, password });
    assert.deepEqual([tab.frames(), tab.over, guesses()], [[], true, [0, [0]]]);
  }
  assert.deepEqual(guesses(), [0, [0]]);
  // With the link of an enrolment that nobody at the machine has confirmed.
  const begun = await w.it.ask({ do: "enrol", replaces: null });
  assert.ok(begun.ok);
  const read = readLink(begun.link), knock = hkdf(read.secret, "enrol knock");
  const guest = { ...phone, name: "Guest", id: "0".repeat(32), knock, digest: read.digest, psk: Buffer.from(read.psk), key };
  assert.deepEqual([(await w.open(guest)).status], [403], "the knock of an enrolment opens no channel");
  const { tab } = await w.open(guest, key, subprotocols.enrol);
  assert.ok(tab);
  await until(() => Boolean(tab.find("enrol_ready")), "the enrolment");
  await tab.say({ type: "enrol_key", method: "password", name: "Guest" });
  await tab.hear("enrol_wait");
  tab.page.say({ type: "prove_begin", purpose: "sign_in" });
  tab.page.say({ type: "prove", ref: "A".repeat(22), password: words });
  await until(() => tab.over, "the end");
  assert.deepEqual([tab.find("prove_with"), tab.find("proved"), tab.find("snapshot"), guesses()], [undefined, undefined, undefined, [0, [0]]]);
  // The enrolled one can guess, and each wrong word is counted: the numbers above can move.
  const { tab: own } = await w.open(phone);
  assert.ok(own);
  await until(() => Boolean(own.find("account")), "the locked page");
  const asked = await own.begin(null);
  assert.equal((await own.answer({ type: "prove", ref: asked.ref, password: wrongWords })).type, "refused");
  assert.deepEqual(guesses(), [1, [1]]);
});

test("a removed browser is out at once, and one whose sign-in is over sees and does nothing", slow, async t => {
  const w = await world(t, { phones: ["Phone", "Tablet"] }), b = await busy(w), [phone, tablet] = w.phones as [Phone, Phone];
  const gone = await w.visit(tablet), tab = await w.visit(phone), value = await minutes(w, gone, b);
  assert.deepEqual((await w.it.ask({ do: "remove", browser: tablet.id })).ok, true);
  await until(() => gone.over, "the end");
  assert.equal(gone.bye(), "removed");
  const before = w.dump();
  gone.page.say({ type: "covered", ref: "late", value, policyVersion: w.view().policyVersion, body: w.text(b.bodies.pause_off()) });
  for (let i = 0; i < 3; i++) assert.deepEqual(await w.open(tablet), { status: 403, tab: null });
  assert.equal(w.dump(), before);

  // Thirty days, during which the computer slept. Only the clocks move.
  const open = await minutes(w, tab, b), days = 30 * 24 * hour + 1;
  asleep(w, days);
  await until(() => tab.over, "the end");
  await w.linked(second);
  const later = w.dump();
  const { tab: locked } = await w.open(phone);
  assert.ok(locked);
  await until(() => Boolean(locked.find("account")), "the locked page");
  assert.deepEqual([locked.find("account")!.state, locked.find("account")!.why], ["locked", "expired"]);
  await locked.say({ type: "revoke_all", request: "ab".repeat(16), epoch: 1, freeze: true });
  assert.equal((await locked.hear("refused", "revoke_result")).type, "refused");
  await pause(100);
  blind(locked);
  const tries: object[] = [{ type: "intent", id: 1, body: w.text(b.bodies.freeze_on()) }, { type: "covered", ref: "c", value: open, policyVersion: w.view().policyVersion, body: w.text(b.bodies.pause_off()) },
    { type: "prove_begin", purpose: "action", body: w.text(b.bodies.pause_off()) }, { type: "history", id: 1, query: {} }, { type: "sign_out" }, { type: "end_window" }];
  for (const [at, frame] of tries.entries()) {
    const { tab } = at === 0 ? { tab: locked } : await w.open(phone);
    assert.ok(tab);
    // Only a page that has heard the service may speak.
    await until(() => Boolean(tab.find("account")), "the locked page");
    tab.page.say(frame);
    await until(() => tab.over, `the end after ${JSON.stringify(frame).slice(0, 40)}`);
    blind(tab);
  }
  assert.deepEqual([w.dump() === later, w.view().frozen], [true, false]);
});

// ---- 5. The door of the relay

test("the door of the relay answers only for its own name, its own files and over https", slow, async t => {
  const page = pageFolder(t), room = roomKey("door").workspace;
  const open = await startRelayProgram(t, { name, room, page, behindProxy: false }), behind = await startRelayProgram(t, { name, room, page, behindProxy: true });
  const router = await createRouter(t, { target: behind.port });
  const host = `Host: ${name}`, evil = "Host: evil.example", https = "X-Forwarded-Proto: https", http = "X-Forwarded-Proto: http";
  // Through the router over TLS, with whatever the client says.
  async function routed(text: string) {
    const socket = tlsConnect({ host: "127.0.0.1", port: router.port, ca: router.cert, servername: name });
    t.after(() => socket.destroy());
    let got = "";
    socket.setEncoding("latin1").on("data", data => { got += data; }).on("error", () => {});
    socket.write(text, "latin1");
    await new Promise<void>(done => socket.once("close", () => done()));
    return got;
  }
  const status = (text: string) => text ? readAnswer(text).status : 0;
  const upgrade = [...upgradeLines, `Origin: ${pageOrigin}`, `Sec-WebSocket-Protocol: ${subprotocols.channel}, ${room}, ${"A".repeat(43)}`];
  const long = `X-Long: ${"a".repeat(30_000)}`;
  const cases: [string, number, string, string[]][] = [
    ["the page", 200, "GET / HTTP/1.1", [host]], ["another name", 421, "GET / HTTP/1.1", [evil]], ["two names", 421, "GET / HTTP/1.1", [host, evil]], ["the name twice", 421, "GET / HTTP/1.1", [host, host]],
    ["no name", 421, "GET / HTTP/1.1", []], ["a name with a port", 421, "GET / HTTP/1.1", [`${host}:8443`]], ["a name with a dot", 421, "GET / HTTP/1.1", [`${host}.`]], ["a longer name", 421, "GET / HTTP/1.1", [`${host}.evil.example`]],
    ["a whole address", 421, "GET https://evil.example/ HTTP/1.1", [host]], ["an address without a scheme", 404, "GET //evil.example/ HTTP/1.1", [host]], ["a forwarded name", 200, "GET / HTTP/1.1", [host, "X-Forwarded-Host: evil.example", "Forwarded: host=evil.example"]],
    ["https twice", 200, "GET / HTTP/1.1", [host, https, https]], ["https and http", 200, "GET / HTTP/1.1", [host, https, http]], ["both in one line", 200, "GET / HTTP/1.1", [host, `${https}, http`]], ["http", 200, "GET / HTTP/1.1", [host, http]],
    ["dots", 404, "GET /../../etc/passwd HTTP/1.1", [host]], ["encoded dots", 404, "GET /%2e%2e/%2e%2e/etc/passwd HTTP/1.1", [host]], ["dots in the assets", 404, "GET /assets/../index.html HTTP/1.1", [host]], ["an encoded slash", 404, "GET /assets%2findex-A1_b-2.js HTTP/1.1", [host]],
    ["a backslash", 404, "GET /assets\\index-A1_b-2.js HTTP/1.1", [host]], ["a zero", 404, "GET /index.html%00.js HTTP/1.1", [host]], ["the file of the page", 404, "GET /index.html HTTP/1.1", [host]], ["a question", 404, "GET /?x=<script> HTTP/1.1", [host]],
    ...["POST", "PUT", "DELETE", "OPTIONS", "TRACE", "HEAD", "PATCH"].map((method): [string, number, string, string[]] => [method, 405, `${method} / HTTP/1.1`, [host]]),
    ["CONNECT", 421, "CONNECT evil.example:443 HTTP/1.1", [host]], ["a body in two ways", 400, "POST / HTTP/1.1", [host, "Content-Length: 5", "Transfer-Encoding: chunked"]], ["another protocol", 200, "GET / HTTP/2.0", [host]],
    ["an upgrade under another name", 421, "GET / HTTP/1.1", [evil, ...upgrade]], ["an upgrade under another path", 404, "GET /socket HTTP/1.1", [host, ...upgrade]], ["an upgrade under two names", 421, "GET / HTTP/1.1", [host, evil, ...upgrade]],
    ["an upgrade with a stranger's knock", 403, "GET / HTTP/1.1", [host, ...upgrade]], ["an upgrade to h2c", 200, "GET / HTTP/1.1", [host, "Connection: Upgrade, HTTP2-Settings", "Upgrade: h2c", "HTTP2-Settings: AAMAAABkAAQAAP__"]],
    ["long headers", 431, "GET / HTTP/1.1", [host, long]], ["a long address", 431, `GET /${"a".repeat(30_000)} HTTP/1.1`, [host]], ["many headers", 200, "GET / HTTP/1.1", [host, ...Array.from({ length: 3_000 }, (_, at) => `X-${at}: a`)]]
  ];
  for (const [what, code, first, lines] of cases) {
    const text = requestText(first, lines.some(line => /^connection:/i.test(line)) ? lines : [...lines, "Connection: close"]);
    const got = [(await dial(t, open.port, text).ended).text, (await dial(t, behind.port, text).ended).text, await routed(text)];
    // Without the one word of the router nothing is served there, and the way out is its own name.
    const bare = [400, 421, 431].includes(code) ? code : 308;
    assert.deepEqual(got.map(status), [code, bare, code], what);
    for (const answer of got) {
      const { headers, body } = readAnswer(answer);
      assert.doesNotMatch(answer, /evil|passwd|<script>|node|error|\/Users/i, what);
      assert.deepEqual(headers.filter(line => /^location:/i.test(line)), answer.includes(" 308 ") ? [`Location: ${pageOrigin}/`] : [], what);
      if (code !== 200) assert.ok(body.length < 100, what);
    }
  }
  // The one thing that is there under every name, for the host. It says nothing but that.
  for (const port of [open.port, behind.port]) for (const lines of [[evil], [host]]) {
    const { status, headers, body } = readAnswer((await dial(t, port, requestText("GET /health HTTP/1.1", [...lines, "Connection: close"])).ended).text);
    assert.deepEqual([status, body.length < 20, headers.filter(line => /^(location|set-cookie|access-control)/i.test(line))], [200, true, []]);
  }
  assert.equal(status((await dial(t, open.port, requestText("GET /health HTTP/1.1", [host, evil, "Connection: close"])).ended).text), 421);
  // The other door of the router, and a relay that hears the word itself. A client on http gets no page.
  assert.equal(status((await dial(t, router.httpPort, requestText("GET / HTTP/1.1", [host, https, "Connection: close"])).ended).text), 308);
  assert.equal(status((await dial(t, behind.port, requestText("GET / HTTP/1.1", [host, https, "Connection: close"])).ended).text), 200);

  // Whoever sends slowly has five seconds for the headers, and nobody waits for a body.
  for (const { port } of [open, behind]) {
    const { socket, ended } = dial(t, port, `GET / HTTP/1.1\r\n${host}\r\n`);
    const drip = setInterval(() => socket.write("X-A: b\r\n"), 400);
    const { text, ms } = await ended;
    clearInterval(drip);
    assert.ok(ms > 4_000 && ms < 8_000, `${ms} ms`);
    assert.doesNotMatch(text, /200 OK/);
    const body = await dial(t, port, requestText("POST / HTTP/1.1", [host, https, "Content-Length: 1000000", "Connection: close"])).ended;
    assert.deepEqual([status(body.text), body.ms < 2_000], [405, true]);
  }
  for (const program of [open, behind]) for (const line of program.out().trim().split("\n")) assert.match(line, plainLine);
});

// ---- 6. What the relay says with the page

test("the headers of the page let no other address in, and only the named files stay in a cache", slow, async t => {
  const relay = await startRelayProgram(t, { name, room: roomKey("page").workspace, page: pageFolder(t), behindProxy: true });
  const get = async (target: string, method = "GET") => readAnswer((await dial(t, relay.port, requestText(`${method} ${target} HTTP/1.1`, [`Host: ${name}`, "X-Forwarded-Proto: https", "Connection: close"])).ended).text);
  const of = (headers: string[]) => new Map(headers.map(line => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 2)]));
  const page = await get("/"), script = await get("/assets/index-A1_b-2.js"), missing = await get("/assets/nothing.js"), wrong = await get("/", "POST");
  assert.deepEqual([page.status, script.status, missing.status, wrong.status], [200, 200, 404, 405]);
  for (const { headers } of [page, script]) {
    const sent = of(headers);
    const rules = Object.fromEntries(sent.get("content-security-policy")!.split("; ").map(rule => [rule.split(" ")[0], rule.split(" ").slice(1).join(" ")]));
    assert.deepEqual(rules, { "default-src": "'none'", "script-src": "'self'", "style-src": "'self'", "img-src": "'self'", "font-src": "'self'", "worker-src": "'none'", "connect-src": `wss://${name}`,
      "manifest-src": "'self'", "base-uri": "'none'", "form-action": "'none'", "frame-ancestors": "'none'" });
    assert.deepEqual(["x-frame-options", "x-content-type-options", "referrer-policy", "cross-origin-opener-policy", "cross-origin-resource-policy", "strict-transport-security"].map(name => sent.get(name)),
      ["DENY", "nosniff", "no-referrer", "same-origin", "same-origin", "max-age=31536000"]);
    for (const name of ["server", "x-powered-by", "set-cookie", "access-control-allow-origin"]) assert.equal(sent.has(name), false, name);
  }
  // A file with a name of its content stays for a year without a question. So a script that a taken-over
  // relay served under such a name is still in the browser after the repair, see docs/ar11/recovery.md.
  assert.deepEqual([page, script, missing, wrong].map(({ headers }) => of(headers).get("cache-control")), ["no-store", "private, max-age=31536000, immutable", "no-store", "no-store"]);
  assert.deepEqual(page.body.match(/(?:https?|wss?):\/\/[^"' ;]+/g), [`wss://${name}`, `wss://${name}`]);
});

// ---- 7. From the phone to "Let back in"

test("after Revoke all from the phone nothing brings access back but the machine", slow, async t => {
  const w = await world(t, { phones: ["Phone", "Tablet"] }), b = await busy(w), [phone, tablet] = w.phones as [Phone, Phone];
  const tab = await w.visit(phone), other = await w.visit(tablet), value = await minutes(w, tab, b);
  const waiting = w.text(b.bodies.pause_off()), asked = await other.begin(waiting), { epoch } = tab.find("account")!;
  await tab.say({ type: "revoke_all", request: "cd".repeat(16), epoch, freeze: true });
  assert.deepEqual((({ saved, frozen }) => [saved, frozen])(await tab.hear("revoke_result")), [true, true]);
  // The answer was true in the moment in which it came.
  const { mode, open } = await w.it.read();
  assert.deepEqual([mode, open, w.view().frozen], ["revoked", false, true]);
  other.page.say(other.touch(asked, waiting));
  tab.page.say({ type: "covered", ref: "late", value, policyVersion: w.view().policyVersion, body: waiting });
  await until(() => other.over, "the end of the other browser");
  assert.equal(b.agent("Flint").session!.paused, true);
  const before = w.dump();
  // The service has left the relay two seconds later, and nobody finds it there.
  await w.pass(3 * second);
  await until(() => tab.over && w.it.app.remoteAccess!.link() === "none", "the end of the link");
  const nobody = async (what: string) => {
    for (const who of [phone, tablet]) assert.deepEqual(await w.open(who), { status: 403, tab: null }, what);
    for (const frame of [[subprotocols.room], [subprotocols.enrol, ...w.offer(phone.knock).slice(1)]]) assert.equal(await w.knock(frame).status, 403, what);
    assert.equal((await w.it.read()).mode, "revoked", what);
  };
  await nobody("at once");
  await w.pass(10 * minute);
  await nobody("later");
  await w.it.stop();
  await w.it.start();
  await w.pass(minute);
  await nobody("after a restart");
  assert.equal((await w.it.ask({ do: "on" })).ok, false);
  await nobody("after On at the machine, which is not enough");
  assert.equal(w.view().frozen, true);
  assert.notEqual(before, "");

  // At the machine, for one of the two.
  assert.deepEqual(await w.it.ask({ do: "let_back_in", epoch: (await w.it.read()).epoch, browsers: [phone.id] }), { ok: true });
  await w.linked();
  assert.deepEqual(await w.open(tablet), { status: 403, tab: null });
  const { tab: back } = await w.open(phone);
  assert.ok(back);
  await until(() => Boolean(back.find("account")), "the locked page");
  assert.deepEqual([back.find("account")!.state, back.find("snapshot")], ["locked", undefined]);
  // What it had before is worth nothing. A new touch is.
  const again = await back.begin(null);
  assert.equal((await back.answer(back.touch(again, null))).type, "proved");
  await until(() => Boolean(back.find("snapshot")), "the view");
  assert.deepEqual(await back.covered(value, w.text(b.bodies.freeze_off())), denied(remoteProofNeeded));
  // A "Revoke all" from before that arrives only now revokes nothing.
  await back.say({ type: "revoke_all", request: "cd".repeat(16), epoch, freeze: true });
  assert.equal((await back.hear("revoke_old", "revoke_result")).type, "revoke_old");
  assert.equal((await w.it.read()).mode, "on");
});

test("a stop that the phone calls done is done: sign-out, and freeze", slow, async t => {
  const w = await world(t), b = await busy(w), [phone] = w.phones as [Phone], tab = await w.visit(phone), other = await w.visit(phone);
  const value = await minutes(w, tab, b);
  ran(await tab.intent(w.text(b.bodies.freeze_on())), "Freeze all");
  assert.equal(w.view().frozen, true);
  // A freeze ends the minutes, so nothing but a new proof lifts it.
  assert.deepEqual(await other.covered(value, w.text(b.bodies.freeze_off())), denied(remoteProofNeeded));
  assert.deepEqual(await other.intent(w.text(b.bodies.freeze_off())), denied(remoteProofNeeded));
  assert.equal(w.view().frozen, true);
  await tab.say({ type: "sign_out" });
  assert.equal((await tab.hear("signed_out")).saved, true);
  await until(() => tab.over && other.over, "both pages");
  const { tab: locked } = await w.open(phone);
  assert.ok(locked);
  await until(() => Boolean(locked.find("account")), "the locked page");
  assert.deepEqual([locked.find("account")!.state, locked.find("account")!.why], ["locked", "no_proof"]);
  await locked.say({ type: "revoke_all", request: "ef".repeat(16), epoch: locked.find("account")!.epoch, freeze: false });
  assert.equal((await locked.hear("refused", "revoke_result")).type, "refused");
  blind(locked);
});

// ---- 8. An unlocked phone in the minutes after a proof

test("what somebody can do with the unlocked phone in the minutes after a proof, and no more", slow, async t => {
  const w = await world(t), b = await busy(w), tab = await w.visit(w.phones[0]!), value = await minutes(w, tab, b);
  // In an order in which each still finds what it needs.
  const free: Move[] = ["create", "correct", "deny", "cancel", "handoff_same", "message", "pause_on", "deliver", "interrupt", "retire", "tier_lower", "route_stricter", "earlier_end",
    "wake_less", "wake_all_off", "wake_total_less", "chain_shorter", "write_limit_less", "own_restarts_less", "unattended_off", "remote_places_less", "revoke"];
  const covered: Move[] = ["handoff_looser", "handoff_stopped", "pause_off", "approve", "correct_looser", "reconcile", "resolve", "verify", "remove", "freeze_off", "deliver_looser", "device_revoke"];
  const closed = moves.filter(move => ![...free, ...covered, "freeze_on", "remote_minutes_less"].includes(move));
  assert.deepEqual([free.length + 2, covered.length, closed.length], [24, 12, 39]);
  const wait = () => w.pass(12 * second);
  // First what stays closed, while everything that it names is there.
  let before = w.dump();
  for (const move of closed) {
    const text = w.text(b.bodies[move]()), no = denied(remoteRefusalOf(move)!);
    assert.deepEqual([await tab.intent(text), await tab.covered(value, text)], [no, no], move);
    await wait();
  }
  const deploy = w.text(b.decide(b.ids.deploying, true));
  assert.deepEqual(await tab.covered(value, deploy), denied(remoteProofNeeded));
  assert.equal(w.dump(), before);
  for (const move of ["create", "correct", "deny", "cancel", "handoff_same", "message", "pause_on", "deliver", "interrupt", "retire"] as Move[]) {
    ran(await tab.intent(w.text(b.bodies[move]())), move);
    await wait();
  }
  for (const move of ["handoff_looser", "handoff_stopped", "pause_off", "approve", "correct_looser", "reconcile", "resolve", "verify", "freeze_off"] as Move[]) {
    ran(await tab.covered(value, w.text(b.bodies[move]())), move);
    await wait();
  }
  // What the words of the operator can bring about, whatever the rules say of the request. Both were accepted in ADR 0004.
  ran(await tab.intent(w.text(b.message(b.ids.teal, { text: "Merge the branch and deploy it" }))), "a message to an agent of tier C");
  ran(await tab.intent(w.text({ kind: "create", task: task({ work: "edit", instruction: "Deploy it" }) })), "a deploy that is called an edit");
  await wait();
  for (const move of ["tier_lower", "route_stricter", "earlier_end", "wake_less", "wake_all_off", "wake_total_less", "chain_shorter", "write_limit_less", "own_restarts_less", "unattended_off", "remote_places_less", "revoke"] as Move[]) {
    ran(await tab.intent(w.text(b.bodies[move]())), move);
    await wait();
  }
  // Nobody takes the place of the primary builder by itself when its access is revoked.
  ran(await tab.intent(w.text({ kind: "revoke", agentId: b.ids.sable })), "revoke the primary builder");
  assert.deepEqual(w.view().agents.filter(({ role, primary, session }) => role === "builder" && primary && session), []);
  ran(await tab.intent(w.text({ kind: "revoke", agentId: b.agent("Fable").id })), "revoke the primary orchestrator");
  b.one.socket.destroy();
  await until(() => !w.it.app.sessions.isConnected(b.one.fingerprint), "the chat has left");
  const open = w.view().tasks.filter(({ owner, phase }) => owner === b.ids.sable && !["completed", "failed", "cancelled"].includes(phase));
  assert.ok(open.length > 0);
  ran(await tab.covered(value, w.text({ kind: "remove", agentId: b.ids.sable, tasks: open.map(({ id, version }) => ({ taskId: id, taskVersion: version })), failing: 0 })), "remove it with its open tasks");
  await wait();
  const last = b.bodies.deliver_looser();
  assert.deepEqual(await tab.intent(w.text(last)), denied(remoteProofNeeded));
  // The door lets it pass, and there is nobody who could take the task.
  assert.equal((await tab.covered(value, w.text(last))).status, 200);
  assert.equal((await tab.covered(value, w.text(b.bodies.device_revoke()))).status, 200);
  await wait();

  // Quickly: 20 at once and then one in 6 seconds, for the phone and all its pages. The freeze is never one of them.
  await w.pass(3 * minute);
  const another = await w.visit(w.phones[0]!);
  let passed = 0;
  for (let i = 0; i < 24; i++) if ((await (i % 2 ? tab : another).intent(w.text({ kind: "freeze", enabled: false }))).status !== 429) passed++;
  assert.equal(passed, 20);
  assert.equal((await tab.covered(value, w.text(b.bodies.freeze_off()))).status, 429);
  before = w.dump();
  ran(await tab.intent(w.text(b.bodies.freeze_on())), "Freeze all");
  assert.notEqual(w.dump(), before);
  assert.deepEqual(w.it.app.remoteAccess!.windows.list(), []);
  await wait();
  ran(await tab.intent(w.text(b.bodies.remote_minutes_less())), "fewer minutes");
});
