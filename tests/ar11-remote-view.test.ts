// #50, step 2. What the service sends to a remote browser: the view, its deltas, history pages,
// answers and refusals. The doors are those of createAccess, before the assembled service with
// its real stores in a temporary folder where that matters. Chats and passkey are simulated.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { sessionPresets, type Agent, type HistoryPage, type IntentBody, type Machine, type Outcome, type TaskView, type WorkspaceView } from "../dashboard/src/contracts.js";
import type { StateProvider } from "../dashboard/src/live/contracts/service.js";
import { applyDelta, type Delta, type ReplyFrame, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { changedMeanwhile, factsOfView, isRefusal, moveOf, remoteRefusalOf, remoteNeeds, remoteProofNeeded, type Facts, type Move } from "../dashboard/src/shared/remote-role.js";
import { answerForRemote, forRemote, movesOf, pageForRemote, remoteSent, sentEntry, sentOutcome, sentView, type AnyRule, type Sent } from "../dashboard/src/shared/remote-view.js";
import { endBeforeSecret, maskMark } from "../dashboard/src/shared/secret.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createAccess, type DoorOptions } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import type { Proof, Why } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { challengeOf, createProofs, type ProofChannel } from "../src/dashboard/remote/proofs.js";
import { createRoleFacts } from "../src/dashboard/remote/role.js";
import { fit, viewBytes } from "../src/dashboard/state/fit.js";
import { confirmed, task } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { actionDouble, fakeTime, stateDouble, turn } from "./ar4-host-support.js";
import { device, id, ready } from "./ar11-remote-kit.js";
import { chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 180_000 };
const general = "This action is not allowed from here. This attempt did nothing.";
const refusal = (message = general) => ({ status: 403, body: { status: "denied", code: "forbidden", message } });
// The shapes of the test for redact(), in ar4-messages-history.test.ts. All are made up.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
const samples = [
  `sk-${letters}`, `rk-${letters}`, `ghp_${letters}`, `github_pat_${letters}`, `xoxb-${letters}`,
  `AKIA${"ABCDEFGHIJKLMNOP"}`, `ASIA${"ABCDEFGHIJKLMNOP"}`, `AIza${letters.slice(0, 35)}`, `Bearer ${letters}`,
  `eyJ${letters.slice(0, 12)}.${letters.slice(0, 12)}.${letters.slice(0, 12)}`,
  "pass" + `word = "${letters}"`, "api_" + `key: '${letters}'`,
  `-----BEGIN ${"RSA PRIVATE"} KEY-----\n${letters}\n-----END ${"RSA PRIVATE"} KEY-----`
];
const secret = samples[2]!, hiddenName = secret.slice(0, 30), hiddenKey = "sk-" + letters.toLowerCase().slice(0, 24);
// The beginning that all three share with nothing else.
const traces = [secret.slice(0, 10), hiddenKey.slice(0, 10)];
const home = "/Volumes/marked-home/of-somebody";

type Frame = ServerFrame | ReplyFrame;
// A page at a door. raw is every text that left, as the relay's side would carry it.
function follow(door: { open: ReturnType<ReturnType<typeof createAccess>["relay"]>["open"] }, session: Session, begin = true) {
  const raw: string[] = [], frames: Frame[] = [], ended: string[] = [];
  let view: WorkspaceView | null = null, gaps = 0, number = 0;
  const line = door.open({ waiting: 0, close(why) { ended.push(why); }, cut() { ended.push("cut"); }, send(text) {
    raw.push(text);
    const frame = JSON.parse(text) as Frame;
    frames.push(frame);
    if (frame.type === "snapshot") ({ view } = frame);
    if (frame.type === "delta") {
      const next: WorkspaceView | null = view && applyDelta(view, frame.delta, frame.now);
      if (next) view = next; else gaps++;
    }
  } }, session)!;
  assert.ok(line);
  if (begin) line.start();
  async function ask(frame: object) {
    line.receive(JSON.stringify({ ...frame, id: ++number }));
    const mine = () => frames.find(item => item.type === "reply" && item.id === number) as ReplyFrame | undefined;
    for (let i = 0; i < 50 && !mine(); i++) await turn();
    const { status, body } = mine()!;
    return { status, body };
  }
  return { raw, frames, ended, line, get view() { return view!; }, get gaps() { return gaps; },
    act: (body: string) => ask({ type: "intent", body }), history: (query: string) => ask({ type: "history", query }) };
}

// Two doors before the assembled service, the one of the page at this computer and the one of a
// browser that has a passkey, wired as browsers.ts wires them.
async function doors(t: TestContext, f: Service, more: Partial<DoorOptions> = {}) {
  const phone = device(), of = await ready(t, 1, true, { passkeyOf: () => phone.row() });
  Object.defineProperty(of.clock, "now", { get: f.time.clock });
  Object.defineProperty(of.steady, "now", { get: f.time.steady });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { clock } = f.app.sessions, page = () => factsOfView(f.view(), clock());
  const role = createRoleFacts({ db, clock, trusted: machine => f.machine(machine)?.host === true, frozenAt: machine => f.machine(machine)?.host ? false : null,
    wakeOf: agent => page().wakeOf(agent), numberOf: name => page().numberOf(name), restarts: () => page().restarts() });
  const proofs = createProofs({ state: of.state, read: parseIntent, ...role, clock: f.time.clock, steady: f.time.steady });
  const access = createAccess({ state: f.app.state, actions: f.app.actions, clock: f.time.clock, steady: f.time.steady, timers: f.time.timers,
    bounds: { ...defaults, queueBytes: 1e9, maxHistory: 1e6 } });
  t.after(() => access.stop());
  const local = access.local(() => true);
  const door = access.relay({ mayAct: proofs.allows, why: proofs.why, sent: remoteSent, history: true, ...more });
  const session = door.begin({ id: id(1), expires: f.time.clock() + 30 * 24 * hour })!;
  const home = access.exchange(access.mint())!.session;
  let operations = 0;
  const text = (body: { kind: string; [field: string]: unknown }) => {
    const { version, policyVersion } = f.view();
    const bare = ["message", "create", "correct", "cancel", "handoff", "deliver", "device", "verify", "resolve"].includes(body.kind);
    return JSON.stringify({ operationId: `relay:v${++operations}`, expectedVersion: version, ...!bare && { policyVersion }, ...body });
  };
  const tab: ProofChannel = { browser: id(1), handshake: createHash("sha256").update("line").digest(), session, isOpen: () => true };
  const begin = (body: string, on = tab) => proofs.begin(on, { type: "prove_begin", purpose: "action", body });
  const touch = (begun: ReturnType<typeof begin>, body: string, spoil = false) => {
    assert.ok(begun.ok);
    const { ref, nonce, expires } = begun.send;
    const challenge = challengeOf({ binding: tab.handshake, browser: tab.browser, nonce: Buffer.from(nonce, "base64url"), expires, purpose: "action", action: spoil ? body + " " : body });
    return proofs.prove(tab, { type: "prove", ref, passkey: phone.get({ challenge }) });
  };
  const proven = async (body: string) => {
    const result = await touch(begin(body), body);
    assert.ok(result.ok && result.purpose === "action");
    return result;
  };
  const act = (action: object, given: Proof | null) => door.submit(session, { value: action }, () => {}, given);
  return { of, access, local, door, session, home, proofs, role, clock, text, tab, begin, touch, proven, act };
}
// Nothing of a secret, and no path.
const clean = (texts: readonly string[], what: string) => {
  for (const text of texts) for (const trace of [...traces, home, "of-somebody", "marked-home"]) assert.ok(!text.includes(trace), `${what}: ${trace} in ${text.slice(Math.max(0, text.indexOf(trace) - 200), text.indexOf(trace) + 60)}`);
};

test("a new field stops the build until somebody decides about it, at any depth", () => {
  // Checked by the compiler. Each of these is an error there, or the build fails.
  type Own = NonNullable<Machine["own"]>;
  type With<K extends keyof WorkspaceView, V> = Omit<WorkspaceView, K> & { [N in K]: V };
  // @ts-expect-error A text at the top.
  sentView satisfies Sent<WorkspaceView & { note: string }>;
  // @ts-expect-error One in a row.
  sentView satisfies Sent<With<"machines", (Machine & { note?: string })[]>>;
  // @ts-expect-error One inside Machine.own.
  sentView satisfies Sent<With<"machines", (Omit<Machine, "own"> & { own?: Own & { note: string } })[]>>;
  // @ts-expect-error One in a list inside Machine.own.
  sentView satisfies Sent<With<"machines", (Omit<Machine, "own"> & { own?: Omit<Own, "differing"> & { differing?: { version: string; chats: { name: string | null; before: { tierA: boolean; paused: boolean }; now: { tier: "A"; paused: boolean }; note: string }[] } } })[]>>;
  // @ts-expect-error A number that becomes an object.
  sentView satisfies Sent<With<"version", { of: number }>>;
  // @ts-expect-error A fixed word that becomes any text.
  sentView satisfies Sent<With<"mode", string>>;
  // @ts-expect-error A text cannot be sent as it is by the word for numbers.
  ({ name: "send" }) satisfies Sent<{ name: string }>;
  // @ts-expect-error Neither can an object,
  ({ own: "send" }) satisfies Sent<{ own?: { note: string } }>;
  // @ts-expect-error a list,
  ({ rows: "send" }) satisfies Sent<{ rows: number[] }>;
  // @ts-expect-error or anything whose type nobody knows.
  ({ some: "send" }) satisfies Sent<{ some: any }>;
  // @ts-expect-error A member of a union counts like a field.
  ({ kind: "send" }) satisfies Sent<{ kind: "a" } | { kind: "b"; note: string }>;
  ({ name: "masked", own: { fields: { note: "leave out" } }, rows: { each: "send" } }) satisfies Sent<{ name: string | null; own?: { note: string }; rows: number[] }>;
});

// Every place of a list with its word, as "agents.each.claims.folder".
const placesOf = (rule: AnyRule, at = ""): [string, string][] => typeof rule === "string" ? [[at, rule]]
  : "each" in rule ? placesOf(rule.each, `${at}[]`) : Object.entries(rule.fields).flatMap(([name, of]) => placesOf(of, at ? `${at}.${name}` : name));
const places = placesOf({ fields: sentView });
const at = (word: string) => places.filter(([, of]) => of === word).map(([place]) => place).sort();
// A value for each place, and beside each object a field that no list knows.
function filled(rule: AnyRule): unknown {
  if (rule === "send") return 7;
  if (rule === "as it is") return "id-1";
  if (rule === "masked") return `Use ${secret} here`;
  if (typeof rule === "string") return `${home}/deep/project`;
  return "each" in rule ? [filled(rule.each)] : { ...Object.fromEntries(Object.entries(rule.fields).map(([name, of]) => [name, filled(of)])), nobodyListed: home };
}

test("what leaves is listed: these texts masked, these ids as they are, and these fields not at all", () => {
  assert.deepEqual(at("leave out"), ["agents[].reach.yours", "agents[].wakeProgram", "capabilities", "remote", "runsFrom", "waking.codex"]);
  assert.deepEqual(at("last name"), ["agents[].claims.folder", "clients[].claims.folder"]);
  assert.deepEqual(at("masked"), [
    "agents[].claims.name", "agents[].claims.version", "agents[].messaging.reason", "agents[].model", "agents[].name", "agents[].provider", "agents[].reach.reason", "agents[].usage.unit",
    "approvals[].action", "approvals[].impact", "approvals[].scope[]", "approvals[].target", "clients[].claims.name", "clients[].claims.version",
    "machines[].name", "machines[].own.differing.chats[].name", "machines[].route", "messages[].deliveries[].reason", "messages[].text", "name",
    "rolePrompts.prompts[].prompt", "rolePrompts.prompts[].reminder",
    "tasks[].alternative", "tasks[].evidence", "tasks[].instruction", "tasks[].milestone", "tasks[].report", "tasks[].repository", "tasks[].resources[]", "tasks[].title"
  ].sort());
  // Each of these is an id, a key or a day. A text here would be sent with whatever it holds.
  assert.deepEqual(at("as it is"), [
    "agents[].fingerprint", "agents[].id", "agents[].machine", "agents[].reportsTo", "agents[].wakes.days[].day", "agents[].worksAt[].machine",
    "approvals[].id", "approvals[].requester", "approvals[].taskId",
    ...["ended", "copiesFull"].flatMap(list => ["replyTo", "sender", "to.id", "to.ids[]"].map(name => `chains.${list}[].${name}`)),
    "clients[].fingerprint", "clients[].id", "clients[].machine", "id",
    "machines[].fingerprint", "machines[].id", "machines[].identityWarning.fingerprint", "machines[].own.differing.version", "machines[].presentedFingerprint",
    ...["deliveries[].agent", "id", "replyTo", "sender", "taskId", "to.id", "to.ids[]", "writtenOn"].map(name => `messages[].${name}`),
    "own.routes[].machine", ...["id", "origin", "owner", "requires[]"].map(name => `tasks[].${name}`)
  ].sort());
  const words = (rule: AnyRule, word: string) => placesOf(rule).filter(([, of]) => of === word).map(([place]) => place).sort();
  assert.deepEqual([words({ fields: sentEntry }, "masked"), words({ fields: sentEntry }, "as it is"), words({ fields: sentEntry }, "leave out")],
    [["action", "deliveries[].reason", "evidence", "summary"], ["actor", "deliveries[].agent", "id", "taskId", "writtenOn"], []]);
  assert.deepEqual(placesOf({ fields: sentOutcome }).sort(), [["code", "send"], ["duplicate", "send"], ["message", "masked"], ["status", "send"], ["summary", "masked"], ["version", "send"]]);
});

test("every listed text is masked, and a field that nobody listed stays here", () => {
  const view = { ...filled({ fields: sentView }) as WorkspaceView, capabilities: {} }, before = JSON.stringify(view);
  const seen = forRemote(view), text = JSON.stringify(seen);
  clean([text], "the view");
  assert.ok(!text.includes("nobodyListed"));
  assert.equal(JSON.stringify(view), before);
  assert.equal(text.split(`Use ${maskMark} here`).length - 1, at("masked").length);
  assert.deepEqual([seen.agents[0]!.claims!.folder, seen.clients[0]!.claims!.folder], ["project", "project"]);
  for (const [folder, shown] of [["/", null], ["", null], ["C:\\Users\\somebody\\work\\", "work"], ["work", "work"], [null, null], [`${home}/${secret}`, maskMark],
    // Here the last name is the one of the person.
    ["/Users/somebody", null], ["/home/somebody/", null], ["C:\\Users\\somebody", null], ["/Users/somebody/work", "work"], ["/srv/Users/somebody", "somebody"],
    // A slash inside a secret does not make its end a last name.
    [`${home}/${"pass" + "word"}="first-half/second-half"`, maskMark],
    // The view cut it, so its last name is gone and what stands last is a folder on the way.
    [`${home}… [12 more characters are not shown]`, null]] as const) {
    const [client] = forRemote({ ...view, clients: [{ ...view.clients[0]!, claims: { ...view.clients[0]!.claims!, folder } }] }).clients;
    assert.equal(client!.claims!.folder, shown, String(folder));
  }
  // What is null or missing stays so, and what has another form than the contract says is left out.
  const odd = forRemote({ ...view, name: { path: home }, agents: [{ id: "a", claims: null, reach: undefined, name: [secret] }], tasks: "tasks", messages: null } as never);
  assert.deepEqual([odd.name, odd.agents, odd.tasks, odd.messages], [undefined, [{ id: "a", claims: null }], undefined, null]);
  // Only what the view holds itself.
  const heir = Object.create({ mode: "live" }, { capabilities: { value: {} } }) as WorkspaceView;
  assert.equal(forRemote(heir).mode, undefined);
  // A fixed word is not trusted either.
  assert.ok(!JSON.stringify(forRemote({ ...view, mode: secret as never })).includes(traces[0]!));

  const page = { entries: [filled({ fields: sentEntry })], next: "cursor" } as HistoryPage;
  clean([JSON.stringify(pageForRemote(page))], "a page");
  assert.deepEqual([pageForRemote(page).next, Object.keys(pageForRemote({ ...page, more: home } as never))], ["cursor", ["entries", "next"]]);
  for (const outcome of [{ status: "confirmed", duplicate: false, version: 3, summary: `Paired ${secret}.` }, { status: "denied", code: "stale", message: `No ${secret}.` }, { status: "unknown", message: `Lost ${secret}.` }] as Outcome[]) {
    assert.deepEqual(answerForRemote({ ...outcome, nobodyListed: home } as never), JSON.parse(JSON.stringify(outcome).replace(secret, maskMark)));
  }
});

test("a remote browser is told what each move needs, and a kind that is only at the machine is not available", () => {
  const { provider } = stateDouble(() => 1), kinds = Object.keys(movesOf) as (keyof typeof movesOf)[];
  const local = Object.fromEntries(kinds.map(kind => [kind, { available: true }]));
  const seen = forRemote({ ...provider.snapshot(), capabilities: local });
  assert.deepEqual(seen.remote, remoteNeeds);
  assert.deepEqual([kinds.length, Object.values(movesOf).flat().sort()], [35, Object.keys(remoteNeeds).sort()]);
  for (const kind of kinds) {
    const moves: readonly Move[] = movesOf[kind], can = seen.capabilities[kind]!;
    assert.equal(can.available, moves.some(move => (remoteNeeds as Record<Move, string>)[move] !== "machine"), kind);
    if (!can.available) assert.match(can.reason, /^Only at the machine\./);
  }
  assert.deepEqual(kinds.filter(kind => seen.capabilities[kind]!.available).sort(), ["cancel", "chain", "chain_resume", "correct", "create", "decide", "deliver", "device", "freeze", "handoff", "interrupt",
    "message", "own_restarts", "pause", "reconcile", "resolve", "retire", "revoke", "route", "session", "tier", "unattended", "verify", "wake", "wake_all", "wake_total", "write_limit"]);
  // What the service cannot do itself stays so, with its own reason, and what is missing stays missing.
  const some = forRemote({ ...provider.snapshot(), capabilities: { freeze: { available: false, reason: `No ${secret}` }, grant: { available: false, reason: "Not here" } } });
  assert.deepEqual(some.capabilities, { freeze: { available: false, reason: `No ${maskMark}` }, grant: { available: false, reason: "Only at the machine. A new working session gives a chat access. Start it there." } });
  // moveOf() names no move under another kind, whatever the facts are.
  const known: Facts = { now: 1, endOf: () => 1e15, agentOf: () => ({ role: "builder", tier: "B" }), stoppedOf: () => false, limitOf: () => "B", taskOf: () => ({ version: 1, owner: "a", hidden: false }),
    elsewhere: () => "no", wakeOf: () => ({ enabled: true, perHour: 5 }), numberOf: () => 5, restarts: () => 5 };
  const nothing: Facts = { ...known, agentOf: () => null, taskOf: () => null, stoppedOf: () => null, limitOf: () => null, elsewhere: () => "yes", wakeOf: () => null, numberOf: () => null, restarts: () => undefined };
  const found = new Set<Move>();
  for (const kind of kinds) for (const facts of [known, nothing, { ...known, endOf: () => 0, stoppedOf: () => true }, { ...known, agentOf: (agent: string) => ({ role: "builder" as const, tier: agent === "new" ? "C" as const : "A" as const }) }]) {
    for (const enabled of [true, false]) for (const tier of ["A", "C"]) for (const action of ["revoke", "trust", "forget", "accept_change", "own", "disown"]) for (const extra of [{}, { secretConfirmedFor: [] }]) {
      const move = moveOf({ kind, enabled, paused: enabled, approved: enabled, primary: enabled, tier, action, target: "new", agentId: "x", taskId: "t", durationMs: 1,
        perHour: enabled ? 9 : 1, limit: enabled ? 9 : 1, hours: enabled ? 1 : null, from: "builder", to: { kind: "agent", id: "x" }, ...extra } as unknown as IntentBody, facts);
      assert.ok((movesOf[kind] as readonly Move[]).includes(move), `${kind} ${move}`);
      found.add(move);
    }
  }
  assert.equal(found.size, 63);
});

test("every text that the rule reads of a task is one that is masked, and the other way round", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  const lead = await f.start(await f.peer(), "Fable", "orchestrator"), sable = await f.start(one, "Sable", "builder");
  const taskId = await f.delivered({ work: "push" });
  await f.step(one, "accept", taskId);
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  const facts = createRoleFacts({ db, clock: f.app.sessions.clock, trusted: () => true, frozenAt: () => false, wakeOf: () => null, numberOf: () => null, restarts: () => undefined });
  const hidden = () => facts.facts().taskOf(taskId)!.hidden;
  const { snapshot, version } = db.prepare("SELECT snapshot, version FROM task_history WHERE task_id=? ORDER BY version DESC LIMIT 1").get(taskId) as { snapshot: string; version: number };
  const store = (job: object) => { db.prepare("UPDATE task_history SET snapshot=? WHERE task_id=? AND version=?").run(JSON.stringify(job), taskId, version); };
  const job = JSON.parse(snapshot) as Record<string, unknown>, row = f.row(taskId), view = f.view();
  assert.equal(hidden(), false);
  const put = (value: unknown) => Array.isArray(value) ? [secret] : secret;
  // Each field of the stored task and each one of the view, one after the other.
  const stored = [...new Set([...Object.keys(job), ...Object.keys(row)])].filter(name => {
    store({ ...job, [name]: put(name in job ? job[name] : (row as Record<string, unknown>)[name]) });
    return hidden();
  });
  store(job);
  const shown = Object.keys(sentView.tasks.each.fields).filter(name =>
    factsOfView({ ...view, tasks: [{ ...row, [name]: put((row as Record<string, unknown>)[name]) } as TaskView] }, view.now).taskOf(name === "id" ? secret : taskId)!.hidden);
  const texts = (Object.entries(sentView.tasks.each.fields) as [string, AnyRule][]).filter(([, rule]) => rule === "masked" || (typeof rule !== "string" && "each" in rule && rule.each === "masked")).map(([name]) => name);
  assert.equal(texts.length, 8);
  // Somebody without a name is called by the id, and an id is sent as it is. The rule is the stricter one there.
  const people = ["owner", "origin"];
  assert.deepEqual([stored.sort(), shown.sort()], [[...texts, ...people].sort(), [...texts, ...people].sort()]);
  // The names that the approval page shows.
  assert.equal(sentView.agents.each.fields.name, "masked");
  for (const agent of [lead, sable]) {
    db.prepare("UPDATE dash_sessions SET name=? WHERE session=?").run(hiddenName, agent);
    assert.equal(hidden(), true);
    assert.equal(factsOfView({ ...view, agents: view.agents.map(item => item.id === agent ? { ...item, name: hiddenName } : item) }, view.now).taskOf(taskId)!.hidden, true);
    db.prepare("UPDATE dash_sessions SET name=? WHERE session=?").run("Plain", agent);
  }
  assert.equal(hidden(), false);
  // What the rule calls hidden is what the page of a remote browser shows with a mark.
  const marked = forRemote({ ...view, tasks: texts.map(name => ({ ...row, id: name, [name]: put((row as Record<string, unknown>)[name]) } as TaskView)) });
  for (const name of texts) assert.equal(factsOfView(marked, view.now).taskOf(name)!.hidden, true, name);
});

test("no path and no secret reaches a remote browser, and the page at this computer gets every byte as before", slow, async t => {
  const f = await assembled(t, { runsFrom: { node: `${home}/bin/node`, checkout: `${home}/AgentRelay` } });
  const codex = { client: "codex", version: "1.2", folder: `${home}/project`, wake: { route: "codex", thread: "0199a1b2-0000-7000-8000-00000000000a" } };
  const lead = await f.peer(), one = await chat(f, undefined, codex), two = await chat(f, undefined, { ...codex, wake: { route: "none" }, folder: `${home}/waits` });
  const leadId = await f.start(lead, "Fable", "orchestrator");
  const sable = await f.start(one, hiddenName, "builder");
  assert.equal(f.view().clients[0]!.fingerprint, two.fingerprint);
  const far = await doors(t, f);
  // What the provider gives is what the page at this computer got until now.
  const given: { delta: Delta; now: number }[] = [];
  t.after(f.app.state.onDelta(delta => { given.push({ delta, now: f.time.clock() }); }));
  const phone = follow(far.door, far.session), desk = follow(far.local, far.home);
  assert.equal(desk.raw[0], JSON.stringify({ type: "snapshot", protocol: 1, now: f.time.clock(), view: f.app.state.snapshot() }));

  const taskId = await f.create({ title: `Title ${secret}`, instruction: `Use ${secret} here`, repository: `repo ${secret}`, milestone: `m ${secret}`, resources: ["build", hiddenKey], work: "push" });
  confirmed(await f.operate("deliver", taskId));
  confirmed(await f.submit({ kind: "message", to: { kind: "agent", id: sable }, text: `The token is ${secret}.`, taskId: null, replyTo: null, ackRequested: false, secretConfirmedFor: [sable] }));
  const { version } = f.row(taskId);
  confirmed(await f.submit({ kind: "correct", taskId, taskVersion: version, instruction: `One ${secret}` }));
  confirmed(await f.submit({ kind: "correct", taskId, taskVersion: version, instruction: `Two ${secret}` }));
  confirmed(await f.operate("resolve", taskId, { evidence: `Settled with ${secret}` }));
  confirmed(await f.submit({ kind: "pause", agentId: sable, paused: true }));
  // Actions from afar, and what they are answered.
  for (const body of [{ kind: "create", task: task({ title: `Far ${secret}`, instruction: secret }) }, { kind: "pause", agentId: leadId, paused: true }, { kind: "revoke", agentId: "nobody" }]) {
    assert.equal((await phone.act(far.text(body))).status, 200);
  }
  const extend = far.text({ kind: "session", agentId: sable, confirmed: false, durationMs: sessionPresets[3] }), done = await far.proven(extend);
  const answer = await far.act(done.action, done.given);
  assert.equal((answer.body as Outcome).status, "confirmed");

  // The marks are there, at this computer.
  const here = JSON.stringify(f.view());
  for (const trace of [...traces, home, `${home}/project`]) assert.ok(here.includes(trace), trace);
  assert.ok(f.view().messages.some(item => item.secretConfirmed && item.text.includes(secret)));
  // The history, page by page and with each filter that is left.
  for (const filter of ["", "&importantOnly=true", `&taskId=${encodeURIComponent(taskId)}`]) {
    let next: string | null = "";
    for (let pages = 0; next !== null && pages < 50; pages++) {
      const reply = await phone.history(`limit=3${filter}${next && `&cursor=${encodeURIComponent(next)}`}`);
      assert.equal(reply.status, 200);
      ({ next } = reply.body as HistoryPage);
      if (next) clean([Buffer.from(next, "base64url").toString()], "a cursor");
    }
  }
  const whole = far.local.history(far.home, "limit=50").body as HistoryPage;
  assert.ok(JSON.stringify(whole).includes(secret));
  assert.deepEqual(whole, f.app.state.history({ limit: 50 }));
  assert.deepEqual((await phone.history("limit=50")).body, JSON.parse(JSON.stringify(pageForRemote(whole))));

  phone.line.receive(JSON.stringify({ type: "resync" }));
  const kinds = phone.frames.map(frame => frame.type);
  assert.ok(kinds.filter(type => type === "snapshot").length === 2 && kinds.filter(type => type === "delta").length > 8 && kinds.filter(type => type === "reply").length > 10, kinds.join());
  clean(phone.raw, "a frame");
  clean([JSON.stringify(answer)], "the answer to an action with a proof");
  // It still sees what is there, with the hidden part marked.
  assert.deepEqual(phone.view, JSON.parse(JSON.stringify(forRemote(f.view()))));
  assert.equal(phone.view.tasks.find(item => item.id === taskId)!.title, `Title ${maskMark}`);
  assert.equal(phone.view.messages.find(item => item.secretConfirmed)!.text, `The token is ${maskMark}.`);
  assert.equal(phone.view.agents.find(item => item.id === sable)!.claims!.folder, "project");
  assert.equal(phone.gaps, 0);

  // This computer: each frame, byte for byte, as the provider gave it.
  const deltas = desk.raw.slice(1);
  assert.ok(deltas.length > 8);
  assert.deepEqual(deltas, given.map(({ delta, now }) => JSON.stringify({ type: "delta", now, delta })));
  assert.deepEqual(desk.view, JSON.parse(JSON.stringify(f.view())));
});

test("a door that fails to make the view of a remote browser ends only those pages, and sends nothing in its place", async () => {
  const time = fakeTime(), state = stateDouble(time.clock), actions = actionDouble(state);
  let broken = false;
  const breaks = <T>(make: (value: T) => T) => (value: T) => { if (broken) throw Error("SECRET cause"); return make(value); };
  const access = createAccess({ state: state.provider, actions: actions.provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const local = access.local(() => true), relay = access.relay({ mayAct: () => true, why: () => null, history: true, sent: { view: breaks(remoteSent.view), page: breaks(remoteSent.page), answer: breaks(remoteSent.answer), search: false } });
  const session = relay.begin({ id: "phone", expires: time.clock() + hour })!, home = access.exchange(access.mint())!.session;
  const first = follow(relay, session), desk = follow(local, home);
  const answers: Outcome[] = [{ status: "denied", code: "stale", message: `No ${secret}.` }, { status: "unknown", message: `Lost ${secret}.` },
    { status: "confirmed", duplicate: false, version: 1, summary: `Paired ${secret}.` }];
  for (const outcome of answers) {
    actions.answer = async () => outcome;
    assert.deepEqual(await first.act("{}"), { status: 200, body: JSON.parse(JSON.stringify(outcome).replace(secret, maskMark)) }, outcome.status);
  }
  broken = true;
  const answer = await first.act("{}"), page = await first.history("");
  // The action has run, so the page hears that nobody knows.
  assert.deepEqual([answer, page], [{ status: 500, body: { status: "unknown", message: "The service could not confirm the action." } }, { status: 500, body: { error: "internal" } }]);
  assert.equal(actions.calls.length, answers.length + 1);
  state.change({ name: `Studio ${secret}` });
  assert.deepEqual([first.ended, desk.ended, desk.view.name], [["failed"], [], `Studio ${secret}`]);
  const second = follow(relay, session);
  assert.deepEqual([second.ended, second.raw], [["failed"], []]);
  broken = false;
  // The next page starts anew, also after changes that failed.
  const third = follow(relay, session);
  state.change({ name: "Other" });
  assert.deepEqual([third.view.name, third.gaps, third.ended], ["Other", 0, []]);
  clean([...first.raw, ...second.raw, ...third.raw], "a frame");
  access.stop();
});

test("a door of the relay cannot be taken without saying what is sent and what a refusal is told", () => {
  const time = fakeTime(), state = stateDouble(time.clock), actions = actionDouble(state);
  const access = createAccess({ state: state.provider, actions: actions.provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const mayAct = () => true, why = () => null;
  // @ts-expect-error Without what is sent.
  assert.throws(() => access.relay({ mayAct, why }), /what is sent/);
  // @ts-expect-error Without what a refusal is told.
  assert.throws(() => access.relay({ mayAct, sent: remoteSent }), /what is sent/);
  // Past the compiler too.
  for (const sent of [{}, null, true, ...["view", "page", "answer"].flatMap(part => [{ ...remoteSent, [part]: undefined }, { ...remoteSent, [part]: "a text" }])]) {
    assert.throws(() => access.relay({ mayAct, why, sent: sent as never }), /what is sent/, JSON.stringify(sent));
  }
  for (const other of [null, 5, "a text", {}]) assert.throws(() => access.relay({ mayAct, why: other as never, sent: remoteSent }), /what is sent/, String(other));
  // None of them has taken the place of the real one.
  // Only true lets the history be searched.
  const door = access.relay({ mayAct, why, history: true, sent: { ...remoteSent, search: "yes" as never } }), session = door.begin({ id: "phone", expires: time.clock() + hour })!;
  assert.equal(remoteSent.search, false);
  assert.deepEqual([door.history(session, "search=a").status, door.history(session, "").status], [403, 200]);
});

test("a view that is cut to its size never shows the beginning of a secret", () => {
  const base = stateDouble(() => 1).provider.snapshot();
  const row = (id: string, instruction: string) => ({ id, version: 1, title: "Bake", instruction, alternative: null, report: null, evidence: null, repository: null, milestone: null,
    phase: "running", resources: [], requires: [], changedAt: 1 }) as unknown as TaskView;
  const marker = /… \[\d+ more characters are not shown\]$/;
  let inside = 0;
  for (const sample of samples) {
    // The same length for each, so that every view is cut to 1,024 bytes, at each place in turn.
    const texts = Array.from({ length: sample.length + 40 }, (_, step) => {
      const before = "x ".repeat(600).slice(0, 1_024 - sample.length - 20 + step);
      return { before, text: `${before} ${sample} ${"y ".repeat(2_000)}` };
    });
    const tasks = texts.map(({ text }, step) => row(`t${step}`, text));
    const fitted = fit({ ...base, tasks }, 1_500 * tasks.length);
    const seen = forRemote(fitted);
    texts.forEach(({ before, text }, step) => {
      const shown = seen.tasks[step]!.instruction, local = fitted.tasks[step]!.instruction, kept = local.replace(marker, "");
      assert.match(local, marker);
      assert.ok(text.startsWith(kept));
      assert.equal(Number(/\[(\d+) more/.exec(local)![1]), text.length - kept.length);
      // Either all of it, and then the mask, or not one character.
      assert.match(shown.replace(marker, "").slice(before.length), /^( (\[redacted\][ y]*)?)?$/, `${sample.slice(0, 8)} ${step}`);
      if (kept.length <= before.length + 1 && Math.floor(text.length * 1_024 / text.length) > before.length + 1) inside++;
    });
  }
  assert.ok(inside > 200, String(inside));
  // One inside another, and none at all.
  const nested = "pass" + `word = "${letters} ${secret} ${letters}"`;
  for (let end = 0; end <= nested.length; end++) assert.equal(endBeforeSecret(nested, end), end === nested.length ? end : 0);
  assert.equal(endBeforeSecret("A plain text", 5), 5);
  // The masks run one after the other. A first one can take away the quote that a later one would begin at.
  const chained = `${samples[8]}${"pass" + 'word = "'}----- ${samples[10]}`, second = chained.lastIndexOf("pass");
  for (let end = second + 1; end < chained.length; end++) assert.ok(endBeforeSecret(chained, end) <= second, String(end));
});

test("at the door a view that was cut shows no part of a secret either", async () => {
  const time = fakeTime(), base = stateDouble(time.clock).provider.snapshot();
  const tasks = Array.from({ length: 200 }, (_, index) => ({ id: `t${index}`, version: 1, title: "Bake", alternative: null, report: null, evidence: null, repository: null, milestone: null,
    phase: "running", resources: [], requires: [], changedAt: 1, instruction: `${"x".repeat(960 + index % 64)} ${samples[index % samples.length]} ${"y ".repeat(4_000)}` }) as unknown as TaskView);
  const view = fit({ ...base, tasks }, viewBytes), listeners: Parameters<StateProvider["onDelta"]>[0][] = [];
  const provider: StateProvider = { snapshot: () => view, history: () => ({ entries: [], next: null }), invalidate() {}, close() {}, onDelta: listener => { listeners.push(listener); return () => {}; } };
  const access = createAccess({ state: provider, actions: { capabilities: () => ({}), submit: async () => { throw Error("no"); } }, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const door = access.relay({ mayAct: () => false, why: () => null, sent: remoteSent }), phone = follow(door, door.begin({ id: "phone", expires: time.clock() + hour })!);
  assert.deepEqual([phone.ended, phone.view.tasks.length], [[], 200]);
  for (const { instruction } of phone.view.tasks) assert.match(instruction, /^x{900,}( (\[redacted\][ y]*)?)?… \[\d+ more characters are not shown\]$/);
  access.stop();
});

test("a remote browser cannot search the history, and no answer tells whether a hidden text exists", slow, async t => {
  const f = await assembled(t), { builderId } = await f.team(), far = await doors(t, f), phone = follow(far.door, far.session);
  await f.create({ instruction: `Use ${secret}` });
  confirmed(await f.submit({ kind: "message", to: { kind: "agent", id: builderId }, text: `The token is ${secret}.`, taskId: null, replyTo: null, ackRequested: false, secretConfirmedFor: [builderId] }).catch(error => { throw error; }));
  let asked = 0;
  const { history } = f.app.state;
  f.app.state.history = query => { asked++; return history(query); };
  t.after(() => { f.app.state.history = history; });
  const refused = { status: 403, body: { error: "search" } };
  // Right letters and wrong ones, in every way to write the field.
  for (const query of [`search=${secret.slice(0, 8)}`, "search=zzzz", "search=", "search", "search=%20", "%73earch=a", "s%65arch", "limit=5&search=a", "search=a&search=b", "search=a&unknown=1", `search=${"a".repeat(300)}`, "taskId=x&search=", "&&search=a", "search=+"]) {
    assert.deepEqual(await phone.history(query), refused, query);
    assert.deepEqual(far.door.history(far.session, query), refused, query);
  }
  for (const query of ["Search=a", "search[]=a", " search=a", "unknown=1", `x=${"a".repeat(3_000)}&search=a`]) assert.deepEqual(await phone.history(query), { status: 400, body: { error: "query" } }, query);
  assert.equal(asked, 0);
  // A cursor that somebody wrote carries no search and is answered like any other bad one.
  for (const cursor of ["nonsense", Buffer.from(JSON.stringify({ at: null, after: {}, search: secret })).toString("base64url")]) assert.deepEqual(await phone.history(`cursor=${cursor}`), { status: 500, body: { error: "internal" } });
  assert.equal((await phone.history("importantOnly=true")).status, 200);
  // At this computer it still finds the text.
  const found = far.local.history(far.home, `search=${secret.slice(0, 8)}`).body as HistoryPage;
  assert.equal(found.entries.length, 1);
  assert.equal((far.local.history(far.home, "search=").body as HistoryPage).entries.length > 1, true);
});

test("a refusal names the machine or the proof, and is the same for an agent that is gone and one that never was", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), gone = await f.start(await f.peer(), "Gone", "builder");
  const taskId = await f.delivered();
  await f.step(one, "accept", taskId);
  confirmed(await f.submit({ kind: "revoke", agentId: gone }));
  const far = await doors(t, f), phone = follow(far.door, far.session), never = "0".repeat(8) + gone.slice(8);
  const bodies = (agent: string): { kind: string; [field: string]: unknown }[] => [
    { kind: "session", agentId: agent, confirmed: true, durationMs: sessionPresets[2] }, { kind: "pause", agentId: agent, paused: false },
    { kind: "tier", agentId: agent, tier: "A", confirmed: false }, { kind: "tier", agentId: agent, tier: "C", confirmed: true },
    { kind: "role", agentId: agent, role: "builder", primary: true }, { kind: "role", agentId: agent, role: "builder", primary: false },
    { kind: "replace", agentId: agent, replacementId: sable, evidence: "x", tasks: [] }, { kind: "wake", agentId: agent, enabled: false, perHour: 1 },
    { kind: "handoff", taskId, target: agent, evidence: "x", taskVersion: f.row(taskId).version },
    { kind: "message", to: { kind: "agent", id: agent }, text: "Hi", taskId: null, replyTo: null, ackRequested: false },
    { kind: "message", to: { kind: "group", ids: [agent, sable] }, text: "Hi", taskId: null, replyTo: null, ackRequested: false }
  ];
  const known: Move[] = ["session_unknown", "pause_off", "tier_higher", "tier_higher", "role_primary", "role_other", "replace", "wake_more", "handoff_unknown", "message_elsewhere", "message_elsewhere"];
  for (const [index, body] of bodies(gone).entries()) {
    const other = bodies(never)[index]!, [first, second] = [await phone.act(far.text(body)), await phone.act(far.text(other))];
    assert.equal(JSON.stringify(first), JSON.stringify(second), body.kind);
    assert.deepEqual(first, refusal(remoteRefusalOf(known[index]!)!), body.kind);
    const [begun, again] = [far.begin(far.text(body)), far.begin(far.text(other))];
    assert.equal(begun.ok, again.ok);
    // The same sentence at the prompt.
    if (!begun.ok) assert.equal(JSON.stringify(begun.send), JSON.stringify(again.send));
    if (!begun.ok) assert.deepEqual(begun.send, { type: "refused", ...refusal(remoteRefusalOf(known[index]!)!) });
  }
  assert.deepEqual(await phone.act(far.text({ kind: "freeze", enabled: false })), refusal(remoteProofNeeded));
  assert.equal(remoteProofNeeded, "This needs your passkey or password. This attempt did nothing.");
  assert.deepEqual(await phone.act(far.text({ kind: "forget_folder", folder: "/work" })), refusal("Only at the machine. These limits hold agents back while you are away. This attempt did nothing."));
  // An approval with a hidden text says so. One of a task that is not there has nothing hidden.
  const secretive = await f.create({ instruction: `Use ${secret}` });
  for (const [about, told] of [[secretive, refusal(remoteRefusalOf("approve_hidden")!)], ["nobody", refusal()]] as const) {
    const body = far.text({ kind: "decide", approvalId: "a1", approved: true, note: "x", taskId: about, taskVersion: 1 }), begun = far.begin(body);
    assert.deepEqual(await phone.act(body), told, about);
    assert.ok(!begun.ok);
    assert.deepEqual(begun.send, { type: "refused", ...told }, about);
  }
  // The same for the two other moves that need every text of the task.
  for (const kind of ["verify", "resolve"] as const) for (const [about, told] of [[secretive, refusal(remoteRefusalOf(`${kind}_hidden`)!)], ["nobody", refusal()]] as const) {
    const body = far.text({ kind, evidence: "x", taskId: about, taskVersion: 1 }), begun = far.begin(body);
    assert.deepEqual(await phone.act(body), told, `${kind} ${about}`);
    assert.ok(!begun.ok);
    assert.deepEqual(begun.send, { type: "refused", ...told }, `${kind} ${about}`);
  }
  // What cannot be read, and what is no action of a remote browser, tells nothing.
  for (const body of ["{}", '{"kind":"tier"}', far.text({ kind: "tier", agentId: sable, tier: "C", confirmed: true, more: 1 }), far.text({ kind: "tier", agentId: sable, tier: "C", confirmed: true }).replace("relay:", "local:")]) {
    assert.deepEqual(await phone.act(body), refusal(), body);
    const begun = far.begin(body);
    assert.ok(!begun.ok);
    assert.deepEqual(begun.send, { type: "refused", ...refusal() });
  }
});

test("with a proof, without a sign-in and after a removal the general sentence is all, but for a change that overtook a real proof", slow, async t => {
  const f = await assembled(t), one = await f.peer();
  await f.start(await f.peer(), "Fable", "orchestrator");
  const sable = await f.start(one, "Sable", "builder"), teal = await f.start(await f.peer(), "Teal", "builder", { tier: "C", confirmed: true });
  const taskId = await f.delivered();
  await f.step(one, "accept", taskId);
  const far = await doors(t, f);
  const thaw = () => far.text({ kind: "freeze", enabled: false }), tier = far.text({ kind: "tier", agentId: sable, tier: "C", confirmed: true });
  const handing = () => far.text({ kind: "handoff", taskId, target: teal, evidence: "x", taskVersion: f.row(taskId).version });
  const change = async () => confirmed(await f.submit({ kind: "tier", agentId: sable, tier: f.agent("Sable").tier === "A" ? "B" : "A", confirmed: false }));
  const asked = async (action: object, given: unknown) => far.act(action, given as Proof | null);
  // A proof that fails, one that is used up, a copy, one by hand and one for another action.
  let text = thaw();
  const failed = await far.touch(far.begin(text), text, true);
  assert.ok(!failed.ok);
  assert.deepEqual(failed.send, { type: "refused", ...refusal() });
  const { action, given } = await far.proven(thaw());
  assert.equal((await asked(action, given)).status, 200);
  for (const [what, input, proof] of [["used", action, given], ["a copy", action, Object.freeze({ ...given })], ["by hand", JSON.parse(tier), Object.freeze({ method: "passkey", at: 1 })],
    ["not frozen", action, { method: "passkey", at: 1 }], ["undefined", JSON.parse(tier), undefined], ["for a move at the machine", JSON.parse(tier), (await far.proven(thaw())).given]] as const) {
    assert.deepEqual(await asked(input, proof), refusal(), what);
  }
  // A rule or the task changed after the proof. It is said once, and the same proof is worth nothing then.
  for (const [what, body, overtake] of [["a rule", thaw, change], ["a rule, for an action that names none", handing, change],
    ["the task", handing, async () => confirmed(await f.submit({ kind: "correct", taskId, taskVersion: f.row(taskId).version, instruction: `Another ${taskId}` }))]] as const) {
    const late = await far.proven(body());
    await overtake();
    assert.deepEqual([await asked(late.action, late.given), await asked(late.action, late.given)], [refusal(changedMeanwhile), refusal()], what);
    // Used for something else first, it says nothing.
    const other = await far.proven(body());
    await overtake().catch(() => {});
    assert.deepEqual([await asked(JSON.parse(tier), other.given), await asked(other.action, other.given)], [refusal(), refusal()], what);
  }
  // Between the question and the touch, and with a version that is old before it.
  text = thaw();
  const begun = far.begin(text);
  await change();
  const early = await far.touch(begun, text);
  assert.ok(!early.ok);
  assert.deepEqual(early.send, { type: "refused", ...refusal(changedMeanwhile) });
  for (const stale of [text, handing().replace(/"taskVersion":\d+/, '"taskVersion":1')]) {
    const old = far.begin(stale);
    assert.ok(!old.ok);
    assert.deepEqual([old.why, old.send], ["stale", { type: "refused", ...refusal(changedMeanwhile) }]);
  }
  // Too late is no change, and says nothing of one that came as well.
  text = thaw();
  const slowly = far.begin(text), done = await far.proven(thaw()), again = far.begin(text);
  assert.ok(slowly.ok && again.ok);
  await change();
  f.time.advance(120_001);
  assert.deepEqual(await asked(done.action, done.given), refusal());
  const over = await far.touch(again, text);
  assert.ok(!over.ok);
  assert.deepEqual(over.send, { type: "refused", ...refusal() });
  // A locked page has no session.
  const locked = far.begin(tier, { ...far.tab, session: null });
  assert.ok(!locked.ok);
  assert.deepEqual(locked.send, { type: "refused", ...refusal() });
  // Removed in the turn before the door looks, with a proof that a change has overtaken as well.
  const last = await far.proven(thaw());
  text = thaw();
  const parting = far.begin(text);
  await change();
  const plain = far.act(JSON.parse(tier), null), withProof = far.act(last.action, last.given), removing = far.of.state.remove(id(1));
  assert.deepEqual([await plain, await withProof], [refusal(), refusal()]);
  await removing;
  // The rule is another one here too, but the browser is gone.
  const gone = await far.touch(parting, text);
  assert.ok(!gone.ok);
  assert.deepEqual(gone.send, { type: "refused", ...refusal() });
  assert.deepEqual([far.proofs.why(JSON.parse(tier), far.session, null), far.proofs.why(null as never, null as never, null)], [null, null]);
  // The session is over: not even that.
  far.door.end(far.session);
  assert.equal((await far.act(JSON.parse(tier), null)).status, 401);
});

test("the door passes on a fixed sentence and nothing else, and asks only after a no", async () => {
  const sentence = remoteRefusalOf("grant")!;
  assert.deepEqual([isRefusal(sentence), isRefusal(changedMeanwhile), isRefusal(general), isRefusal(null)], [true, true, false, false]);
  const cases: [string, unknown, string][] = [["a sentence", () => sentence, sentence], ["nothing", () => null, general], ["another text", () => `Sable ${secret}`, general], ["more than one", () => `${sentence} Sable`, general],
    ["a throw", () => { throw Error("SECRET cause"); }, general], ["a promise", async () => sentence, general], ["a promise that fails", async () => { throw Error("later"); }, general],
    ["an object", () => ({ toString: () => sentence }), general], ["a boxed text", () => Object(sentence), general], ["never", () => new Promise(() => {}), general]];
  for (const [what, why, message] of cases) {
    const time = fakeTime(), state = stateDouble(time.clock), actions = actionDouble(state);
    const access = createAccess({ state: state.provider, actions: actions.provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
    let asked = 0, allowed: unknown = false, ends = false;
    const door = access.relay({ mayAct: () => { if (ends) door.end(session); return allowed as boolean; }, why: (...given) => { asked++; return (why as Why)(...given); }, sent: remoteSent });
    const session = door.begin({ id: "phone", expires: time.clock() + hour })!, act = () => door.submit(session, { value: {} }, () => {}, null);
    assert.deepEqual(await act(), refusal(message), what);
    allowed = "true";
    assert.deepEqual(await act(), refusal(message), what);
    assert.equal(asked, 2);
    allowed = true;
    assert.equal((await act()).status, 200);
    // A session that ended while the rule was asked hears nothing.
    [allowed, ends] = [false, true];
    assert.deepEqual(await act(), refusal(), what);
    assert.equal(asked, 2);
    assert.equal(actions.calls.length, 1);
    access.stop();
  }
});

// The same sequence each time.
function dice(seed: number) {
  return (most: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(seed / 2_147_483_648 * most); };
}

test("after 500 random changes of the real stores the view from deltas is the one that a new page gets", slow, async t => {
  const f = await assembled(t, { runsFrom: { node: `${home}/bin/node`, checkout: home } }), roll = dice(7);
  await f.start(await f.peer(), "Fable", "orchestrator");
  const agents = [await f.start(await f.peer(), "Sable", "builder"), await f.start(await f.peer(), hiddenName, "builder"), await f.start(await chat(f), "Iris", "reviewer")];
  const far = await doors(t, f), pages = [follow(far.door, far.session), follow(far.door, far.session)];
  const pick = <T>(list: readonly T[]) => list[roll(list.length)]!;
  const fresh = () => JSON.parse(JSON.stringify(forRemote(f.view()))) as WorkspaceView;
  let changes = 0, before = f.view().version;
  const steps: (() => Promise<unknown>)[] = [
    async () => { if (f.view().tasks.length < 40) await f.create({ title: `T ${pick(["plain", secret])}`, instruction: pick(["Do it", `Use ${secret}`]), resources: [] }); },
    async () => { const open = f.view().tasks.filter(item => item.phase === "created"); if (open.length > 5) await f.operate("cancel", pick(open).id); },
    async () => { const open = f.view().tasks.filter(item => item.phase === "created"); if (open.length) await f.operate("correct", pick(open).id, { instruction: `Now ${pick(["this", secret])} ${changes}` }); },
    () => f.submit({ kind: "pause", agentId: pick(agents), paused: roll(2) === 0 }),
    () => f.submit({ kind: "tier", agentId: pick(agents), tier: pick(["A", "B"]), confirmed: false }),
    () => f.submit({ kind: "route", from: pick(["builder", "reviewer"]), to: pick(["builder", "reviewer"]), tier: pick(["A", "B", "C", null]) }),
    () => f.submit({ kind: "chain", limit: 5 + roll(9) }), () => f.submit({ kind: "wake_total", perHour: 5 + roll(9) }),
    () => f.submit({ kind: "message", to: { kind: "agent", id: agents[2]! }, text: `Hello ${changes}`, taskId: null, replyTo: null, ackRequested: false })
  ];
  for (let tries = 0; changes < 500 && tries < 3_000; tries++) {
    await pick(steps)();
    const { version } = f.view();
    changes += version - before;
    before = version;
    if (tries % 25 === 0) for (const page of pages) assert.deepEqual({ ...page.view, now: 0 }, { ...fresh(), now: 0 });
  }
  assert.ok(changes >= 500, String(changes));
  for (const page of pages) assert.deepEqual([{ ...page.view, now: 0 }, page.gaps, page.ended], [{ ...fresh(), now: 0 }, 0, []]);
  clean(pages.flatMap(page => page.raw), "a frame");
});

test("pages that join after changes that no remote page saw follow without a gap, one or two at once", async () => {
  const time = fakeTime(), state = stateDouble(time.clock);
  const access = createAccess({ state: state.provider, actions: actionDouble(state).provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const local = access.local(() => true), relay = access.relay({ mayAct: () => false, why: () => null, history: true, sent: remoteSent });
  const session = relay.begin({ id: "phone", expires: time.clock() + hour })!, desk = follow(local, access.exchange(access.mint())!.session);
  const agent = (name: string, folder = "/work/a") => ({ id: "a", name, claims: { client: "codex", version: null, folder, wake: "none" }, capabilities: {} }) as unknown as Agent;
  let step = 0;
  const change = (more: Partial<WorkspaceView> = {}) => state.change({ name: `Studio ${++step}`, agents: [agent(`Sable ${step} ${secret}`)], ...more });
  const same = (page: ReturnType<typeof follow>, what: string) =>
    assert.deepEqual([{ ...page.view, now: 0 }, page.gaps, page.ended], [{ ...JSON.parse(JSON.stringify(forRemote(state.provider.snapshot()))), now: 0 }, 0, []], what);
  const open = (count: number) => Array.from({ length: count }, () => follow(relay, session, false));
  for (const count of [1, 2]) for (const between of [false, true]) for (const left of ["a page that was there before", "nobody before"]) {
    const what = `${count} ${between} ${left}`;
    if (left.startsWith("a page")) { const [earlier] = open(1); earlier!.line.start(); change(); same(earlier!, what); earlier!.line.closed(); }
    // Only the page at this computer sees these.
    for (let i = 0; i < 3; i++) change({ routes: [{ from: "builder", to: "builder", tier: i ? "A" : "B" }] });
    const pages = open(count);
    // Joined, and without a view yet.
    change();
    for (const page of pages) { page.line.start(); if (between) change(); }
    for (const page of pages) same(page, what);
    for (let i = 0; i < 3; i++) { change(); for (const page of pages) same(page, what); }
    // A row that goes and comes back.
    state.change({ agents: [] });
    change();
    // Nothing that they may see but the version. It is sent, or the next one would leave a gap.
    const sent = pages[0]!.raw.length;
    state.change({ runsFrom: { node: `${home}/${step}`, checkout: home } });
    assert.equal(pages[0]!.raw.length, sent + 1);
    assert.deepEqual((JSON.parse(pages[0]!.raw.at(-1)!) as { delta: Delta }).delta.set, { version: state.version });
    state.change({ agents: [agent(`Sable ${step} ${secret}`, `/work/${step}/a`)] });
    // The snapshot that one of them asks for changes nothing for the others.
    pages[0]!.line.receive(JSON.stringify({ type: "resync" }));
    change();
    for (const page of pages) { same(page, what); clean(page.raw, what); page.line.closed(); }
  }
  assert.deepEqual([{ ...desk.view, now: 0 }, desk.gaps], [{ ...JSON.parse(JSON.stringify(state.provider.snapshot())), now: 0 }, 0]);
  access.stop();
});
