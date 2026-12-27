// Receiving (AR7, slice 5b): the switch for each computer, the received folder and its actions.
// The home, its Downloads and everything in them are folders of the test.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Machine } from "../dashboard/src/contracts.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { receivedRefusals } from "../dashboard/src/shared/received.js";
import type { TransferRow } from "../dashboard/src/shared/transfer.js";
import { prepareReceiving, type ReceivingControls } from "../src/dashboard/actions/receiving.js";
import type { Step } from "../src/dashboard/actions/tasks.js";
import { asksOnScreen, createReceivedDesk, type ReceivedDeskOptions } from "../src/dashboard/transfer/received-desk.js";
import { createReceives, type Marks } from "../src/dashboard/transfer/receives.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { call, json } from "./ar4-host-support.js";
import { meanwhile } from "./ar12-machines-kit.js";
import { mark, ownOf, unmark } from "./ar12-own-kit.js";
import { marked } from "./ar12-own-liar-kit.js";
import { settle } from "./ar12-text-kit.js";
import { denied } from "./ar7-desk-kit.js";
import { file, honest, mac, need, offer, service } from "./ar7-received-kit.js";
import { lookers, receiving, receivingActions, unnamedPart } from "./ar7-receiving-kit.js";

const slow = { timeout: 120_000 };
const uuid = "00000000-0000-4000-8000-000000000000";
const usable = (state: string) => assert.ok(state === "ready" || state === "space", state);

test("receiving is off for each computer, and nothing looks at the disk before he does something", slow, async t => {
  const seen = lookers(t), f = await receiving(t), { away, host, hostId } = f;
  await away.restart();
  await settle(100);
  assert.deepEqual([f.from().on, f.from().changedAt, away.app.receives.isOn(hostId)], [false, null, false]);
  const { state, path, problem, proposed, testedAt, testing, look } = f.received();
  assert.deepEqual([state, path, problem!.code, proposed, testedAt, testing, look], ["off", null, "off", f.place, null, false, null]);
  assert.deepEqual([seen.count, readdirSync(f.downloads)], [0, []]);
  await until(() => f.from().bar === null, "both marks after the start");
  // The first switch makes the folder, and the other direction stays off.
  confirmed(await f.flip(true));
  assert.ok(seen.count > 0 && existsSync(f.place));
  await f.quiet();
  assert.equal(away.app.receives.isOn(hostId), true);
  assert.deepEqual([f.from().on, f.from().bar, f.from().changedAt], [true, null, away.time.clock()]);
  assert.deepEqual([f.received().path, f.received().proposed], [f.place, null]);
  usable(f.received().state);
  assert.equal(host.app.receives.isOn(f.awayId), false);
  assert.equal(host.view().received!.path, null);
  // Nothing but the test ran in it, and that left nothing.
  assert.deepEqual(readdirSync(f.place), []);
});

test("each way off works, and only he switches it on again", slow, async t => {
  const f = await receiving(t), { away, host, hostId, awayId } = f, isOn = () => away.app.receives.isOn(hostId);
  // The marks count on the page as soon as the other computer is heard. To switch it on, that one also has to have confirmed what this one
  // said, and only the clock of the test sends that again when it got lost. So this waits for what the action itself looks at.
  const both = () => meanwhile([host, away], () => ownOf(away, hostId).counts && ownOf(host, awayId).counts && away.app.receives.bar(hostId) === null, "both marks");
  const db = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite")), rows = () => db.prepare("SELECT * FROM dash_receives").all().length;
  t.after(() => db.close());
  // Soon after a start one connection can take the place of another. Meanwhile an on is refused, and he tries again.
  const on = async () => {
    for (let tries = 1; ; tries++) {
      await both();
      const said = await f.flip(true);
      if (said.status === "confirmed") return f.quiet();
      assert.ok(tries < 20, "Timed out waiting for a connection that stays");
      refused(said, "unavailable");
    }
  };
  // What does not switch it off.
  await f.on();
  assert.equal(rows(), 1);
  for (const enabled of [true, false]) confirmed(await away.submit({ kind: "freeze", enabled }));
  await away.restart();
  assert.equal(isOn(), true, "while the link is down");
  await both();
  rmSync(f.place, { recursive: true });
  confirmed(await away.submit({ kind: "received_check" }));
  assert.deepEqual([f.received().state, isOn(), f.from().on], ["missing", true, true]);
  mkdirSync(f.place);
  // His switch, also from an old view, and twice.
  confirmed(await away.submit({ kind: "receive_from", machineId: hostId, enabled: false, path: null, policyVersion: 1 }));
  assert.deepEqual([isOn(), f.from().bar], [false, null]);
  confirmed(await f.flip(false));
  // The mark here, the mark there. New ones bring nothing back, and a start does not either.
  for (const [what, off] of [["the mark here", () => unmark(away, hostId)], ["the mark there", () => unmark(host, awayId)]] as const) {
    await on();
    assert.equal(isOn(), true);
    confirmed(await off());
    // The other computer may have to wait before it tells of its mark, by the clock of the test.
    await meanwhile([host, away], () => !isOn(), what);
    assert.deepEqual([f.from().on, f.from().bar], [false, "not_own"], what);
    // Not only passed over: nothing of it is left.
    await until(() => rows() === 0, `the end of the row, ${what}`);
    refused(await f.flip(true), "unavailable");
    await meanwhile([host, away], () => !ownOf(away, hostId).here && !ownOf(host, awayId).here, "the end of the old marks");
    confirmed(await mark(away, hostId));
    confirmed(await mark(host, awayId));
    await both();
    assert.deepEqual([isOn(), f.from().bar], [false, null], what);
    await away.restart();
    await both();
    assert.equal(isOn(), false, `${what}, after a start`);
  }
  // The pairing.
  await on();
  confirmed(await away.submit({ kind: "device", machineId: hostId, action: "revoke", fingerprint: null }));
  assert.equal(isOn(), false);
  assert.equal(away.view().receives!.some(row => row.on), false);
  refused(await f.flip(true), "unavailable");
});

// The switch alone, with computers and marks that the test sets.
function switches(t: Pick<TestContext, "after">) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const facts = { marks: { mine: "1", theirs: "2" } as Marks | null, key: "key-1" as string | null, trust: "paired" as Machine["trust"], counts: true, available: true };
  const receives = () => createReceives({ db,
    devices: { capability: () => ({ available: facts.available }), list: () => [{ id: "me", host: true, trust: "paired", fingerprint: "own" }, { id: "studio", host: false, trust: facts.trust, fingerprint: facts.key }] as Machine[] },
    own: { marks: () => facts.marks, counts: () => facts.counts } });
  const inStep = (run: () => void) => { db.exec("BEGIN"); try { run(); db.exec("COMMIT"); } catch (error) { db.exec("ROLLBACK"); throw error; } };
  const rows = () => db.prepare("SELECT * FROM dash_receives").all();
  return { db, facts, receives, inStep, rows, it: receives() };
}

test("the switch is bound to the key and to both marks, also when nothing swept meanwhile", t => {
  const f = switches(t), on = () => f.inStep(() => f.it.switchOn("studio", 5));
  assert.throws(() => f.it.switchOn("studio", 5), /cannot/);
  for (const [name, value, bar] of [["marks", null, "not_own"], ["counts", false, "not_connected"], ["key", null, "pairing"], ["trust", "revoked", "pairing"], ["available", false, "pairing"]] as const) {
    const before = f.facts[name];
    Object.assign(f.facts, { [name]: value });
    assert.deepEqual([f.it.bar("studio"), f.it.boundTo("studio")], [bar, null], name);
    assert.throws(on, /cannot/, name);
    Object.assign(f.facts, { [name]: before });
  }
  assert.equal(f.it.bar("me"), "pairing");
  assert.equal(f.it.bar("nobody"), "pairing");
  on();
  assert.deepEqual([f.it.isOn("studio"), f.it.sweep(), f.it.view()], [true, false, [{ machine: "studio", on: true, changedAt: 5, bar: null }]]);
  // The link may be down.
  f.facts.counts = false;
  assert.deepEqual([f.it.isOn("studio"), f.it.sweep()], [true, false]);
  f.facts.counts = true;
  const [row] = f.rows();
  for (const change of [{ key: "key-2" }, { marks: { mine: "3", theirs: "2" } }, { marks: { mine: "1", theirs: "4" } }, { marks: null }, { trust: "revoked" }] as Partial<typeof f.facts>[]) {
    const before = { ...f.facts };
    Object.assign(f.facts, change);
    // At once, before any sweep, and for a service that starts now.
    assert.deepEqual([f.it.isOn("studio"), f.receives().isOn("studio"), f.it.view()[0]?.on ?? false], [false, false, false], JSON.stringify(change));
    assert.deepEqual([f.it.sweep(), f.rows()], [true, []]);
    // An old row that somebody puts back does nothing for the new marks.
    f.db.prepare("INSERT INTO dash_receives VALUES (?,?,?,?,?)").run(...Object.values(row!));
    assert.equal(f.receives().isOn("studio"), false);
    f.db.exec("DELETE FROM dash_receives");
    Object.assign(f.facts, before);
    assert.equal(f.it.isOn("studio"), false);
    on();
  }
  assert.deepEqual([f.it.switchOff("studio"), f.it.switchOff("studio"), f.it.isOn("studio")], [true, false, false]);
  // While pairing is off nothing is taken, and the switch is as it was after that.
  on();
  f.facts.available = false;
  assert.deepEqual([f.it.isOn("studio"), f.it.sweep(), f.it.view()], [false, false, [{ machine: "studio", on: false, changedAt: null, bar: "pairing" }]]);
  f.facts.available = true;
  assert.deepEqual([f.it.isOn("studio"), f.it.view()[0]!.on, f.it.switchOff("studio")], [true, true, true]);
  // What is undone is not shown.
  assert.throws(() => f.inStep(() => { f.it.switchOn("studio", 6); assert.equal(f.it.view()[0]!.on, true); throw Error("undone"); }), /undone/);
  assert.deepEqual([f.it.view()[0]!.on, f.it.isOn("studio")], [false, false]);
});

test("the switch is refused for another folder, old rules and a folder that cannot be used, and nothing is stored", slow, async t => {
  const f = await receiving(t), { away, hostId } = f;
  const off = () => { assert.deepEqual([f.from().on, f.received().path, f.received().proposed], [false, null, f.place]); };
  assert.match(refused(await f.flip(true, join(f.home, "Downloads", "Another")), "stale").message, /another one/);
  assert.match(refused(await f.flip(true, null), "invalid").message, /Name/);
  refused(await away.submit({ kind: "receive_from", machineId: hostId, enabled: true, path: f.place, policyVersion: 1 }), "stale");
  refused(await away.submit({ kind: "receive_from", machineId: "f".repeat(32), enabled: true, path: f.place }), "unavailable");
  refused(await away.submit({ kind: "receive_from", machineId: away.view().machines.find(item => item.host)!.id, enabled: true, path: f.place }), "unavailable");
  off();
  assert.deepEqual(readdirSync(f.downloads), []);
  // It lies in a project now, has something in it, or cannot be made at all.
  f.put(join(f.downloads, "package.json"));
  assert.equal(refused(await f.flip(true), "unavailable").message, receivedRefusals.project);
  rmSync(join(f.downloads, "package.json"));
  f.put(join(f.place, "something"));
  assert.equal(refused(await f.flip(true), "unavailable").message, receivedRefusals.filled);
  rmSync(f.place, { recursive: true });
  renameSync(f.downloads, f.at("aside"));
  assert.equal(refused(await f.flip(true), "unavailable").message, receivedRefusals.missing);
  off();
  renameSync(f.at("aside"), f.downloads);
  confirmed(await f.flip(true));
  await f.quiet();
  // A chosen folder is tested again at each switch.
  confirmed(await f.flip(false));
  rmSync(f.place, { recursive: true });
  assert.equal(refused(await f.flip(true), "unavailable").message, receivedRefusals.missing);
  assert.equal(f.from().on, false);
});

test("what changes while the folder is tested undoes the switch", async t => {
  const f = switches(t), changes: [string, () => void][] = [
    ["a new mark", () => { f.facts.marks = { mine: "1", theirs: "9" }; }], ["a mark less", () => { f.facts.marks = null; }], ["a new key", () => { f.facts.key = "key-9"; }], ["the link", () => { f.facts.counts = false; }],
    ["the rules", () => { policy.version = 2; }], ["the folder", () => { shown = "/elsewhere"; }], ["an off", () => { f.it.switchOff("studio"); }], ["nothing", () => {}]
  ];
  let shown = "/place", policy = { version: 1, frozen: false };
  for (const [what, change] of changes) {
    Object.assign(f.facts, { marks: { mine: "1", theirs: "2" }, key: "key-1", counts: true });
    shown = "/place";
    policy = { version: 1, frozen: false };
    const controls = { folder: { shown: () => shown, async ready() { await settle(1); change(); return null; } }, from: f.it, nameOf: () => "Studio" } as unknown as ReceivingControls;
    const step = await prepareReceiving({ kind: "receive_from", operationId: "o", expectedVersion: 1, machineId: "studio", enabled: true, path: "/place", policyVersion: 1 }, controls, () => {});
    const run = () => f.inStep(() => { step({ tx: { now: 7, policy: () => policy } } as unknown as Step); });
    if (what === "nothing") run(); else assert.throws(run, Error, what);
    assert.equal(f.it.isOn("studio"), what === "nothing", what);
  }
});

test("no action on receiving works for a chat, a guest, another computer or a page without its proof", slow, async t => {
  const f = await receiving(t), { away, hostId, iris } = f, guest = await away.peer(), before = JSON.stringify([f.from(), f.received(), away.view().transferLimit]);
  const bodies: Record<string, object> = {
    receive_from: { machineId: hostId, enabled: true, path: f.place }, received_look: { path: f.place }, received_check: {},
    received_choose: { lookId: uuid, path: f.place, filled: true, endRunning: true }, received_reserve: { bytes: 5_000_000_000 },
    received_name: { partId: uuid }, received_delete: { partId: uuid }, transfer_limit: { limit: 1_000 }, folder_check: { folderId: uuid }
  };
  const { origin } = away.session.write, { version: expectedVersion, policyVersion } = away.view();
  for (const [kind, body] of Object.entries(bodies)) {
    assert.ok((await iris.call(kind, body)).error, kind);
    assert.ok((await guest.call({ op: kind, ...body })).error, kind);
    for (const headers of [{}, { origin }, { ...away.session.write, "x-agentrelay-proof": "wrong" }] as Record<string, string>[])
      assert.notEqual((await call(away.app, paths.intents, json({ operationId: `no-${kind}`, expectedVersion, policyVersion, kind, ...body }, headers))).status, 200, kind);
  }
  await settle(100);
  assert.equal(JSON.stringify([f.from(), f.received(), away.view().transferLimit]), before);
  assert.deepEqual(readdirSync(f.downloads), []);
  // The frames of another computer of his, which says what it wants.
  const other = await marked(t);
  for (const [kind, body] of Object.entries(bodies)) other.line.tell({ op: kind, v: 1, ...body });
  await settle(100);
  assert.equal(other.f.view().receives!.some(row => row.on), false);
  assert.deepEqual([other.f.view().received!.path, other.f.view().transferLimit!.limit], [null, 100]);
});

// Every text in a value, with the way to it.
function texts(value: unknown, at = ""): [string, string][] {
  if (typeof value === "string") return [[at, value]];
  if (Array.isArray(value)) return value.flatMap(item => texts(item, `${at}[]`));
  return value && typeof value === "object" ? Object.entries(value).flatMap(([name, item]) => texts(item, at ? `${at}.${name}` : name)) : [];
}

test("only the received folder and the one that would be made have a path in the view, and no history or receipt has one", slow, async t => {
  const away = await receivingActions(t), root = /ar7-received-/, place = away.view().received!.path!, next = join(place, "..", "AgentRelay");
  assert.match(place, root);
  confirmed(await away.submit({ kind: "received_look", path: next }));
  // Fields that can hold a path, and in them no more than those two.
  const view = away.view(), found = texts(view.received).filter(([, text]) => root.test(text) || text.includes("/"));
  assert.deepEqual(found.sort(), [["look.given", next], ["look.path", next], ["path", place]]);
  const { received: _, ...others } = view;
  assert.doesNotMatch(JSON.stringify(others), root);
  const rows = away.app.actions.audit(null, 50), { entries } = await away.history("?limit=50");
  for (const kind of ["receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "transfer_limit"])
    assert.ok(rows.some(row => row.kind === kind) && entries.some(entry => entry.action === kind), kind);
  // Refusals too.
  for (const path of [join(place, "nothing", "here"), join(place, "..", "..", ".ssh"), "Rock"])
    assert.doesNotMatch(refused(await away.submit({ kind: "received_look", path }), "unavailable").message, /Rock|\.ssh|nothing|\/|ar7-/);
  const kept = JSON.stringify([away.app.actions.audit(null, 50), (await away.history("?limit=50")).entries]);
  for (const word of ["Rock", "Hill", "Other", "Downloads", "/users/", ".ssh"]) assert.ok(!kept.includes(word), word);
  assert.doesNotMatch(kept, root);
});

test("the names in the received view are names, never a way to them", slow, async t => {
  const f = desk(t);
  await f.use();
  const id = await f.part([file(9, "Rock.txt")]);
  mkdirSync(join(f.place, ".incoming-strange", "in", "it"), { recursive: true });
  await f.actions.check();
  await f.quiet();
  const { unnamed, strange } = f.view(), found = texts(f.view()).filter(([, text]) => text.includes("/"));
  assert.deepEqual([unnamed.map(row => [row.id, row.name]), found], [[[id, "Rock.txt"]], [["path", f.place]]]);
  assert.ok(strange.length <= 20 && strange.every(name => !name.includes("/")));
});

test("the other computer learns nothing of the folder or the switch", slow, async t => {
  const f = await receiving(t), { host } = f, heard: unknown[] = [];
  host.app.devices.onMessage((_, body) => { heard.push(body); });
  await f.on();
  confirmed(await f.away.submit({ kind: "received_check" }));
  await settle(100);
  // Its own received folder would be made at the same place, because both have the home of this test.
  const { received: _, ...others } = host.view();
  assert.doesNotMatch(JSON.stringify([heard, others]), /ar7-received-|Downloads/);
  assert.equal(host.view().receives!.some(row => row.on), false);
});

// The folder for the page over the real one. An action waits as long as in the program, because each one
// starts processes and the computer can be busy. Only a test of a late answer takes a short time.
const short = { limits: { answer: 2_000 } };
function desk(t: TestContext, options: Partial<ReceivedDeskOptions> = {}) {
  const made = service(t), news = { count: 0 }, lists = new Map<string, TransferRow[]>(), { received } = made;
  // The cleaning and the weighing go on after the test of the folder.
  let after = 0;
  const seen = <A extends unknown[], R>(work: (...given: A) => Promise<R>) => (...given: A) => { after++; return work(...given).finally(() => { after--; }); };
  const it = createReceivedDesk({ received: { ...received, clean: seen(received.clean), weighAll: seen(received.weighAll) }, places: made.places, clock: () => made.time.now, accepted: ({ machine, id }) => lists.get(`${machine}/${id}`) ?? null, changed() { news.count++; }, ...options });
  t.after(() => it.close());
  const view = () => it.view(), quiet = async () => { await settle(50); await until(() => !view().testing && !after, "the test and what follows it"); };
  // A transfer from the other computer: its list, and all of its files or none.
  async function part(rows = [file(9, "Rock.txt")], whole = true) {
    const given = offer(rows), { id } = need(await made.received.accept(given));
    lists.set(`${given.machine}/${given.transfer}`, rows);
    if (whole) need(await made.received.write(id, rows, honest));
    return id;
  }
  async function looked(path: string) {
    const show = await it.actions.look(path);
    assert.equal(typeof show, "function", JSON.stringify(show));
    (show as () => void)();
    return view().look!;
  }
  return { ...made, it, view, news, quiet, part, looked, actions: it.actions, async use() { assert.equal(await it.actions.ready(made.place), null); await quiet(); } };
}
const words = (answer: unknown) => { denied(answer); return (answer as { words: string }).words; };

test("a folder that does not answer in time stores nothing, and he decides again", slow, async t => {
  const f = desk(t, short), hang = f.at("hang");
  writeFileSync(hang, "");
  assert.equal(words(await f.actions.ready(f.place)), mac ? asksOnScreen : "The folder did not answer in time. Try again later.");
  rmSync(hang);
  await settle(1_000);
  // The answer that came too late changes nothing.
  assert.deepEqual([f.view().path, f.view().state, f.received.setting().path], [null, "off", null]);
  await f.use();
  usable(f.view().state);
  writeFileSync(hang, "");
  assert.equal(denied(await f.actions.ready(f.place)), "unavailable");
  await f.quiet();
  assert.deepEqual([f.view().state, f.view().problem?.code, f.view().path], ["waiting", "slow", f.place]);
  assert.equal(denied(await f.actions.look(f.at("users", "me", "work", "in"))), "unavailable");
  // A test takes as long as it takes, and the action does not wait for it.
  assert.equal(await f.actions.check(), null);
  assert.equal(f.view().testing, true);
  await until(() => !f.view().testing, "the end of the test", 15_000);
  assert.equal(f.view().state, "waiting");
  rmSync(hang);
  await f.actions.check();
  usable(f.view().state);
  assert.ok(f.news.count > 0);
});

test("the page sees what became of the folder, and what lies in it", slow, async t => {
  const f = desk(t);
  assert.equal(denied(await f.actions.check()), "unavailable");
  await f.use();
  const good = await f.actions.check() as { words: string };
  assert.match(good.words, /^The received folder was tested\. /);
  await f.quiet();
  assert.deepEqual([f.view().holds, f.view().strange, f.view().testedAt], [null, [], f.time.now]);
  const id = await f.part();
  assert.equal(await f.actions.name(id), true);
  await until(() => f.view().holds, "the weight of what lies there");
  assert.deepEqual(f.view().holds, { transfers: 1, bytes: 9, oldest: f.time.now, whole: true });
  // The folder goes away and comes back.
  renameSync(f.place, f.at("aside"));
  assert.match((await f.actions.check() as { words: string }).words, /not there/);
  assert.equal(f.view().state, "missing");
  renameSync(f.at("aside"), f.place);
  await f.actions.check();
  usable(f.view().state);
  // Another start of the service says that it does not know yet, and looks by itself.
  const next = createReceivedDesk({ received: f.again(), places: f.places, clock: () => f.time.now, accepted: () => null, changed() {} });
  assert.deepEqual([next.view().state, next.view().problem, next.view().testedAt], ["waiting", null, null]);
  await next.open();
  usable(next.view().state);
  await f.quiet();
});

test("the folder is moved in two steps, and what arrived stays in the old one", slow, async t => {
  const f = desk(t), next = join(f.home, "Received"), move = (id: string, path = next, filled = false, end = false) => f.actions.choose(id, path, filled, end);
  await f.use();
  f.put(join(f.place, "kept.txt"));
  assert.equal(denied(await move(uuid)), "stale");
  const look = await f.looked(next);
  assert.deepEqual([look.given, look.path, look.there, look.filled, existsSync(next)], [next, next, false, false, false]);
  assert.equal(denied(await move(look.id, join(f.home, "Elsewhere"))), "stale");
  f.time.now += 600_001;
  assert.equal(denied(await move(look.id)), "stale");
  assert.equal(f.view().path, f.place);
  // Something came into it meanwhile, and only his yes takes it.
  const again = await f.looked(next);
  f.put(join(next, "own.txt"));
  assert.equal(words(await move(again.id)), receivedRefusals.filled);
  assert.equal(await move(again.id, next, true), null);
  assert.deepEqual([f.view().path, f.view().look, f.view().proposed], [next, null, null]);
  assert.deepEqual([readFileSync(join(f.place, "kept.txt"), "utf8"), existsSync(join(next, "own.txt"))], ["some text", true]);
  // A look at a closed or a wide place gives no way to choose it.
  for (const path of [f.home, join(f.home, "Library", "x"), "Received"]) assert.equal(denied(await f.actions.look(path)), "unavailable");
  await f.quiet();
});

test("a running transfer holds the folder until he says that it ends, and one without a name always does", slow, async t => {
  const f = desk(t), next = join(f.home, "Received");
  await f.use();
  const open = await f.part([file(9, "Rock.txt")], false), look = await f.looked(next);
  assert.equal(words(await f.actions.choose(look.id, next, false, false)), receivedRefusals.running);
  assert.deepEqual([f.view().path, f.received.parts().map(({ id }) => id)], [f.place, [open]]);
  assert.equal(await f.actions.choose(look.id, next, false, true), null);
  await f.quiet();
  assert.deepEqual([f.view().path, f.received.parts(), readdirSync(f.place)], [next, [], []]);
  const full = await f.part(), back = await f.looked(f.place);
  assert.equal(denied(await f.actions.choose(back.id, f.place, true, true)), "conflict");
  assert.deepEqual([f.view().path, f.view().unnamed.map(({ id }) => id)], [next, [full]]);
});

test("a transfer without a final name gets it or is deleted, and only such a one", slow, async t => {
  const f = desk(t);
  await f.use();
  const [one, two, three] = [await f.part(), await f.part([file(4, "Hill.txt")]), await f.part([file(5, "Moss.txt")], false)];
  assert.deepEqual(f.view().unnamed.map(({ id, name, files, bytes }) => [id, name, files, bytes]).sort(), [[one, "Rock.txt", 1, 9], [two, "Hill.txt", 1, 4]].sort());
  for (const id of [uuid, three]) for (const run of [f.actions.name, f.actions.remove]) assert.equal(denied(await run(id)), "unknown_target");
  // Something was put into it, so it is not what was accepted.
  writeFileSync(join(f.place, `.incoming-${two}`, "more"), "");
  assert.equal(words(await f.actions.name(two)), receivedRefusals.differs);
  assert.equal(await f.actions.name(one), true);
  assert.equal(denied(await f.actions.remove(one)), "unknown_target");
  assert.equal(await f.actions.remove(two), true);
  await f.quiet();
  assert.deepEqual([f.view().unnamed, readdirSync(f.place).filter(name => !name.includes(three)).length], [[], 1]);
  await until(() => f.view().holds, "the weight of what lies there");
  assert.equal(f.view().holds!.transfers, 1);
});

test("without its list a transfer can only be deleted, and the free space has a least", slow, async t => {
  const f = desk(t, { accepted: () => null });
  await f.use();
  const id = await f.part();
  assert.match(words(await f.actions.name(id)), /only be deleted/);
  assert.equal(await f.actions.remove(id), true);
  for (const bytes of [1, 4_999_999_999, 1.5]) assert.equal(denied(f.actions.setReserve(bytes)), "invalid");
  assert.equal(f.actions.setReserve(6_000_000_000), null);
  assert.equal(f.view().reserve, 6_000_000_000);
  await f.quiet();
});

test("on Windows the view says that receiving is off, not that a check is missing, and proposes nothing", () => {
  const it = createReceivedDesk({ received: { setting: () => ({ path: null, reserve: 1 }), shown: () => ({ path: null, reserve: 1, unnamed: [] }) } as unknown as ReceivedDeskOptions["received"],
    places: { system: "win32", home: "C:\\Users\\me" }, clock: () => 1, accepted: () => null, changed() {} });
  const { state, problem, proposed } = it.view();
  assert.deepEqual([state, problem!.code, proposed, it.actions.shown()], ["off", "off", null, null]);
});

test("an off wins over an on that still waits for the folder", slow, async t => {
  const f = await receiving(t), { away, hostId } = f, hang = f.at("wait"), isOn = () => away.app.receives.isOn(hostId);
  // The first time, and then with a folder that is chosen already.
  for (const what of ["the first on", "a chosen folder"]) {
    writeFileSync(hang, "");
    const on = f.flip(true);
    await settle(300);
    // The answer is the same as when it was on, because something would have switched it on.
    assert.match(confirmed(await f.flip(false)).summary, /takes no files from Studio any more/, what);
    rmSync(hang);
    assert.match(refused(await on, "stale").message, /You switched this off while/, what);
    assert.deepEqual([isOn(), f.from().on, f.received().path], [false, false, f.place], what);
    assert.match(confirmed(await f.flip(false)).summary, /took no files from Studio already/);
    await f.quiet();
  }
  // One that begins after the off counts.
  writeFileSync(hang, "");
  const [old, off, fresh] = [f.flip(true), settle(100).then(() => f.flip(false)), settle(200).then(() => f.flip(true))];
  await settle(400);
  rmSync(hang);
  confirmed(await off);
  refused(await old, "stale");
  confirmed(await fresh);
  assert.equal(isOn(), true);
  await f.quiet();
});

test("an off is done at once while as many actions as possible wait for the folder", slow, async t => {
  const f = await receiving(t), { away, hostId } = f, hang = f.at("wait");
  await f.on();
  writeFileSync(hang, "");
  let over = 0;
  const all = Array.from({ length: 32 }, () => away.submit({ kind: "received_check" }).finally(() => { over++; }));
  await settle(300);
  refused(await away.submit({ kind: "received_check" }), "failed");
  confirmed(await f.flip(false));
  assert.deepEqual([away.app.receives.isOn(hostId), over], [false, 0]);
  rmSync(hang);
  // The tests of the folder run one after another. On a busy computer the last answers can come too late for the page.
  await Promise.allSettled(all);
  assert.equal(away.app.receives.isOn(hostId), false);
});

test("choosing, deleting and the free space are refused with rules that are out of date", slow, async t => {
  const f = await receiving(t), { away } = f, other = join(f.home, "Downloads", "Other"), old = 1;
  await f.on();
  const partId = await unnamedPart(f);
  await away.restart();
  await until(() => f.received().unnamed.length === 1 && !f.received().testing, "the transfer without a name");
  confirmed(await away.submit({ kind: "received_look", path: other }));
  const look = f.received().look!, { reserve } = f.received();
  assert.notEqual(away.view().policyVersion, old);
  for (const body of [{ kind: "received_choose", lookId: look.id, path: other, filled: false, endRunning: true }, { kind: "received_delete", partId }, { kind: "received_name", partId }, { kind: "received_reserve", bytes: 5_000_000_000 }])
    refused(await away.submit({ ...body, policyVersion: old }), "stale");
  await settle(200);
  assert.deepEqual([f.received().path, f.received().look!.id, f.received().unnamed.map(({ id }) => id), f.received().reserve, existsSync(other)], [f.place, look.id, [partId], reserve, false]);
  confirmed(await away.submit({ kind: "received_delete", partId }));
});

test("an approved folder and the received folder never lie in each other, whichever comes first", slow, async t => {
  const f = await receiving(t), { away } = f, music = join(f.home, "work", "game"), inIt = join(music, "In");
  await f.on();
  assert.match(refused(await away.submit({ kind: "folder_look", path: f.downloads }), "conflict").message, /around it\. What arrives there could then be sent on without you/);
  confirmed(await away.submit({ kind: "folder_look", path: music }));
  confirmed(await away.submit({ kind: "folder_add", lookId: away.view().folderLook!.id, path: music, users: { kind: "every" } }));
  confirmed(await away.submit({ kind: "received_look", path: inIt }));
  const look = f.received().look!;
  assert.deepEqual(look.near, ["approved"]);
  assert.equal(refused(await away.submit({ kind: "received_choose", lookId: look.id, path: inIt, filled: true, endRunning: true }), "unavailable").message, receivedRefusals.approved);
  assert.deepEqual([f.received().path, existsSync(inIt)], [f.place, false]);
});

test("a refused choice of another folder ends no transfer, and a look counts once", slow, async t => {
  const f = desk(t), next = join(f.home, "Received"), choose = (id: string, filled: boolean) => f.actions.choose(id, next, filled, true);
  await f.use();
  const open = await f.part([file(9, "Rock.txt")], false);
  f.put(join(next, "own.txt"));
  const look = await f.looked(next);
  assert.equal(words(await choose(look.id, false)), receivedRefusals.filled);
  assert.deepEqual([f.view().path, f.received.parts().map(({ id }) => id), f.view().look!.id], [f.place, [open], look.id]);
  const both = await Promise.all([choose(look.id, true), choose(look.id, true)]);
  assert.deepEqual([both[0], denied(both[1]), f.view().path, f.received.parts()], [null, "stale", next, []]);
  await f.quiet();
});

test("when the other folder does not answer in time a running transfer goes on, and nothing is deleted after the answer", slow, async t => {
  const f = desk(t, short), next = join(f.home, "Received"), rows = [file(9, "Rock.txt")];
  await f.use();
  const id = await f.part(rows, false), look = await f.looked(next);
  let go = () => {}, begun = () => {};
  const may = new Promise<void>(done => { go = done; }), started = new Promise<void>(done => { begun = done; });
  const writing = f.received.write(id, rows, async function* () { yield Buffer.from("x"); begun(); await may; yield Buffer.alloc(8); });
  await started;
  writeFileSync(f.at("wait"), "");
  assert.match(words(await f.actions.choose(look.id, next, false, true)), mac ? /then choose the folder again/ : /Try again later/);
  rmSync(f.at("wait"));
  go();
  need(await writing);
  await settle(1_000);
  assert.deepEqual([f.view().path, f.received.parts().map(part => [part.id, part.state]), readdirSync(f.place), f.view().look!.id], [f.place, [[id, "full"]], [`.incoming-${id}`], look.id]);
});

test("the first on does not replace a folder that he has just chosen", slow, async t => {
  const f = desk(t), next = join(f.home, "Received"), look = await f.looked(next);
  const [chosen, first] = await Promise.all([f.actions.choose(look.id, next, false, false), f.actions.ready(f.place)]);
  assert.deepEqual([chosen, denied(first), f.view().path, existsSync(f.place)], [null, "stale", next, false]);
  assert.match(words(first), /changed meanwhile/);
  await f.quiet();
});

test("a test says so when another folder was chosen during it", slow, async t => {
  const f = desk(t);
  await f.use();
  writeFileSync(f.at("wait"), "");
  const said = f.actions.check();
  await settle(200);
  f.db.prepare("UPDATE dash_received SET path=?").run(join(f.home, "Elsewhere"));
  rmSync(f.at("wait"));
  assert.match((await said as { words: string }).words, /changed while it was tested/);
});

test("deleting a transfer whose folder was swapped for a link says that something is left", slow, async t => {
  const f = desk(t);
  await f.use();
  const id = await f.part(), at = join(f.place, `.incoming-${id}`), kept = f.at("aside");
  renameSync(at, kept);
  symlinkSync(kept, at);
  assert.equal(await f.actions.remove(id), "left");
  assert.deepEqual([f.view().unnamed, readdirSync(kept)], [[], ["Rock.txt"]]);
  await f.quiet();
  const controls = { folder: { remove: async () => "left" } } as unknown as ReceivingControls;
  const step = await prepareReceiving({ kind: "received_delete", operationId: "o", expectedVersion: 1, partId: id, policyVersion: 1 }, controls, () => {});
  assert.match(step({} as Step).summary, /is not kept any more\. Something with its name is still in the received folder/);
});

test("a home that cannot be shown as it is gives no folder to propose", () => {
  const view = (home: string) => createReceivedDesk({ received: { setting: () => ({ path: null, reserve: 1 }), shown: () => ({ path: null, reserve: 1, unnamed: [] }) } as unknown as ReceivedDeskOptions["received"],
    places: { system: "darwin", home }, clock: () => 1, accepted: () => null, changed() {} });
  assert.equal(view("/Users/me").view().proposed, "/Users/me/Downloads/AgentRelay");
  for (const home of ["/Users/m\u202ee", `/Users/${"m".repeat(1_024)}`]) assert.deepEqual([view(home).view().proposed, view(home).actions.shown()], [null, null]);
});
