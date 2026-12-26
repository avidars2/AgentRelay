// #49, step 5a. The way from the page at the machine to remote access: the real route of the
// host over loopback, the real state and enrolments, and the simulated credential store.
import { enrolKit, readLink, type Kit } from "./ar11-remote-enrol-kit.js";
import { right } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import type { LocalRemote, RemoteAccess, RemoteAnswer, RemoteAsk, RemoteDo, RemoteLink, RemoteReply, RemoteRequest } from "../dashboard/src/live/contracts/remote.js";
import { eventsProtocol, paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import type { DoorOptions, RelayDoor } from "../src/dashboard/host/access.js";
import type { Channel } from "../src/dashboard/host/channels.js";
import { addressesOf } from "../src/dashboard/remote/address.js";
import { createLocalRemote } from "../src/dashboard/remote/local.js";
import type { Addresses } from "../src/dashboard/remote/records.js";
import { addresses, id, loose, names, ready, world, type World } from "./ar11-remote-kit.js";
import { call, json, openTab, parked, signIn, start, turn } from "./ar4-host-support.js";
import { plainDoor } from "./ar11-remote-plain.js";

const ok = { ok: true }, no = (why: string, more: object = {}) => ({ ok: false, why, ...more });
const both = [id(1), id(2)];
const newWords = "nine slow otters under ice";
const moved = { page: "https://new.example.com", relayAddress: "wss://new.example.com", way: "alone" } as const;

// The host with the route, and a page that is signed in at the machine.
async function machine(t: TestContext, remote: LocalRemote, more: Parameters<typeof start>[1] = {}) {
  // What passed the route. What was refused before must not be here.
  const asked: unknown[] = [];
  const served = await start(t, { ...more, localRemote: { read() { asked.push("read"); return remote.read(); }, ask(input) { asked.push(input); return remote.ask(input); } } });
  const session = await signIn(served.host), { host } = served;
  const post = (body: unknown, headers: Record<string, string> = session.write) => call(host, paths.remote, json(body, headers));
  async function ask<K extends RemoteDo>(body: RemoteAsk<K>): Promise<RemoteReply<K>> {
    const reply = await post(body);
    assert.equal(reply.status, 200, reply.text);
    return reply.json() as RemoteReply<K>;
  }
  const answer = async <K extends RemoteDo>(body: RemoteAsk<K>): Promise<RemoteAnswer<K>> => (await ask<K>(body)).answer;
  async function read(): Promise<RemoteAccess> {
    const reply = await call(host, paths.remote, { headers: session.read });
    assert.equal(reply.status, 200, reply.text);
    return reply.json() as RemoteAccess;
  }
  return { ...served, session, asked, post, ask, answer, read };
}
// One with everything: a browser with a passkey and one with a password, access on.
async function full(t: TestContext, more: Parameters<typeof start>[1] = {}) {
  const kit = await enrolKit(t);
  let link: RemoteLink | null = "connected";
  // After a restart both are others, so they are looked up each time.
  const local = () => createLocalRemote({ state: kit.of.state, enrolments: kit.enrolments, link: () => { if (!link) throw Error("No link"); return link; } });
  const at = await machine(t, { read: () => local().read(), ask: input => local().ask(input) }, more);
  return { kit, of: kit.of, at, // Null: asking for it fails.
    setLink(next: RemoteLink | null) { link = next; } };
}
// Only a stored state, for what needs no enrolment.
async function bare(t: TestContext, of: World) {
  const unused = () => { throw Error("No enrolment in this test"); };
  // A restart makes another state, so it is looked up each time.
  const local = () => createLocalRemote({ state: of.state, link: () => "none",
    enrolments: { start: unused, show: unused, confirm: unused, cancel: unused } as unknown as Kit["enrolments"] });
  return machine(t, { read: () => local().read(), ask: input => local().ask(input) });
}

// One of each, in a form that would do something. Tested to be all of them.
const enrolment = "0".repeat(32);
const everything: { [K in RemoteDo]: RemoteAsk<K> } = {
  set_up: { do: "set_up", addresses: moved }, change_addresses: { do: "change_addresses", addresses: moved },
  on: { do: "on" }, off: { do: "off" }, start: { do: "start" }, revoke: { do: "revoke" }, start_over: { do: "start_over" }, delete_old: { do: "delete_old" }, check: { do: "check" },
  set_password: { do: "set_password", password: newWords }, remove_password: { do: "remove_password" },
  let_back_in: { do: "let_back_in", epoch: 1, browsers: both }, let_back_one: { do: "let_back_one", epoch: 1, browser: id(1) },
  remove: { do: "remove", browser: id(1) }, rename: { do: "rename", browser: id(1), name: "Taken over" },
  enrol: { do: "enrol", replaces: null }, enrol_show: { do: "enrol_show", enrolment }, enrol_cancel: { do: "enrol_cancel", enrolment },
  enrol_confirm: { do: "enrol_confirm", enrolment, typed: "0000-0000", name: "Mine" }
};
const requests: RemoteRequest[] = Object.values(everything);

test("nothing gets to the route without this address, this origin and the proof of a sign-in at the machine", async t => {
  let door!: RelayDoor;
  const { of, at } = await full(t, { createRemote: (take: (options: DoorOptions) => RelayDoor) => { door = take({ mayAct: () => true, ...plainDoor, history: true }); } });
  const { host, session } = at, far = door.begin({ id: id(1), expires: at.time.clock() + 60_000 })!;
  assert.ok(far);
  const { proof } = session, { origin } = host;
  const tries: [string, number, Record<string, string>][] = [
    ["another origin", 403, { ...session.write, origin: "https://agents.example.com" }],
    ["another port", 403, { ...session.write, origin: "http://127.0.0.1:1" }],
    ["another spelling of this computer", 403, { ...session.write, origin: origin.replace("127.0.0.1", "localhost") }],
    ["no origin of its own", 403, { ...session.write, origin: "null" }],
    ["none, but the mark of a read", 403, session.read],
    ["none at all", 403, { [proofHeader]: proof }],
    ["another address", 421, { ...session.write, host: `agents.example.com:${host.port}` }],
    ["another name of this computer", 421, { ...session.write, host: `localhost:${host.port}` }],
    ["no proof", 401, { origin }],
    ["a wrong proof", 401, { origin, [proofHeader]: "A".repeat(43) }],
    ["the id of a remote session", 401, { origin, [proofHeader]: far.id }],
    ["a proof in a cookie", 401, { origin, cookie: `${proofHeader}=${proof}` }],
    ["a proof as the events have it", 401, { origin, "sec-websocket-protocol": `${eventsProtocol}, ${proof}` }]
  ];
  const before = [of.dump(), JSON.stringify([...of.vault])];
  for (const [what, status, headers] of tries) for (const body of requests) {
    const reply = await at.post(body, headers);
    assert.deepEqual([reply.status, Object.keys(reply.json())], [status, ["error"]], `${body.do}: ${what}`);
  }
  // Reading is refused in the same way.
  for (const [headers, status] of [[{ "sec-fetch-site": "same-origin" }, 401], [{ ...session.read, "sec-fetch-site": "same-site" }, 403],
    [{ [proofHeader]: proof }, 403], [{ ...session.read, origin: "https://agents.example.com" }, 403], [{ ...session.read, host: "agents.example.com" }, 421]] as const) {
    assert.equal((await call(host, paths.remote, { headers })).status, status);
  }
  for (const method of ["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]) {
    const reply = await call(host, paths.remote, json({ do: "revoke" }, session.write, method));
    assert.deepEqual([reply.status, reply.headers.allow], [405, "GET, POST"], method);
  }
  assert.equal(await openTab(host, session.upgrade, paths.remote), 404);
  assert.equal(await openTab(host, session.upgrade, paths.remote + "?"), 404);
  for (const path of [paths.remote + "/", "/API/remote", "/api/remote%20", paths.remote + "/state"]) {
    assert.ok([404, 405].includes((await call(host, path, json({ do: "revoke" }, session.write))).status), path);
  }
  assert.deepEqual(at.asked, []);
  assert.deepEqual([of.dump(), JSON.stringify([...of.vault])], before);
  // The same bodies do get there from the page at the machine, so the refusals above are no accident.
  for (const body of requests) assert.equal((await at.post(body)).status, 200, body.do);
  assert.deepEqual(at.asked, requests);
});

test("a remote browser cannot name one of these, neither at the door nor on a line, signed in or locked", async t => {
  let door!: RelayDoor;
  const { kit, of, at } = await full(t, { createRemote: (take: (options: DoorOptions) => RelayDoor) => { door = take({ mayAct: () => true, ...plainDoor, history: true }); } });
  // The worst case: a rule that allows every action. They still are no actions of this kind.
  const session = door.begin({ id: "phone", expires: at.time.clock() + 60_000 })!;
  // Without the times of the last use, which a page that connects does change.
  const now = () => [of.state.mode, of.state.epoch, of.state.addresses, of.self().passwordNumber, of.rows(), of.state.browser(id(1))!.name, [...of.vault], kit.enrolments.digests()];
  const before = now();
  // As frames of their own, under names that a sender could think of, and as the text of an action.
  const forms = (body: object) => [body, { type: "remote", body }, { type: "remote", ...body }, { type: "local", id: 1, body: JSON.stringify(body) },
    { type: "post", path: paths.remote, body: JSON.stringify(body) }, { type: "intent", id: 1, body: JSON.stringify(body), path: paths.remote }];
  for (const body of requests) for (const frame of [...forms(body), { type: "intent", id: 1, body: JSON.stringify(body) }]) {
    const channel: Channel = { waiting: 0, send() {}, close() {}, cut() {} }, connection = door.open(channel, session)!;
    connection.start();
    connection.receive(JSON.stringify(frame));
    await turn();
    connection.closed();
  }
  for (const body of requests) for (const signedIn of [true, false]) for (const frame of [...forms(body), { type: "intent", id: 1, body: JSON.stringify({ operationId: "relay:x", expectedVersion: 1, ...body }) }]) {
    if (!signedIn) of.state.signOut(id(1));
    const line = kit.tab(1);
    if (signedIn) line.view();
    line.send(frame);
    await turn();
    assert.ok(line.frames.every(({ type, status }) => ["account", "snapshot"].includes(type) || (type === "reply" && status !== 200)), JSON.stringify([frame, line.types()]));
    line.over();
    // In again for the next one.
    if (!signedIn) { const again = kit.tab(1); await kit.prove(again); again.over(); }
  }
  assert.deepEqual(at.asked, []);
  assert.deepEqual(now(), before);
});

test("without remote access in the service its path is one that nobody knows", async t => {
  const { host } = await start(t), session = await signIn(host);
  for (const reply of [await call(host, paths.remote, { headers: session.read }), await call(host, paths.remote, json({ do: "on" }, session.write)),
    await call(host, "/api/unknown", { headers: session.read })]) assert.deepEqual([reply.status, reply.json()], [404, { error: "not_found" }]);
});

test("a session that ends while the body arrives does nothing, and only one right body is a request", async t => {
  const { of, at } = await full(t), { host, session } = at;
  const late = parked(host, paths.remote, json({ do: "revoke" }, session.write));
  await turn();
  const other = await signIn(host);
  assert.equal((await call(host, paths.session, { method: "DELETE", headers: session.write })).status, 200);
  late.finish();
  assert.deepEqual(await late.reply, { status: 401, body: { error: "session" } });
  assert.deepEqual([of.state.mode, at.asked], ["on", []]);

  const wrong: unknown[] = [null, [], "on", 1, {}, { do: "sesame" }, { do: ["on"] }, { do: "on", more: 1 }, { do: "revoke", freeze: true }, { do: "remove" }, { do: "remove", browser: "A".repeat(32) },
    { do: "remove", browser: [id(1)] }, { do: "remove", browser: "../x" }, { do: "let_back_in", browsers: both }, { do: "let_back_in", epoch: "1", browsers: both }, { do: "let_back_in", epoch: 1, browsers: Array(9).fill(id(1)) },
    { do: "let_back_one", browser: id(1) }, { do: "set_password", password: 5 }, { do: "set_password", password: newWords, method: "x" }, { do: "enrol" }, { do: "enrol", replaces: "x" },
    { do: "change_addresses", addresses: { ...moved, way: "attached" } }, { do: "change_addresses", addresses: { ...moved, way: "any" } }, { do: "change_addresses", addresses: { ...moved, localPage: true } },
    { do: "change_addresses", addresses: moved, localPage: true }, { do: "rename", browser: id(1), name: null }];
  const before = of.dump();
  for (const body of wrong) {
    const reply = await at.post(body, other.write);
    // No word of what was wrong, because it can have a password in it.
    assert.deepEqual([reply.status, reply.json()], [400, { error: "request" }], JSON.stringify(body));
  }
  for (const [status, body, type] of [[400, "{", "application/json"], [415, "{}", "text/plain"], [413, JSON.stringify({ do: "set_password", password: "x".repeat(8_192) }), "application/json"]] as const) {
    const reply = await call(host, paths.remote, { method: "POST", headers: { ...other.write, "content-type": type }, body });
    assert.deepEqual([reply.status, reply.json()], [status, { error: "body" }]);
  }
  // The length is not known before.
  const chunks = { ...other.write, "transfer-encoding": "chunked" };
  const long = await at.post({ do: "set_password", password: "x".repeat(8_192) }, chunks);
  assert.deepEqual([long.status, long.json()], [413, { error: "body" }]);
  assert.equal((await at.post({ do: "enrol_cancel", enrolment }, chunks)).status, 200);
  assert.equal(of.dump(), before);
  // What fails inside is told without its cause.
  t.mock.method(of.state, "turnOff", () => { throw Error("SECRET cause"); });
  const failed = await at.post({ do: "off" }, other.write);
  assert.deepEqual([failed.status, failed.json()], [500, { error: "internal" }]);
  assert.equal((await call(host, paths.remote, { headers: other.read })).headers["cache-control"], "no-store");
});

test("remote access from the first set-up to starting over, each step through the route", async t => {
  const of = world(t);
  of.open();
  const at = await bare(t, of);
  assert.deepEqual(await at.read(), { mode: "off", open: false, epoch: 0, damaged: null, unsaved: false, folderSyncs: true, undeleted: [], deleting: [], store: true, addresses: null, link: "none",
    workspace: null, password: { set: false, works: false }, browsers: [], mostBrowsers: 8, events: [] });
  assert.deepEqual(await at.answer({ do: "on" }), no("not_set_up"));
  assert.deepEqual(await at.answer({ do: "change_addresses", addresses: moved }), no("not_set_up"));
  const stored = { page: "https://agents.example.com", relayAddress: "wss://relay.example.com", way: "apart" } as const;
  assert.deepEqual((await at.ask({ do: "set_up", addresses: { ...stored, relayAddress: "wss://relay.example.com:443/" } })).now.addresses, stored);
  assert.deepEqual(await at.answer({ do: "set_up", addresses: stored }), no("not_now"));
  // Every answer says how it stands after it.
  const on = await at.ask({ do: "on" });
  assert.deepEqual([on.answer, on.now.mode, on.now.open], [ok, "on", true]);
  assert.match(on.now.workspace!, /^[\w-]{43}$/);
  assert.deepEqual(await at.answer({ do: "set_password", password: "short" }), no("weak", { weak: "short" }));
  assert.deepEqual((await at.ask({ do: "set_password", password: right })).now.password, { set: true, works: true });
  assert.deepEqual((await at.ask({ do: "remove_password" })).now.password, { set: false, works: false });
  assert.deepEqual(await at.answer({ do: "remove_password" }), no("no_password"));
  const off = await at.ask({ do: "off" });
  assert.deepEqual([off.answer, off.now.mode, off.now.open, off.now.workspace], [{ ok: true, saved: true }, "off", false, null]);
  assert.deepEqual(await at.answer({ do: "on" }), ok);
  const revoked = await at.ask({ do: "revoke" });
  assert.deepEqual([revoked.answer, revoked.now.mode, revoked.now.epoch, revoked.now.undeleted], [{ ok: true, saved: true }, "revoked", 2, []]);
  // No other request opens it after that. [A7]
  for (const body of [{ do: "on" }, { do: "start" }, { do: "off" }, { do: "delete_old" }, { do: "set_password", password: newWords }, { do: "set_up", addresses: stored }] as const) {
    assert.deepEqual([(await at.ask(body)).now.open, of.state.mode], [false, "revoked"], body.do);
  }
  const back = await at.ask({ do: "let_back_in", epoch: 2, browsers: [] });
  assert.deepEqual([back.answer, back.now.open], [ok, true]);
  // The same addresses in another spelling change nothing. Others end access.
  const same = await at.ask({ do: "change_addresses", addresses: { ...stored, relayAddress: "wss://relay.example.com/" } });
  assert.deepEqual([same.answer, same.now.open], [ok, true]);
  const changed = await at.ask({ do: "change_addresses", addresses: moved });
  assert.deepEqual([changed.answer, changed.now.mode, changed.now.addresses], [ok, "revoked", moved]);
  const over = await at.ask({ do: "start_over" });
  assert.deepEqual([over.answer, over.now.mode, over.now.addresses], [ok, "off", moved]);
  assert.deepEqual(over.now.events!.map(({ event }) => event), ["revoked", "returned", "revoked"]);
});

test("the list has no key, no seal and no passkey, and each browser is renamed, removed and let back in by its id", async t => {
  const { of, at, setLink } = await full(t);
  setLink("refused");
  const seen = await at.read();
  assert.equal(seen.link, "refused");
  assert.deepEqual(seen.browsers.map(row => Object.keys(row).sort()), both.map(() => ["altered", "connectedAt", "enrolledAt", "id", "method", "name", "removedAt", "state", "synchronised", "tries", "usedAt"]));
  assert.deepEqual(seen.browsers.map(({ id, method, synchronised }) => [id, method, synchronised]), [[id(1), "passkey", true], [id(2), "password", false]]);
  const rows = of.state.browsers();
  for (const secret of [...of.vault.values(), ...rows.flatMap(row => [row.key, row.seal, row.pinSeal, row.passkey?.id, row.passkey?.key, row.passkey?.user])]) {
    if (secret) assert.ok(!JSON.stringify(seen).includes(secret), "something of a row that stays here shows");
  }

  assert.equal((await at.ask({ do: "rename", browser: id(1), name: "Kitchen tablet" })).now.browsers[0]!.name, "Kitchen tablet");
  assert.deepEqual(await at.answer({ do: "rename", browser: id(2), name: "kitchen TABLET" }), no("name_taken"));
  const removed = await at.ask({ do: "remove", browser: id(1) });
  assert.deepEqual([removed.answer, removed.now.browsers.find(row => row.id === id(1))!.state], [{ ok: true, saved: true, database: true, store: true, permit: "kept" }, "removed"]);
  assert.deepEqual(await at.answer({ do: "remove", browser: id(1) }), no("not_now", { browser: id(1) }));
  // The browser of a password goes with it, and comes back alone while access is on.
  await at.ask({ do: "remove_password" });
  assert.deepEqual(of.rows()[id(2)], "suspended");
  assert.deepEqual(await at.answer({ do: "let_back_one", epoch: 1, browser: id(2) }), no("no_password", { browser: id(2) }));
  await at.ask({ do: "set_password", password: newWords });
  assert.deepEqual(await at.answer({ do: "let_back_one", epoch: 1, browser: id(2) }), ok);
  assert.deepEqual(of.inside(), [id(2)]);
});

test("two rows with one id: the page is told that it is damaged, and lets back in nobody by the new name", async t => {
  const { of, at } = await full(t);
  await at.ask({ do: "revoke" });
  loose(of, "name='My new phone', enrolledAt=enrolledAt+500");
  await of.restart();
  const seen = await at.read();
  assert.deepEqual([seen.damaged, seen.open, seen.browsers.some(row => row.id === id(1))], ["rows", false, false]);
  for (const browsers of [[id(1)], both, []]) {
    const back = await at.ask({ do: "let_back_in", epoch: seen.epoch, browsers });
    assert.deepEqual([back.answer, back.now.open, back.now.damaged], [no("damaged"), false, "rows"]);
  }
  assert.deepEqual([await at.answer({ do: "check" }), of.inside()], [no("damaged"), []]);
});

test("the check marks an edited entry in the list before anybody is chosen, and names nothing of the store", async t => {
  const { of, at } = await full(t);
  const { epoch } = (await at.ask({ do: "revoke" })).now;
  of.db.exec(`UPDATE dash_remote_browsers SET name='Admin phone' WHERE id='${id(1)}'`);
  await of.restart();
  const marks = (now: RemoteAccess) => now.browsers.map(row => [row.name, row.altered]);
  const other = (await at.read()).browsers[1]!.name;
  assert.deepEqual(marks(await at.read()), [["Admin phone", false], [other, false]]);
  const checked = await at.ask({ do: "check" });
  assert.deepEqual([checked.answer, marks(checked.now), checked.now.open], [{ ok: true, right: [id(2)], missing: [] }, [["Admin phone", true], [other, false]], false]);
  assert.deepEqual(marks(await at.read()), marks(checked.now));
  assert.deepEqual(checked.now.events!.at(-1), { at: checked.now.events!.at(-1)!.at, event: "altered", browser: id(1) });
  for (const secret of of.vault.values()) assert.ok(!JSON.stringify(checked).includes(secret));
  await at.ask({ do: "check" });
  assert.equal((await at.read()).events!.filter(({ event }) => event === "altered").length, 1);
  assert.deepEqual(await at.answer({ do: "let_back_in", epoch, browsers: [id(1)] }), no("altered", { browser: id(1) }));
  assert.equal((await at.ask({ do: "remove", browser: id(1) })).now.browsers.find(row => row.id === id(1))!.altered, false);
});

test("a return is for the revoke that the page has shown, and not for a later one", async t => {
  const { of, at } = await full(t);
  const first = (await at.ask({ do: "revoke" })).now.epoch;
  // Meanwhile another page let them back in, and a phone revoked again.
  assert.deepEqual(await of.state.letBackIn(both), ok);
  of.state.revoke();
  await of.idle();
  for (const body of [{ do: "let_back_in", epoch: first, browsers: both }, { do: "let_back_one", epoch: first, browser: id(1) }] as const) {
    const late = await at.ask(body);
    assert.deepEqual([late.answer, late.now.open, late.now.epoch > first], [no("changed"), false, true]);
  }
  for (const epoch of [of.state.epoch - 1, of.state.epoch + 1]) {
    assert.deepEqual(await at.answer({ do: "let_back_in", epoch, browsers: both }), no("changed"));
    assert.deepEqual(await at.answer({ do: "let_back_one", epoch, browser: id(1) }), no("changed"));
  }
  assert.deepEqual(await at.answer({ do: "let_back_in", epoch: of.state.epoch, browsers: [id(2)] }), ok);
  assert.deepEqual(of.inside(), [id(2)]);
  assert.deepEqual(await at.answer({ do: "let_back_one", epoch: first, browser: id(1) }), no("changed"));
  assert.deepEqual(of.inside(), [id(2)]);
});

test("a page that still shows the old addresses opens nothing at the new ones", async t => {
  for (const end of ["revoke", "lock"] as const) {
    const { of, at } = await full(t);
    of.state[end]();
    await of.idle();
    const { epoch } = await at.read();
    const changed = await at.ask({ do: "change_addresses", addresses: moved });
    assert.deepEqual([changed.answer, changed.now.epoch, changed.now.mode], [ok, epoch + 1, "revoked"], end);
    const late = await at.ask({ do: "let_back_in", epoch, browsers: [] });
    assert.deepEqual([late.answer, late.now.open], [no("changed"), false], end);
    const back = await at.ask({ do: "let_back_in", epoch: epoch + 1, browsers: [] });
    assert.deepEqual([back.answer, back.now.open], [ok, true], end);
  }
});

test("what was carried out is told, also when the state of the link cannot be read", async t => {
  const { of, at, setLink } = await full(t);
  setLink(null);
  const { answer, now } = await at.ask({ do: "revoke" });
  assert.deepEqual([answer, now.mode, now.link, of.state.open], [{ ok: true, saved: true }, "revoked", "broken", false]);
  assert.equal((await at.read()).link, "broken");
});

test("a session that ends while a request waits gets no answer to it, and the request goes on", async t => {
  const { of, at } = await full(t), { arrived, release } = of.hold(), reply = at.post({ do: "revoke" });
  await arrived;
  assert.equal((await call(at.host, paths.session, { method: "DELETE", headers: at.session.write })).status, 200);
  release();
  const { status, json } = await reply;
  assert.deepEqual([status, json(), of.state.mode], [401, { error: "session" }, "revoked"]);
});

test("start opens access when the store answers again, and says ok for nothing else", async t => {
  const of = await ready(t), at = await bare(t, of);
  of.abandon();
  of.failing.add("store");
  assert.deepEqual(await of.open().start(), no("store_locked"));
  const locked = await at.ask({ do: "start" });
  assert.deepEqual([locked.answer, locked.now.mode, locked.now.open], [no("store_locked"), "on", false]);
  of.failing.clear();
  const opened = await at.ask({ do: "start" });
  assert.deepEqual([opened.answer, opened.now.open, of.inside()], [ok, true, both]);
  assert.deepEqual(await at.answer({ do: "start" }), ok);

  // In any other mode it asks the store for nothing, although it has something to delete.
  of.failing.add("store");
  await at.ask({ do: "remove", browser: id(1) });
  for (const end of ["off", "revoke"] as const) {
    await at.ask({ do: end });
    of.calls.length = 0;
    const { answer, now } = await at.ask({ do: "start" });
    assert.deepEqual([answer, now.open, of.calls], [no("not_now"), false, []], end);
  }

  // Five wrong passwords, and the service ended before it could lock.
  const tried = await ready(t, 2, true, { password: right }), there = await bare(t, tried);
  tried.db.exec("UPDATE dash_remote_browsers SET tries=5");
  tried.abandon();
  tried.open();
  const { answer, now } = await there.ask({ do: "start" });
  assert.deepEqual([answer, now.mode, now.open], [no("locked"), "locked", false]);
});

test("the link of an enrolment is in one answer and nowhere else, and only the right groups add the browser", async t => {
  const { kit, of, at } = await full(t);
  const made = await at.ask({ do: "enrol", replaces: null }), { answer } = made;
  assert.ok(answer.ok);
  const { secret, psk, digest } = readLink(answer.link);
  const texts = [JSON.stringify(made.now)];
  const show = async () => {
    const reply = await at.ask({ do: "enrol_show", enrolment: answer.enrolment });
    texts.push(JSON.stringify(reply));
    assert.ok(reply.answer.ok);
    return reply.answer.shown;
  };
  assert.equal((await show()).step, "link");
  const browser = kit.phone(answer.link), on = browser.connect();
  assert.equal((await show()).step, "browser");
  on.send(browser.creation(on));
  on.send(browser.firstUse(on));
  const shown = await show();
  assert.ok(shown.step === "confirm");
  assert.deepEqual([shown.groups, shown.toType], [browser.groups().slice(0, 3), 2]);
  const confirm = (typed: string, enrolment = answer.enrolment) => at.ask({ do: "enrol_confirm", enrolment, typed, name: "Phone" });
  assert.deepEqual((await confirm("0000-0000")).answer, no("fingerprint", { left: 2 }));
  assert.deepEqual((await confirm(browser.groups().slice(3).join("-"), enrolment)).answer, no("not_now"));
  assert.equal(of.state.browsers().length, 2);
  const added = await confirm(browser.groups().slice(3).join("-"));
  assert.deepEqual([added.answer, added.now.browsers.length], [{ ok: true, browser: browser.id }, 3]);
  texts.push(JSON.stringify([added, await at.read(), await show()]), of.dump());
  for (const bytes of [secret, psk, digest]) for (const form of ["hex", "base64url"] as const) for (const text of texts) assert.ok(!text.includes(bytes.toString(form)), "the link shows");
  // The enrolment is named to nobody who does not know it already.
  assert.ok(!JSON.stringify(await at.read()).includes(answer.enrolment));
  assert.deepEqual(await at.answer({ do: "enrol_show", enrolment }), no("not_now"));

  const second = await at.answer({ do: "enrol", replaces: null });
  assert.ok(second.ok);
  assert.deepEqual(await at.answer({ do: "enrol_cancel", enrolment: second.enrolment }), ok);
  assert.deepEqual(await at.answer({ do: "enrol_cancel", enrolment: second.enrolment }), no("not_now"));
  assert.deepEqual(await at.answer({ do: "enrol", replaces: id(9) }), no("not_now", { browser: id(9) }));
});

test("the operator hears that a replaced browser cost the permit", async t => {
  for (const [failing, permit] of [[[], undefined], [["folder"], "destroyed"], [["folder", "permit"], "failed"]] as const) {
    const { kit, of, at } = await full(t), made = kit.prepared(id(1));
    for (const place of failing) of.failing.add(place);
    const { answer, now } = await at.ask({ do: "enrol_confirm", enrolment: made.id, typed: made.typed, name: "New phone" });
    assert.deepEqual([answer, now.folderSyncs], [{ ok: true, browser: made.browser.id, ...permit && { permit } }, !failing.length], failing.join());
    assert.equal(of.hasPermit(), permit !== "destroyed");
  }
});

test("a password is in no answer, no log entry and no file, also when it was refused", async t => {
  const { of, at } = await full(t), short = "Vq7-heron";
  const texts = [JSON.stringify(await at.ask({ do: "set_password", password: newWords })), JSON.stringify(await at.ask({ do: "set_password", password: short })),
    (await at.post({ do: "set_password", password: newWords, more: newWords })).text, JSON.stringify(await at.read()), of.dump(), JSON.stringify([...of.vault]),
    JSON.stringify([at.actions.calls, at.state.queries]), ...readdirSync(of.home).map(file => readFileSync(join(of.home, file), "latin1"))];
  of.failing.add("store");
  texts.push(JSON.stringify(await at.ask({ do: "set_password", password: newWords + "!" })));
  for (const text of texts) for (const word of [newWords, short]) assert.ok(!text.includes(word), "a password shows");
});

test("what is told after an end and a removal is what each place has confirmed", async t => {
  for (const [failing, saved] of [[[], true], [["store"], true], [["permit"], true], [["permit", "database"], true], [["database", "store"], true], [["permit", "database", "store"], false]] as const) {
    const { of, at } = await full(t);
    for (const place of failing) of.failing.add(place);
    const { answer, now } = await at.ask({ do: "revoke" }), label = failing.join();
    assert.deepEqual([answer, now.open, now.unsaved], [{ ok: true, saved }, false, !saved], label);
    assert.deepEqual(now.undeleted, (failing as readonly string[]).includes("store") ? ["access"] : [], label);
  }
  const { of, at } = await full(t);
  for (const place of ["permit", "database", "store"] as const) of.failing.add(place);
  const lost = await at.ask({ do: "remove", browser: id(1) });
  assert.deepEqual([lost.answer, lost.now.unsaved, lost.now.undeleted], [{ ok: true, saved: false, database: false, store: false, permit: "failed" }, true, ["browser"]]);
  assert.deepEqual((await at.ask({ do: "off" })).answer, { ok: true, saved: false });
});

test("try again deletes the old key once, at the machine only, and says done only when the store has confirmed it", async t => {
  const { of, at } = await full(t);
  const old = names.access(1);
  of.failing.add("store");
  const revoked = await at.ask({ do: "revoke" });
  assert.deepEqual([revoked.answer, revoked.now.undeleted, revoked.now.unsaved, of.vault.has(old)], [{ ok: true, saved: true }, ["access"], false, true]);
  // Nothing asks the store by itself, and neither does a second revoke. Reading does not either.
  of.calls.length = 0;
  await of.pass();
  await at.ask({ do: "revoke" });
  await at.read();
  assert.deepEqual(of.calls, []);
  // The store still does not answer.
  const failed = await at.ask({ do: "delete_old" });
  assert.deepEqual([failed.answer, failed.now.undeleted, of.calls], [no("store_locked"), ["access"], ["delete " + old]]);
  await of.pass();
  assert.equal(of.calls.length, 1, "one attempt, and none that follows");
  // From somewhere else it is no attempt at all.
  of.failing.clear();
  assert.equal((await at.post({ do: "delete_old" }, { ...at.session.write, origin: "https://agents.example.com" })).status, 403);
  assert.deepEqual([of.calls.length, of.vault.has(old)], [1, true]);
  // Two presses are one attempt, and neither is answered before the store has.
  const { arrived, release } = of.hold();
  let answered = 0;
  const presses = [1, 2].map(() => at.ask({ do: "delete_old" }).then(reply => { answered++; return reply; }));
  await arrived;
  while (at.asked.filter(item => (item as { do?: string }).do === "delete_old").length < 3) await turn();
  const under = await at.read();
  assert.deepEqual([answered, under.undeleted, under.deleting], [0, [], ["access"]]);
  release();
  for (const { answer, now } of await Promise.all(presses)) assert.deepEqual([answer, now.undeleted, now.mode], [ok, [], "revoked"]);
  assert.deepEqual((await at.read()).deleting, []);
  assert.deepEqual([of.calls.length, of.vault.has(old), of.self().leftovers], [2, false, ""]);
  // With nothing left it asks for nothing.
  assert.deepEqual([await at.answer({ do: "delete_old" }), of.calls.length], [ok, 2]);
});

test("a deletion that is under way is no reason to warn, and nobody asks for it twice", async t => {
  // What a request that worked still has the store do after its answer.
  for (const [before, body, at, deleting] of [[[], { do: "change_addresses", addresses: moved }, 1, ["browser", "access"]], [[{ do: "change_addresses", addresses: moved }], { do: "start_over" }, 4, ["access", "service"]],
    [[], { do: "remove_password" }, 1, ["password"]]] as const) {
    const { of, at: page } = await full(t);
    for (const first of before) await page.ask(first);
    await of.idle();
    const { release } = of.hold(at), { answer, now } = await page.ask(body);
    assert.deepEqual([answer, now.undeleted, [...now.deleting].sort()], [ok, [], [...deleting].sort()], body.do);
    release();
    await of.idle();
    const after = await page.read();
    assert.deepEqual([after.undeleted, after.deleting], [[], []], body.do);
  }
  // "Try again" beside a revoke that waits: one attempt for both, and one outcome.
  for (const fail of [false, true]) {
    const { of, at } = await full(t);
    of.calls.length = 0;
    const { arrived, release } = of.hold(), revoked = at.ask({ do: "revoke" });
    await arrived;
    const seen = await at.read(), again = at.ask({ do: "delete_old" });
    assert.deepEqual([seen.mode, seen.undeleted, seen.deleting], ["revoked", [], ["access"]]);
    while (!at.asked.some(item => (item as { do?: string }).do === "delete_old")) await turn();
    release(fail);
    assert.deepEqual([(await revoked).answer, (await again).answer], [{ ok: true, saved: true }, fail ? no("store_locked") : ok]);
    assert.deepEqual([of.calls, of.state.undeleted, of.state.deleting], [["delete " + names.access(1)], fail ? ["access"] : [], []]);
  }
  // One list has a failed entry too. It ends there as well.
  const of = await ready(t, 2), { state } = of;
  of.failing.add("store");
  await state.remove(id(1));
  await state.revoke().store;
  of.failing.clear();
  of.calls.length = 0;
  const { arrived, release } = of.hold(), under = state.deleteOld();
  await arrived;
  assert.deepEqual(state.changeAddresses(moved), ok);
  release(true);
  assert.deepEqual(await under, no("store_locked"));
  await of.idle();
  assert.deepEqual([of.calls, state.undeleted], [["delete " + names.access(1), "delete " + names.pin(id(1))], ["access", "browser"]]);
});

test("try again: the access secret first, the rest after it, and the first failure ends it", async t => {
  const of = await ready(t, 3, true, { password: right }), { state } = of;
  of.failing.add("store");
  await state.remove(id(1));
  assert.deepEqual(state.removePassword(), ok);
  await of.idle();
  assert.deepEqual(state.undeleted, ["browser", "password"]);
  await state.revoke().store;
  assert.deepEqual([state.undeleted, state.unsaved], [["browser", "password", "access"], false]);
  of.calls.length = 0;
  assert.deepEqual([await state.deleteOld(), of.calls], [no("store_locked"), ["delete " + names.access(1)]]);
  // It works for the first one and not for the second.
  of.failing.clear();
  of.calls.length = 0;
  const { arrived, release } = of.hold(2), under = state.deleteOld();
  await arrived;
  release(true);
  assert.deepEqual([await under, of.calls, state.undeleted], [no("store_locked"), ["delete " + names.access(1), "delete " + names.pin(id(1))], ["browser", "password"]]);
  assert.deepEqual([await state.deleteOld(), state.undeleted, of.self().leftovers, of.entries("remote.access"), of.entries("remote.pass")], [ok, [], "", [], []]);
  assert.deepEqual(of.entries("browser"), [names.pin(id(2)), names.pin(id(3))]);
});

test("try again can be what makes an end last, and it is still known after a restart", async t => {
  const of = await ready(t);
  for (const place of ["permit", "database", "store"] as const) of.failing.add(place);
  assert.equal(await of.state.revoke().store, false);
  assert.deepEqual([of.state.unsaved, of.state.undeleted], [true, ["access"]]);
  of.failing.delete("store");
  assert.deepEqual([await of.state.deleteOld(), of.state.unsaved, of.state.undeleted], [ok, false, []]);
  assert.deepEqual(await of.restart(), no("revoked"));

  const later = await ready(t);
  later.failing.add("store");
  await later.state.revoke().store;
  later.abandon();
  const state = later.open();
  assert.deepEqual([await state.start(), state.undeleted], [ok, ["access"]]);
  later.failing.clear();
  assert.deepEqual([await state.deleteOld(), later.entries("remote.access")], [ok, []]);
});

test("try again never says done for what it does not know, and writes nothing over damage or after a stop", async t => {
  // The database could not be read at the end, so it can name another secret.
  const unread = await ready(t);
  unread.failing.add("store");
  await unread.state.lock().store;
  const prepare = unread.db.prepare.bind(unread.db);
  const mocked = t.mock.method(Object.getPrototypeOf(unread.db) as { prepare: typeof prepare }, "prepare", () => { throw Error("Simulated failure"); });
  await unread.state.revoke().store;
  mocked.mock.restore();
  unread.failing.delete("store");
  assert.deepEqual([await unread.state.deleteOld(), unread.state.undeleted], [no("database"), []]);

  const foreign = await ready(t);
  foreign.db.exec(`UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  assert.deepEqual(await foreign.restart(), no("damaged"));
  const before = foreign.dump();
  assert.deepEqual([foreign.state.damaged, foreign.state.undeleted, await foreign.state.deleteOld(), foreign.dump() === before], ["rows", ["browser"], no("damaged"), true]);

  const numbers = await ready(t);
  numbers.db.exec("UPDATE dash_remote_self SET epoch='x'");
  await numbers.restart();
  assert.deepEqual([numbers.state.damaged, await numbers.state.deleteOld()], ["numbers", no("damaged")]);

  const stopping = await ready(t);
  stopping.failing.add("store");
  await stopping.state.revoke().store;
  stopping.failing.clear();
  const { arrived, release } = stopping.hold(), under = stopping.state.deleteOld();
  await arrived;
  const stop = stopping.state.stop();
  release();
  await stop;
  assert.deepEqual([await under, await stopping.state.deleteOld()], [no("stopped"), no("stopped")]);

  const storeless = await ready(t);
  storeless.failing.add("store");
  await storeless.state.revoke().store;
  storeless.hasStore = false;
  assert.deepEqual([await storeless.state.deleteOld(), storeless.state.hasStore], [no("no_store"), false]);
});

test("an entry that is being made is not owed, and what is noted during the attempt is not told as done", async t => {
  const of = await ready(t, 2, false);
  const made = of.hold(), making = of.state.setPassword(right);
  await made.arrived;
  assert.deepEqual([of.state.undeleted, of.self().leftovers], [[], names.pass(1)]);
  made.release();
  assert.deepEqual(await making, ok);

  await of.state.turnOn();
  await of.idle();
  of.failing.add("store");
  await of.state.revoke().store;
  of.failing.clear();
  const { arrived, release } = of.hold(), under = of.state.deleteOld();
  await arrived;
  // It stands in the line behind the attempt, so it is noted when that ends.
  const removed = of.state.remove(id(1));
  release();
  assert.deepEqual(await under, no("changed"));
  await removed;
  assert.deepEqual([await of.state.deleteOld(), of.state.undeleted], [ok, []]);
});

test("the page hears of damage, of a folder that cannot confirm and of a log that cannot be read", async t => {
  const of = await ready(t), at = await bare(t, of);
  of.failing.add("folder");
  await at.ask({ do: "remove_password" });
  const revoked = await at.ask({ do: "revoke" });
  assert.deepEqual([revoked.now.folderSyncs, revoked.answer], [false, { ok: true, saved: true }]);
  // Numbers that are none, and no address: there is no way out in the program, and nothing pretends one.
  of.failing.clear();
  of.db.exec("UPDATE dash_remote_self SET epoch=0, page=NULL; DROP TABLE dash_remote_log; CREATE TABLE dash_remote_log(other)");
  await of.restart();
  const seen = await at.read();
  assert.deepEqual([seen.damaged, seen.addresses, seen.open, seen.events], ["numbers", null, false, null]);
  assert.deepEqual(await at.answer({ do: "start_over" }), no("damaged"));
  assert.deepEqual((await at.ask({ do: "revoke" })).answer, { ok: true, saved: false });
});

test("an address of the relay has one form, needs TLS and a hostname, and only the tests get this computer", () => {
  const of = (relayAddress: unknown, local = false) => addressesOf({ ...addresses, relayAddress } as Addresses, local);
  for (const text of ["wss://agents.example.com", "wss://agents.example.com/", "wss://agents.example.com:443", "wss://agents.example.com:443/"]) {
    assert.deepEqual(of(text), { ...addresses, relayAddress: "wss://agents.example.com" }, text);
  }
  assert.deepEqual(of("wss://relay.example.com:8443/"), { ...addresses, relayAddress: "wss://relay.example.com:8443" });
  for (const text of ["", "agents.example.com", "https://agents.example.com", "ws://agents.example.com", "file:///etc", "wss://agents.example.com/room", "wss://agents.example.com//", "wss://agents.example.com?x", "wss://agents.example.com#x",
    "wss://me@agents.example.com", "wss://me:pass@agents.example.com", "WSS://agents.example.com", "wss://Agents.example.com", " wss://agents.example.com", "wss://agents.example.com ", "wss://agents.example.com:0", "wss://agents.example.com:70000",
    "wss://localhost", "wss://192.168.0.5", "wss://127.0.0.1", "wss://[::1]", "wss://a..b", "wss://agents.example.com.", "ws://localhost", "ws://127.0.0.1:4000", null, 5, ["wss://agents.example.com"]]) assert.equal(of(text), "relay", String(text));
  for (const way of ["", "other", undefined, ["alone"]]) assert.equal(addressesOf({ ...addresses, way } as Addresses), "relay");
  assert.deepEqual([of("ws://localhost:4000/", true), of("ws://agents.example.com", true)], [{ ...addresses, relayAddress: "ws://localhost:4000" }, "relay"]);
  for (const page of ["http://agents.example.com", "https://agents.example.com/", "https://10.0.0.1", "http://localhost", null, 1]) assert.equal(addressesOf({ ...addresses, page } as Addresses), "address");
});

test("both ways to store an address go through that one place, and the form that is refused changes nothing", async t => {
  const none = world(t), of = await ready(t), before = of.dump();
  none.open();
  for (const relayAddress of ["file:///etc", "ws://agents.example.com", "wss://localhost"]) {
    assert.deepEqual(await none.state.setUp({ ...addresses, relayAddress }), no("relay"));
    assert.deepEqual(of.state.changeAddresses({ ...addresses, relayAddress }), no("relay"));
  }
  assert.deepEqual(of.state.changeAddresses({ ...addresses, relayAddress: "wss://agents.example.com:443/" }), ok);
  assert.deepEqual([of.dump() === before, of.inside(), none.vault.size], [true, both, 0]);
});

test("start over takes no stored address that would be refused, and does not ask a store again that has just failed", async t => {
  const of = await ready(t);
  for (const [column, value, why] of [["relayAddress", "ws://localhost:4000", "relay"], ["relayAddress", "ws://evil.example.com", "relay"], ["relayAddress", "wss://10.0.0.1", "relay"],
    ["relayAddress", "file:///etc", "relay"], ["page", "http://agents.example.com", "address"]] as const) {
    const right = of.self()[column] as string;
    of.db.prepare(`UPDATE dash_remote_self SET ${column}=?`).run(value);
    await of.restart();
    const before = of.dump();
    assert.deepEqual([await of.state.startOver(), of.dump() === before], [no(why), true], value);
    of.db.prepare(`UPDATE dash_remote_self SET ${column}=?`).run(right);
  }
  of.db.exec("UPDATE dash_remote_self SET relayAddress='wss://agents.example.com:443/'");
  await of.restart();
  of.failing.add("store");
  of.calls.length = 0;
  assert.deepEqual(await of.state.startOver(), no("store_locked"));
  await of.idle();
  assert.equal(of.calls.filter(line => line === "delete " + names.access(1)).length, 1);
  // Closed, and it stays so, until the store works.
  assert.deepEqual([of.state.mode, of.state.open, of.hasPermit(), of.rows(), of.state.undeleted.includes("access")], ["revoked", false, false, { [id(1)]: "removed", [id(2)]: "removed" }, true]);
  assert.deepEqual([await of.state.turnOn(), await of.state.letBackIn([])], [no("not_set_up"), no("not_set_up")]);
  of.failing.clear();
  assert.deepEqual([await of.state.startOver(), of.state.addresses], [ok, addresses]);
  await of.idle();
  assert.deepEqual([of.state.undeleted, of.entries("remote.access").length], [[], 1]);
});

test("start over takes other addresses only where the stored ones are of no use, and every browser goes with it", async t => {
  const broken = { nothing: "", numbers: ", epoch='x'" };
  for (const [stored, sql] of [["none", "page=NULL"], ["refused", "relayAddress='file:///etc'"]] as const) for (const [damage, more] of Object.entries(broken)) {
    const label = `${stored}, ${damage}`, of = await ready(t, 2, true, { password: right }), at = await bare(t, of), { epoch } = of.state;
    of.db.exec(`UPDATE dash_remote_self SET ${sql}${more}`);
    await of.restart();
    const before = of.dump(), seen = [of.state.damaged, of.state.open, of.rows(), [...of.vault]];
    // One that would be refused at the set-up is refused here, and changes nothing at all.
    for (const [bad, why] of [[{ ...moved, relayAddress: "ws://new.example.com" }, "relay"], [{ ...moved, page: "http://new.example.com" }, "address"]] as const) {
      assert.deepEqual(await at.answer({ do: "start_over", addresses: bad }), no(why), label);
    }
    assert.equal((await at.post({ do: "start_over", addresses: { ...moved, way: "attached" } })).status, 400);
    assert.deepEqual([of.dump() === before, of.state.damaged, of.state.open, of.rows(), [...of.vault]], [true, ...seen], label);
    // The page at the machine can do it, and nobody else.
    assert.equal((await at.post({ do: "start_over", addresses: moved }, { ...at.session.write, origin: "https://agents.example.com" })).status, 403);
    assert.equal(of.dump(), before);
    const over = await at.ask({ do: "start_over", addresses: { ...moved, relayAddress: "wss://new.example.com:443/" } });
    assert.deepEqual([over.answer, over.now.addresses, over.now.damaged, over.now.mode, over.now.open], [ok, moved, null, "off", false], label);
    assert.deepEqual([of.rows(), of.inside(), over.now.epoch > epoch], [{ [id(1)]: "removed", [id(2)]: "removed" }, [], true], label);
    await of.idle();
    assert.deepEqual([of.entries("browser"), of.entries("remote.access").length, of.entries("remote.key").length], [[], 1, 1], label);
    assert.deepEqual([await at.answer({ do: "on" }), of.inside()], [ok, []], label);
  }
});

test("start over with addresses does nothing where the stored ones are good, also over damage", async t => {
  for (const sql of ["", "UPDATE dash_remote_self SET epoch='x'", `UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`]) {
    const of = await ready(t), at = await bare(t, of);
    if (sql) { of.db.exec(sql); await of.restart(); }
    const before = [of.dump(), of.state.damaged, of.state.open, of.inside(), of.hasPermit(), [...of.vault]];
    of.calls.length = 0;
    // Also for the same ones, and for bad ones. What is stored is looked at first.
    for (const given of [moved, { ...addresses, way: "alone" as const }, { ...moved, relayAddress: "file:///etc" }]) {
      assert.deepEqual(await at.answer({ do: "start_over", addresses: given }), no("not_now"), sql);
    }
    assert.deepEqual([of.dump(), of.state.damaged, of.state.open, of.inside(), of.hasPermit(), [...of.vault]], before, sql);
    assert.deepEqual(of.calls, [], sql);
  }
});

test("start over with addresses leaves no browser in, also when a place fails or no keys were left", async t => {
  // The store fails in the middle: the browsers are out, no address is stored, and it can be done again.
  const of = await ready(t), at = await bare(t, of);
  of.db.exec("UPDATE dash_remote_self SET page=NULL, epoch='x'");
  await of.restart();
  of.failing.add("store");
  const failed = await at.ask({ do: "start_over", addresses: moved });
  assert.deepEqual([failed.answer, failed.now.addresses, failed.now.mode, failed.now.open], [no("store_locked"), null, "revoked", false]);
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "removed" });
  assert.ok(failed.now.undeleted.includes("access"));
  of.failing.clear();
  assert.deepEqual(await at.answer({ do: "start_over", addresses: moved }), ok);
  assert.deepEqual([await at.answer({ do: "delete_old" }), of.state.undeleted], [ok, []]);

  // The database fails: nothing new is stored.
  const second = await ready(t), there = await bare(t, second);
  second.db.exec("UPDATE dash_remote_self SET page=NULL");
  await second.restart();
  second.failing.add("database");
  const lost = await there.ask({ do: "start_over", addresses: moved });
  assert.deepEqual([lost.answer, lost.now.addresses, lost.now.open], [no("database"), null, false]);

  // Somebody took the number of the keys out, and the rows of the browsers stayed.
  const third = await ready(t);
  third.db.exec("UPDATE dash_remote_self SET page=NULL, keySet=0");
  await third.restart();
  assert.deepEqual([await third.state.startOver(moved), third.state.addresses], [ok, moved]);
  assert.deepEqual(third.rows(), { [id(1)]: "removed", [id(2)]: "removed" });
});

test("start over writes nothing over a database that could only not be read at the start", async t => {
  const of = await ready(t), before = of.dump(), vault = [...of.vault], { connect } = of;
  let fails = true;
  of.connect = () => {
    const db = connect();
    return new Proxy(db, { get(target, key) {
      if (key === "prepare" && fails) return () => { fails = false; throw Error("Simulated failure of one read"); };
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  };
  assert.deepEqual(await of.restart(), no("damaged"));
  assert.deepEqual([fails, of.state.damaged, of.state.addresses, of.rows()], [false, "numbers", null, {}]);
  of.calls.length = 0;
  const at = await bare(t, of);
  assert.deepEqual(await at.answer({ do: "start_over", addresses: moved }), no("database"));
  await of.idle();
  assert.deepEqual([of.dump(), [...of.vault], of.hasPermit(), of.calls], [before, vault, true, []]);
  // The read at the call fails too. That says nothing about the numbers, so it is no damage either.
  fails = true;
  assert.deepEqual([await of.state.startOver(moved), fails], [no("database"), false]);
  await of.idle();
  assert.deepEqual([of.dump(), [...of.vault], of.hasPermit(), of.calls], [before, vault, true, []]);
  // A restart brings everything back.
  assert.deepEqual([await of.restart(), of.inside(), of.state.addresses], [ok, both, addresses]);
});

test("start over with addresses when a place fails, beside a damaged row, and with the page apart", async t => {
  // The database fails: nothing has happened but a revoke, and nobody is in, also after a restart.
  const of = await ready(t), at = await bare(t, of);
  of.db.exec("UPDATE dash_remote_self SET relayAddress='file:///etc'");
  await of.restart();
  const stored = of.dump();
  of.failing.add("database");
  assert.deepEqual(await at.answer({ do: "start_over", addresses: moved }), no("database"));
  await of.idle();
  assert.deepEqual([of.dump() === stored, of.rows(), of.inside(), of.state.open, of.hasPermit()],
    [true, { [id(1)]: "suspended", [id(2)]: "suspended" }, [], false, false]);
  assert.deepEqual([await of.restart(), of.inside(), of.state.mode, of.hasPermit()], [no("revoked"), [], "revoked", false]);

  // A damaged row beside a refused address. The page may also be served from another place.
  const apart = { page: "https://pages.example.com", relayAddress: "wss://new.example.com", way: "apart" } as const;
  const second = await ready(t), there = await bare(t, second);
  second.db.exec(`UPDATE dash_remote_self SET relayAddress='file:///etc'; UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  await second.restart();
  assert.equal(second.state.damaged, "rows");
  const over = await there.ask({ do: "start_over", addresses: apart });
  await second.idle();
  assert.deepEqual([over.answer, over.now.addresses, over.now.damaged, over.now.mode, over.now.open], [ok, apart, null, "off", false]);
  assert.deepEqual([second.rows(), second.entries("browser"), second.entries("remote.access"), second.entries("remote.key"), second.hasPermit()],
    [{ [id(2)]: "removed" }, [], [names.access(3)], [names.key(2)], false]);

  // The store takes the first new entry and refuses the second one. The numbers are sound.
  const third = await ready(t), here = await bare(t, third), { set } = third.store;
  third.db.exec("UPDATE dash_remote_self SET page=NULL");
  await third.restart();
  let writes = 0;
  third.store.set = async (name, secret) => { if (++writes === 2) throw Error("Simulated failure of one write"); return set(name, secret); };
  const failed = await here.ask({ do: "start_over", addresses: moved });
  await third.idle();
  assert.deepEqual([failed.answer, writes, failed.now.addresses, failed.now.mode, failed.now.open], [no("store_locked"), 2, null, "revoked", false]);
  assert.deepEqual([third.rows(), third.inside(), third.hasPermit()], [{ [id(1)]: "removed", [id(2)]: "removed" }, [], false]);
  assert.deepEqual(await here.answer({ do: "start_over", addresses: moved }), ok);
  await third.idle();
  assert.deepEqual([third.entries(), third.state.undeleted], [[names.access(4), names.key(3), names.room(3)], []]);
});

test("set-up writes nothing over a damaged row, and off is the way out", async t => {
  const of = await ready(t);
  of.db.exec(`UPDATE dash_remote_self SET keySet=0; UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  await of.restart();
  const before = of.dump();
  assert.deepEqual([of.state.damaged, await of.state.setUp(addresses), of.state.damaged, of.dump() === before], ["rows", no("damaged"), "rows", true]);
  of.state.turnOff();
  assert.deepEqual([of.state.damaged, await of.state.setUp(addresses)], [null, ok]);
});

test("only local.ts calls what checks nothing itself, and only the route of the host is given it", () => {
  const root = resolve(import.meta.dirname, "../..");
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  const code = new Map(files.map(file => [file.replaceAll("\\", "/"), readFileSync(join(root, "src", file), "utf8").replace(/^\s*\/\/.*$/gm, "")]));
  const calling = (what: RegExp) => [...code].filter(([file, text]) => file !== "dashboard/remote/state.ts" && what.test(text)).map(([file]) => file).sort();
  const local = "dashboard/remote/local.ts";
  for (const name of ["setUp", "changeAddresses", "turnOn", "turnOff", "startOver", "deleteOld", "setPassword", "removePassword", "letBackIn", "letBackOne"]) {
    assert.deepEqual(calling(new RegExp(`\\b${name}\\b`)), [local], name);
  }
  // Words that other parts use too. Here the object is named.
  for (const [name, more] of [["check", []], ["remove", []], ["rename", []], ["revoke", ["dashboard/remote/revoke.ts"]], ["lock", []]] as const) {
    assert.deepEqual(calling(new RegExp(`\\bstate\\s*\\??\\.\\s*${name}\\b`)), name === "lock" ? [] : [local, ...more], name);
  }
  assert.deepEqual(calling(/\benrolments\s*\??\.\s*(start|show|confirm|cancel)\b/), [local]);
  // The joining makes it, and the assembly hands it to the host and to nobody else.
  assert.deepEqual(calling(/\bcreateLocalRemote\b/), ["dashboard/remote/join.ts", local]);
  assert.deepEqual(code.get("dashboard/assembly.ts")!.match(/.*\b(localRemote|joined\.local)\b.*/g)?.map(line => line.trim()),
    ["...remote && { createRemote: remote.takeDoor }, ...joined && { createRemote: joined.takeDoor, localRemote: joined.local },"]);
  assert.deepEqual(calling(/\b[lL]ocalRemote\b/), ["dashboard/assembly.ts", "dashboard/host/api.ts", "dashboard/host/index.ts", local]);
  assert.deepEqual(code.get("dashboard/host/index.ts")!.match(/.*\blocalRemote\b.*/g), ["  localRemote?: LocalRemote;",
    "  const api = createApi({ gate, exchange: access.exchange, door, localRemote: options.localRemote });"]);
  assert.deepEqual(calling(/\bpaths\.remote\b|\/api\/remote/), ["dashboard/host/api.ts"]);
  assert.doesNotMatch(code.get("dashboard.ts")!, /localRemote/);
});
