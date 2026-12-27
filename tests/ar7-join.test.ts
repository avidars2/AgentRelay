// File sharing together with a working session without an end and with "Remove from the list" (AR7): each rule of a transfer
// that asks whether a session runs, what holds a chat on the list, and what is left of one that was removed.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import { removal } from "../dashboard/src/shared/removal.js";
import { askLimits } from "../dashboard/src/shared/transfer.js";
import { named } from "../src/dashboard/state/fit.js";
import type { TransferPort } from "../src/dashboard/transfer/desk.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { joins, meanwhile } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import { route, type Service } from "./ar12-text-kit.js";
import { between } from "./ar7-assembled-kit.js";
import { minute, only, world } from "./ar7-desk-kit.js";
import { madeUp } from "./ar7-service-kit.js";

const long = { timeout: 180_000 };
const forever = async (f: Service, agentId: string) => { confirmed(await f.submit({ kind: "session", agentId, confirmed: false, durationMs: null })); };
const revoke = async (f: Service, agentId: string) => { confirmed(await f.submit({ kind: "revoke", agentId })); };
const remove = (f: Service, agentId: string) => f.submit({ kind: "remove", agentId, tasks: [], failing: 0 });
const every = { kind: "every" } as const;

// Every rule that asks whether a session runs --------------------------------------------------------------

test("without an end both chats can take part in a transfer, also long after every length is over", long, async t => {
  const f = await between(t), { host, away, awayId, hostId, sable, iris, irisThere, sableThere } = f;
  await f.receive(true);
  const path = await f.folder(2);
  await forever(host, sable.id);
  await forever(away, iris.id);
  await meanwhile(f.both, () => away.agent("Sable").session!.expires === null && host.agent("Iris").session!.expires === null, "no end on both computers");
  // Longer than the eight hours that each had before.
  for (const one of f.both) one.time.advance(9 * hour);
  await f.linked();
  const { people } = host.app.transferParts, there = away.app.transferParts.people;
  assert.deepEqual([people.chat(sable.id)?.role, people.reader(irisThere)?.machine], ["builder", awayId]);
  assert.deepEqual([there.chat(iris.id)?.role, there.reader(sableThere)?.machine], ["reviewer", hostId]);
  // The names over the link, each looked up on its own side.
  const { names, rules } = f.sides.away.rules, mine = names.there(iris.id, hostId)!, writer = f.sides.host.rules.names.there(sable.id, awayId)!;
  assert.deepEqual([names.mine(mine, hostId), names.theirs(writer, hostId)], [iris.id, sableThere]);
  const offered = { id: crypto.randomUUID(), from: writer, to: mine, kind: "folder" as const, first: "art", files: 1, bytes: 1, rows: 1, digest: "", left: 0, asked: false };
  assert.equal(rules.may(hostId, offered, { from: sableThere, to: iris.id }), null);
  const id = await f.send(path);
  await f.ends(id);
  assert.deepEqual([f.said(id), f.arrived().length], [["arrived null", "arrived null"], 1]);
});

test("without an end a chat can be named for an approved folder, and it sends from there", long, async t => {
  const f = await between(t), { host, sable } = f;
  await f.receive(true);
  const path = await f.folder(1);
  const wren = await joins(host, "Wren", "builder");
  for (const id of [sable.id, wren.id]) await forever(host, id);
  await forever(f.away, f.iris.id);
  const { id, version } = host.view().approvedFolders![0]!, users = { kind: "named", roles: [], agents: [sable.id] };
  confirmed(await host.submit({ kind: "folder_users", folderId: id, folderVersion: version, users }));
  assert.deepEqual(host.view().approvedFolders![0]!.users, users);
  await meanwhile(f.both, () => host.agent("Iris").session!.expires === null, "no end for Iris here");
  for (const one of f.both) one.time.advance(7 * hour);
  await f.linked();
  assert.equal(await f.wish(path).then(said => said.ok && said.state !== "asked"), true);
  // Wren is not named, so its wish becomes a question.
  const asked = await f.wish(path, "folder", wren.id);
  assert.equal(asked.ok && asked.state, "asked", JSON.stringify(asked));
});

for (const who of ["asker", "reader"] as const) test(`a session of the ${who} that ends by its time stops a transfer that runs, and nothing new begins`, long, async t => {
  const f = await between(t), { host, away, sable, iris, irisThere, sableThere } = f;
  await f.receive(true);
  const path = await f.folder(3), [home, id] = who === "asker" ? [host, sable.id] : [away, iris.id];
  confirmed(await home.submit({ kind: "session", agentId: id, confirmed: false, durationMs: 30 * minute }));
  await meanwhile(f.both, () => (who === "asker" ? away.agent("Sable") : host.agent("Iris")).session!.expires! - home.time.clock() < 31 * minute, "the short end on both computers");
  const here = host.app.transferParts, there = away.app.transferParts, reads = () => who === "asker" ? [here.people.chat(sable.id), there.people.reader(sableThere)] : [here.people.reader(irisThere), there.people.chat(iris.id)];
  assert.deepEqual([reads().map(Boolean), here.people.limit(sable.id, irisThere) !== null], [[true, true], true]);
  f.before(1, async () => { for (const one of f.both) one.time.advance(31 * minute); });
  const sent = await f.send(path);
  await f.ends(sent);
  assert.deepEqual([f.arrived(), f.said(sent).some(said => said!.startsWith("arrived"))], [[], false]);
  // The row of the session is still there, so only the time says that it is over. The limit says it by itself as well.
  assert.ok(here.rules.grantOf(who === "asker" ? sable.id : irisThere) && there.rules.grantOf(who === "asker" ? sableThere : iris.id));
  assert.deepEqual([reads(), here.people.limit(sable.id, irisThere), there.people.limit(sableThere, iris.id)], [[null, null], null, null]);
  const again = await f.wish(path);
  assert.equal(again.ok ? "ok" : again.code, who === "asker" ? "session" : "receiver");
});

test("no wait of a transfer needs the end of a session: question, yes and rest have times of their own, and a refusal stays", async t => {
  const f = world(t);
  f.db.exec("UPDATE task_grants SET expires=NULL");
  const [river, hill, lake] = ["river", "hill", "lake"].map(name => f.put(`users/me/work/${name}.png`));
  const ask = async (path: string) => { const said = await f.ask(f.sable, path); return said.ok ? said.state : said.code; };
  assert.equal(await ask(river!), "asked");
  assert.deepEqual([...f.desk.holding()].sort(), [[f.sable, 1], [f.heron, 1]].sort());
  f.pass(askLimits.waits);
  assert.equal(f.questions().length, 0);
  assert.equal(f.desk.holding().size, 0);
  // A yes that nothing starts on ends too.
  assert.equal(await ask(hill!), "asked");
  f.control.ready = false;
  assert.equal(await f.allow(f.questions()[0]!.id), "waiting");
  assert.equal(f.desk.holding().get(f.sable), 1);
  f.pass(askLimits.holds);
  assert.equal(f.desk.holding().size, 0);
  // The refusal holds as long as the session, which nothing ends by itself now. What is over goes from the store.
  assert.equal(await ask(lake!), "asked");
  assert.deepEqual(f.refuse(f.questions()[0]!.id), { from: f.sable });
  f.pass(40 * 24 * hour);
  assert.equal(await ask(lake!), "refused_before");
  assert.deepEqual(f.db.prepare("SELECT state FROM dash_transfer_requests").all().map(row => row.state), ["refused"]);
  // With the revoke it goes.
  f.tasks.operator({ op: "revoke", session: f.sable });
  f.pass(2 * hour);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM dash_transfer_requests").get()!.n, 0);
});

// What holds a chat on the list ----------------------------------------------------------------------------

// Two computers, and a stand-in that says which transfers are not over. Nothing real is sent.
async function standing(t: TestContext) {
  const made = madeUp(t), rows: ReturnType<NonNullable<TransferPort["chats"]>> = [];
  const pair = await own(t, undefined, { places: made.places, port: { offer: async () => true, ready: () => false, make() {}, chats: () => rows } });
  const { host, hostId, awayId } = pair;
  const show = (...now: typeof rows) => { rows.splice(0, rows.length, ...now); host.app.state.invalidate(); };
  return { ...made, ...pair, show, out: (from: string, to: string) => ({ machine: hostId, id: crypto.randomUUID(), chats: [from, to] }),
    into: (from: string, to: string) => ({ machine: awayId, id: crypto.randomUUID(), chats: [from, to] }) };
}
const stored = (f: Service) => {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  try { return JSON.stringify(["task_grants", "task_history", "dash_sessions", "dash_messages"].flatMap(name => db.prepare("SELECT name FROM sqlite_master WHERE name=?").get(name) ? db.prepare(`SELECT * FROM ${name}`).all() : [])); }
  finally { db.close(); }
};

for (const part of ["the one that asks", "the one that reads", "the one that writes from the other computer"] as const) {
  test(`${part} stays on the list as long as the transfer is not over, and is not removed before`, long, async t => {
    const f = await standing(t), { host, sable, irisThere } = f;
    const [id, name, row] = part === "the one that asks" ? [sable.id, "Sable", f.out(sable.id, irisThere)] as const
      : part === "the one that reads" ? [irisThere, "Iris", f.out(sable.id, irisThere)] as const : [irisThere, "Iris", f.into(irisThere, sable.id)] as const;
    f.show(row, row.machine === f.hostId ? f.into(irisThere, sable.id) : f.out(sable.id, irisThere));
    // While its session runs, that is the reason.
    assert.equal(host.agent(name).transfersOpen, 2);
    assert.equal(refused(await remove(host, id), "conflict").message, removal.runs(host.agent(name).session!.expires));
    await revoke(host, id);
    const left = host.agent(name);
    assert.deepEqual([left.id, left.session, left.state, left.transfersOpen, left.primary], [id, null, "expired", 2, false]);
    const before = stored(host);
    assert.equal(refused(await remove(host, id), "conflict").message, removal.transfers(2));
    f.show(row);
    assert.equal(host.agent(name).transfersOpen, 1);
    const { message } = refused(await remove(host, id), "conflict");
    assert.match(message, /not over, and stays on the list as long\. .+ ends by itself after 7 days/);
    assert.equal(stored(host), before);
    // The record is no source: clearing it lets nobody go, and the end of the transfer does.
    confirmed(await host.submit({ kind: "record_clear" }));
    assert.equal(host.agent(name).transfersOpen, 1);
    f.show();
    assert.equal(host.view().agents.some(agent => agent.id === id), false);
    assert.equal(refused(await remove(host, id), "unknown_target").message, removal.none);
  });
}

test("a chat whose session ended by its time is held in the same way", long, async t => {
  const f = await standing(t), { host, sable, irisThere } = f;
  confirmed(await host.submit({ kind: "session", agentId: sable.id, confirmed: false, durationMs: 30 * minute }));
  f.show(f.out(sable.id, irisThere));
  sable.socket.destroy();
  await until(() => !host.app.sessions.isConnected(sable.fingerprint), "the end of the connection");
  const before = host.agent("Iris").session!.expires;
  host.time.advance(31 * minute);
  // The service tells the view of an end a moment after it.
  await until(() => host.view().agents.some(agent => agent.id === sable.id && agent.state === "offline" && agent.session !== null && agent.session.expires! < host.time.clock()), "the end of the session");
  // Laptop says again how long Iris has. That is a change of its own, and it has to be over before he acts.
  await until(() => host.agent("Iris").session!.expires !== before, "the new end of Iris");
  assert.deepEqual([host.agent("Sable").primary, host.agent("Sable").transfersOpen], [true, 1]);
  // Another builder takes the place, so only the transfer is left.
  assert.equal(refused(await remove(host, sable.id), "conflict").message, removal.primary("builder"));
  const wren = await joins(host, "Wren", "builder");
  confirmed(await host.submit({ kind: "role", agentId: wren.id, role: "builder", primary: true }));
  // Listed with the session that ended, and not as a chat that lost its access.
  assert.deepEqual([host.agent("Sable").session !== null, host.agent("Sable").state], [true, "offline"]);
  assert.equal(refused(await remove(host, sable.id), "conflict").message, removal.transfers(1));
  f.show();
  assert.equal(host.agent("Sable"), undefined);
});

test("the other computer is told nothing of a chat that only a transfer holds", long, async t => {
  const f = await standing(t), { host, away, sable, irisThere } = f, heard: string[] = [], { devices } = host.app, { send } = devices;
  await revoke(host, sable.id);
  await meanwhile([host, away], () => !away.agent("Sable"), "the end on the other computer");
  f.show(f.out(sable.id, irisThere));
  assert.equal(host.agent("Sable").transfersOpen, 1);
  devices.send = (machine, body) => { heard.push(JSON.stringify(body)); return send.call(devices, machine, body); };
  await joins(host, "Wren", "builder");
  await meanwhile([host, away], () => away.agent("Wren"), "Wren on the other computer");
  assert.ok(heard.some(body => /Wren/.test(body)));
  for (const body of heard) assert.equal(/Sable|transfersOpen/.test(body) || body.includes(sable.id), false, body);
  assert.equal(away.agent("Sable"), undefined);
});

test("a waiting question holds both chats, and it ends with the session, so then nothing holds them", long, async t => {
  const f = await standing(t), { host, sable, irisThere } = f;
  const said = await host.app.files.ask(sable.id, { what: { kind: "file", path: f.put("users/me/work/art/river.png") }, to: { kind: "agent", id: irisThere }, reason: null });
  assert.ok(said.ok, JSON.stringify(said));
  assert.deepEqual([host.agent("Sable").transfersOpen, host.agent("Iris").transfersOpen], [1, 1]);
  await revoke(host, sable.id);
  assert.deepEqual([host.view().transferQuestions!.length, host.agent("Sable"), host.agent("Iris").transfersOpen], [0, undefined, undefined]);
});

test("the program itself holds nobody as long as no transfer goes on", long, async t => {
  const f = await own(t), { host } = f;
  assert.deepEqual([host.app.transferParts.running.port.chats(), host.agent("Sable").transfersOpen, host.agent("Iris").transfersOpen], [[], undefined, undefined]);
});

// What is left of a removed chat ---------------------------------------------------------------------------

test("a removed chat keeps its name in the record, the question, the limit and the folders, and the other computer hears no more of it", long, async t => {
  const f = await standing(t), { host, sable, irisThere, awayId } = f;
  const wren = await joins(host, "Wren", "builder"), path = f.put("users/me/work/art/river.png");
  confirmed(await host.submit({ kind: "folder_look", path: join(f.home, "work", "art") }));
  confirmed(await host.submit({ kind: "folder_add", lookId: host.view().folderLook!.id, path: host.view().folderLook!.path, users: { kind: "named", roles: [], agents: [wren.id] } }));
  const ask = (from: string) => host.app.files.ask(from, { what: { kind: "file", path }, to: { kind: "agent", id: irisThere }, reason: null });
  const said = await ask(sable.id);
  assert.ok(said.ok, JSON.stringify(said));
  host.app.tasks.batch(() => { host.app.transferParts.limit.stop({ at: 1, where: "here", machine: awayId, from: sable.id, to: irisThere, kind: "file" }); });
  const heard: string[] = [], { devices } = host.app, { send } = devices;
  devices.send = (machine, body) => { heard.push(JSON.stringify(body)); return send.call(devices, machine, body); };
  for (const id of [sable.id, wren.id]) await revoke(host, id);
  await meanwhile([host, f.away], () => !f.away.agent("Sable"), "the end on the other computer");
  const view = host.view(), past = new Map(view.past!.map(item => [item.id, item.name]));
  assert.deepEqual(view.agents.map(agent => agent.name), ["Iris"]);
  assert.deepEqual([past.get(sable.id), past.get(wren.id)], ["Sable", "Wren"]);
  assert.deepEqual(view.approvedFolders![0]!.users, { kind: "named", roles: [], agents: [wren.id] });
  assert.equal(view.transferLimit!.stopped[0]!.from, sable.id);
  // The record: a page of lines, and one line with its files.
  const lines = host.app.files.pages.lines({}), one = host.app.files.pages.files({ machine: f.hostId, id: said.id });
  for (const { names } of [lines, one]) assert.deepEqual(new Map(names!.map(item => [item.id, item.name])), new Map([[sable.id, "Sable"], [irisThere, "Iris"]]));
  assert.equal(lines.lines[0]!.state, "cancelled");
  const last = heard.map(body => JSON.parse(body) as { op: string; grants?: unknown }).findLast(body => body.op === "own_state")!;
  assert.deepEqual(last.grants, []);
  for (const body of heard) assert.doesNotMatch(body, /Sable/);
});

test("a removed chat can be neither the reader of a wish nor a user of a folder", long, async t => {
  const f = await standing(t), { host, sable, irisThere } = f, path = f.put("users/me/work/art/river.png");
  const wren = await joins(host, "Wren", "builder");
  await revoke(host, irisThere);
  await revoke(host, wren.id);
  assert.deepEqual(host.view().agents.map(agent => agent.name), ["Sable"]);
  const wish = async (to: Parameters<typeof host.app.files.ask>[1]["to"]) => { const said = await host.app.files.ask(sable.id, { what: { kind: "file", path }, to, reason: null }); return said.ok ? said.state : said.code; };
  assert.equal(await wish({ kind: "agent", id: irisThere }), "receiver");
  assert.equal(await wish({ kind: "role", role: "reviewer" }), "receiver");
  confirmed(await host.submit({ kind: "folder_look", path: join(f.home, "work", "art") }));
  const look = host.view().folderLook!;
  refused(await host.submit({ kind: "folder_add", lookId: look.id, path: look.path, users: { kind: "named", roles: [], agents: [wren.id] } }), "unknown_target");
  assert.deepEqual(host.view().approvedFolders, []);
  // Neither has a name over the link any more.
  await route(host, "builder", "reviewer", "B");
  assert.equal(host.app.transferParts.people.chat(wren.id) ?? host.app.transferParts.people.reader(irisThere), null);
});

test("each chat that belongs to a transfer in a view is asked for its name", () => {
  const view = { tasks: [], messages: [],
    approvedFolders: [{ users: every }, { users: { ...only("builder"), agents: ["user"] } }],
    transferQuestions: [{ from: "asker", to: "reader", askedBy: { message: "m", sender: "boss" } }, { from: "asker", to: "reader", askedBy: null }],
    transferLimit: { stopped: [{ from: "late", to: null }, { from: null, to: "later" }] },
    transfers: [{ from: { chat: "writer", machine: "a" }, to: { chat: "taker", machine: "b" } }] } as unknown as WorkspaceView;
  assert.deepEqual([...named(view)].sort(), ["asker", "boss", "late", "later", "reader", "taker", "user", "writer"]);
  assert.equal(named({ tasks: [], messages: [] }).size, 0);
});
