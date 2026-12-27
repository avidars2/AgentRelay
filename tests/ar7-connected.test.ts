// The whole path of a transfer through the assembly of the service (AR7, the connecting step): what ships connects the parts, and
// nothing here puts one in the place of another. The first transfer each way begins with the frame of a joined chat. In the others the
// test hands the wish to the desk itself.
// Everything else that the operator does is his action on the page. No client, no model, no second computer.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import type { TransferAsk } from "../dashboard/src/shared/transfer.js";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { offeredOf } from "../src/dashboard/transfer/talk.js";
import { openWire } from "../src/dashboard/transfer/wire.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, withoutPace } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { cut, freeze, openRoutes } from "./ar12-machines-kit.js";
import { unmark } from "./ar12-own-kit.js";
import type { Service } from "./ar12-text-kit.js";
import { between, type Between } from "./ar7-assembled-kit.js";
import { computer, ownFolder } from "./ar7-kit.js";

const long = { timeout: 240_000 };
// After a start one computer can ask before the other one counts it. That question gets no answer, and this makes the wait for it short.
const quick = { talk: { told: 1_000, silent: 500 } }, both = { host: quick, away: quick };
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const store = (f: Service) => f.app.transferParts.received;
// Every file below a folder with its text, and every other folder.
const tree = (top: string): Record<string, string> => Object.fromEntries(readdirSync(top, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory())
  .map(entry => { const path = join(entry.parentPath, entry.name); return [relative(top, path), readFileSync(path, "utf8")] as const; }).sort());
// Both ways: who sends, who gets it, and everything that one of them does.
function way(f: Between, back = false) {
  const from = back ? f.away : f.host, to = back ? f.host : f.away, made = back ? f.sides.away.made : f.sides.host.made, there = back ? f.hostId : f.awayId, here = back ? f.awayId : f.hostId;
  const [writer, reader] = back ? [f.iris.id, f.sableThere] : [f.sable.id, f.irisThere];
  return {
    from, to, made, writer, reader, here, there,
    async receive(enabled = true) {
      const { path, proposed } = to.view().received!;
      confirmed(await to.submit({ kind: "receive_from", machineId: here, enabled, path: path ?? proposed }));
      await until(() => !to.view().received!.testing, "the test of the folder");
    },
    async approve(path: string) {
      // Only Studio has role communication limits at first. A computer without its own asks each time.
      await openRoutes(from);
      confirmed(await from.submit({ kind: "folder_look", path }));
      confirmed(await from.submit({ kind: "folder_add", lookId: from.view().folderLook!.id, path, users: { kind: "every" } }));
    },
    wish: (what: TransferAsk) => from.app.files.ask(writer, { what, to: { kind: "agent", id: reader }, reason: null }),
    // As the connector of the chat asks: over the private socket, with the key of that chat.
    async asks(what: TransferAsk) {
      const said = await (back ? f.iris : f.sable).call("transfer", { opId: crypto.randomUUID(), what, to: { agent: reader } }) as unknown as { transfer: string; state: string; error?: string };
      assert.deepEqual([said.state, said.error], ["started", undefined]);
      return said.transfer;
    },
    async send(what: TransferAsk) { const said = await this.wish(what); assert.ok(said.ok, JSON.stringify(said)); return said.id; },
    // What arrived of the only transfer, or null.
    came() {
      const { path } = to.view().received!, names = path ? readdirSync(path).filter(name => !name.startsWith(".")) : [];
      assert.ok(names.length < 2, names.join());
      return names.length ? { name: names[0]!, files: tree(join(path!, names[0]!)) } : null;
    },
    question: () => from.view().transferQuestions!.find(({ state }) => state === "asked")!
  };
}
const shownIn = (f: Service, id: string) => f.view().transfers?.find(item => item.id === id);
const parts = (f: Service) => store(f).parts().filter(({ state }) => state !== "here");

// What goes, both ways -----------------------------------------------------------------------------------

// The computer that made the link also makes the connections for files, whichever way they go. Which one that is differs from run to run,
// so each test goes both ways between the same two.
for (const back of [false, true]) test(`a file, several files and a folder go ${back ? "from Laptop to Studio" : "from Studio to Laptop"}, and then one file the other way`, long, async t => {
  const f = await between(t), way1 = way(f, back), { from, to, made } = way1;
  assert.deepEqual([f.host.app.devices.filesRoute(f.awayId), f.away.app.devices.filesRoute(f.hostId)].sort(), ["dial", "wait"]);
  await way1.receive();
  const art = join(made.home, "work", "art"), big = "large ".repeat(1_500_000);
  made.put("users/me/work/art/river.txt", "a river");
  made.put("users/me/work/art/hill.txt", "");
  made.put("users/me/work/art/deep/sea.txt", big);
  made.put("users/me/work/art/.git/config", "[core]");
  made.put("users/me/work/out.txt", "outside");
  symlinkSync(join(made.home, "work", "out.txt"), join(art, "link.txt"));
  await way1.approve(art);
  const again = async (what: TransferAsk, asks = way1.send) => {
    const id = await asks.call(way1, what);
    await f.ends(id);
    const got = way1.came();
    assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
    // Both pages show it, and each computer keeps its line of it.
    assert.deepEqual([from, to].map(one => { const its = shownIn(one, id)!; return [its.direction, its.state, its.files.done === its.files.all, its.bytes.done === its.bytes.all]; }), [["out", "arrived", true, true], ["in", "arrived", true, true]]);
    assert.deepEqual([from, to].map(one => f.line(one, id)!.state), ["arrived", "arrived"]);
    assert.deepEqual([f.line(from, id)!.digest, parts(to)], [f.line(to, id)!.digest, []]);
    rmSync(join(to.view().received!.path!, got!.name), { recursive: true });
    return { id, got: got! };
  };
  assert.deepEqual((await again({ kind: "file", path: join(art, "river.txt") }, way1.asks)).got.files, { "river.txt": "a river" });
  assert.deepEqual((await again({ kind: "files", paths: [join(art, "river.txt"), join(art, "deep", "sea.txt")] })).got.files, { "river.txt": "a river", "sea.txt": big });
  const { id, got } = await again({ kind: "folder", path: art });
  const files = Object.fromEntries(Object.entries(got.files).map(([name, text]) => [name.replace(/^art\//, ""), text]));
  assert.deepEqual(files, { ".git/config": "[core]", "deep/sea.txt": big, "hill.txt": "", "river.txt": "a river" });
  // The link stays out, and both computers name it.
  for (const one of [from, to]) assert.deepEqual([f.line(one, id)!.notSent, f.line(one, id)!.git], [1, true]);
  // Each of the three counted once on each computer.
  assert.deepEqual(f.counts(), [3, 3]);
  const other = way(f, !back);
  await other.receive();
  await other.approve(join(other.made.home, "work"));
  const last = await other.send({ kind: "file", path: other.made.put("users/me/work/hill.txt", "another hill") });
  assert.deepEqual(other.from.view().transferQuestions, []);
  await f.ends(last);
  assert.deepEqual([f.said(last), other.came()!.files, f.counts()], [["arrived null", "arrived null"], { "hill.txt": "another hill" }, [4, 4]]);
});

// His answers --------------------------------------------------------------------------------------------

test("tier A asks each time: a no sends nothing, and a yes sends exactly this", long, async t => {
  const f = await between(t), it = way(f), path = it.made.put("users/me/work/art/river.txt", "a river");
  await it.receive();
  await it.approve(join(it.made.home, "work", "art"));
  await f.tier(f.host, f.sable.id, "A");
  const no = await it.send({ kind: "file", path });
  await pause(200);
  assert.deepEqual([it.question().id, f.row(f.host, no), f.row(f.away, no), parts(f.away)], [no, null, null, []], "before the yes");
  confirmed(await f.host.submit({ kind: "transfer_refuse", questionId: no, silence: false }));
  await pause(200);
  assert.deepEqual([f.line(f.host, no)!.state, f.row(f.host, no), it.came()], ["refused", null, null]);
  const other = it.made.put("users/me/work/art/hill.txt", "a hill"), yes = await it.send({ kind: "file", path: other });
  await f.allow(yes);
  // No clock moves and nobody calls anything. The commit of the yes starts it.
  await until(() => it.came(), "the file after the yes");
  await f.ends(yes);
  assert.deepEqual([it.came()!.files, f.line(f.away, yes)!.askedThere, f.counts()], [{ "hill.txt": "a hill" }, true, [1, 1]]);
  // The next one asks again.
  await it.send({ kind: "folder", path: join(it.made.home, "work", "art") }).catch(() => {});
  assert.equal(it.came()!.files["river.txt"], undefined);
});

test("a file outside every approved folder: the yes can add its folder, and the next one goes without a question", long, async t => {
  const f = await between(t), it = way(f), path = it.made.put("users/me/work/maps/north.txt", "north"), folder = join(it.made.home, "work", "maps");
  await it.receive();
  const id = await it.send({ kind: "file", path }), { version, add } = it.question();
  assert.equal(add!.path, folder);
  confirmed(await f.host.submit({ kind: "transfer_allow", questionId: id, questionVersion: version, add: folder }));
  await f.ends(id);
  assert.deepEqual(it.came()!.files, { "north.txt": "north" });
  f.clear();
  const next = await it.send({ kind: "file", path: it.made.put("users/me/work/maps/south.txt", "south") });
  await f.ends(next);
  assert.deepEqual([it.came()!.files, f.host.view().transferQuestions], [{ "south.txt": "south" }, []]);
});

// Nothing before the switch ------------------------------------------------------------------------------

// Everything that the store holds, by table.
const dump = (db: ReturnType<Between["store"]>) => new Map(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => [String(name), JSON.stringify(db.prepare(`SELECT * FROM "${String(name)}"`).all(), (_, value) => typeof value === "bigint" ? String(value) : value instanceof Uint8Array ? Buffer.from(value).toString("hex") : value as unknown)]));
const marks = (top: string) => readdirSync(top, { recursive: true, withFileTypes: true }).map(entry => { const path = join(entry.parentPath, entry.name), { mtimeMs, ctimeMs, size } = statSync(path); return `${path} ${mtimeMs} ${ctimeMs} ${size}`; }).sort();

test("a connection for files while receiving is off is answered with off, touches no disk, and writes one counter", long, async t => {
  const f = await between(t), it = way(f, f.away.app.devices.filesRoute(f.hostId) === "dial"), { to, there } = it, folder = store(to), used: string[] = [];
  for (const name of ["look", "choose", "check", "accept", "write", "finish", "drop", "clean", "weigh", "weighAll"] as const) {
    const real = folder[name] as (...what: unknown[]) => unknown;
    (folder as Record<string, unknown>)[name] = (...what: unknown[]) => { used.push(name); return real(...what); };
  }
  await it.receive();
  await until(() => used.includes("weighAll"), "the look at the folder after its test");
  await it.receive(false);
  await pause(300);
  used.length = 0;
  const offer = (id: string) => ({ machine: there, id, from: "a".repeat(32), to: "b".repeat(32), kind: "file" as const, first: "river.txt", rows: [{ kind: "file" as const, parts: ["river.txt"], bytes: 7 }] });
  // This side made the link, so it makes this connection, whichever way the files go.
  const talks = async () => {
    const opened = await it.from.app.devices.openFiles(there);
    assert.ok(opened, "the connection comes about all the same");
    const wire = openWire(opened.socket);
    await wire.send({ op: "bring" });
    await wire.send({ op: "open", ...offeredOf(offer(crypto.randomUUID())) });
    const said = await wire.next(["no"]);
    wire.close();
    return said.code;
  };
  const before = dump(f.store(to)), place = (to === f.host ? f.sides.host : f.sides.away).made.root, disk = [marks(place), readdirSync(to.view().received!.path!)];
  assert.equal(await talks(), "off");
  const changed = () => [...dump(f.store(to))].filter(([name, rows]) => before.get(name) !== rows).map(([name]) => name);
  await until(() => changed().length, "the counter");
  assert.deepEqual([changed(), used, [marks(place), readdirSync(to.view().received!.path!)]], [["dash_transfer_record_refused"], [], disk]);
  const counted = () => f.store(to).prepare("SELECT * FROM dash_transfer_record_refused").all();
  assert.deepEqual(counted().length, 1);
  assert.equal(await talks(), "off");
  // The same row again, so a flood writes no second one in this hour.
  assert.deepEqual([counted().length, changed()], [1, ["dash_transfer_record_refused"]]);
  // The question about the size writes nothing at all, and the wish of the chat comes to nothing.
  const after = dump(f.store(to)), said = await it.wish({ kind: "file", path: it.made.put("users/me/work/art/river.txt") });
  assert.deepEqual([said.ok, !said.ok && said.code, used, dump(f.store(to))], [false, "unavailable", [], after]);
});

test("an offer on a connection that was open before the switch went off gets off, before its list and after it", long, async t => {
  const f = await between(t), back = f.away.app.devices.filesRoute(f.hostId) === "dial", it = way(f, back), { to, there } = it;
  await it.receive();
  const names = (back ? f.sides.away : f.sides.host).rules.names, offer = () => offeredOf({ machine: there, id: crypto.randomUUID(), from: names.there(it.writer, there)!, to: names.there(it.reader, there)!, kind: "file", first: "river.txt", rows: [{ kind: "file", parts: ["river.txt"], bytes: 7 }] });
  const open = async () => { const opened = await it.from.app.devices.openFiles(there); assert.ok(opened); const wire = openWire(opened.socket); await wire.send({ op: "bring" }); return wire; };
  const one = await open();
  await pause(200);
  await it.receive(false);
  await one.send({ op: "open", ...offer() });
  assert.deepEqual(await one.next(["no"]), { op: "no", code: "off" });
  assert.deepEqual([store(to).parts(), to.view().transfers], [[], []]);
  one.close();
  // The same offer comes as far as the word for its list while receiving is on, so nothing else than the switch stopped it.
  await it.receive();
  const two = await open(), next = offer();
  await two.send({ op: "open", ...next });
  assert.equal((await two.next(["go", "no"])).op, "go");
  await it.receive(false);
  await two.send({ op: "list", part: { from: 0, total: 1, digest: next.digest, rows: [{ kind: "file", parts: ["river.txt"], bytes: 7 }] } });
  assert.deepEqual(await two.next(["no"]), { op: "no", code: "off" });
  assert.deepEqual([store(to).parts(), to.view().transfers], [[], []]);
  two.close();
});

// Every way to stop it -----------------------------------------------------------------------------------

for (const side of ["host", "away"] as const) test(`cancelled on the computer that ${side === "host" ? "sends" : "receives"}: it ends on both, and nothing of it stays`, long, async t => {
  const f = await between(t), one = f[side];
  await f.receive(true);
  const path = await f.folder(4);
  assert.deepEqual(one.view().capabilities.transfer_cancel, { available: true });
  f.before(2, async () => { confirmed(await one.submit({ kind: "transfer_cancel", machine: f.hostId, transferId: shownIn(one, last)!.id })); });
  let last = "";
  f.sides.host.control.ready = false;
  last = await f.send(path);
  f.sides.host.control.ready = true;
  f.host.app.files.goOn();
  await f.ends(last);
  await f.until(() => !parts(f.away).length, "the end of the part");
  assert.deepEqual([f.both.map(at => f.line(at, last)!.state), f.arrived()], [["cancelled", "cancelled"], []]);
  assert.deepEqual([side === "host" ? f.said(last)[0] : f.said(last)[1], f.row(side === "host" ? f.away : f.host, last)!.said_by], ["cancelled stopped", "other_computer"]);
  // Once more says that it is over. The original is there still.
  refused(await one.submit({ kind: "transfer_cancel", machine: f.hostId, transferId: last }), "unknown_target");
  assert.equal(Object.keys(tree(path)).length, 4);
});

test("frozen in the middle of a file on either side: no piece more goes, and it goes on by itself after that and is not counted again", long, async t => {
  for (const side of ["host", "away"] as const) await t.test(side, async t => {
    const f = await between(t), it = way(f), path = it.made.put("users/me/work/art/sea.txt", "large ".repeat(4_000_000));
    await f.receive(true);
    await it.approve(join(it.made.home, "work", "art"));
    const read: number[] = [];
    let held = false;
    f.sides.host.control.before = async (_, at) => { read.push(at); if (read.length === 3 && !held) { held = true; await freeze(f[side], true); } };
    const id = await it.send({ kind: "file", path });
    await f.until(() => held && f.both.every(one => f.row(one, id)?.state === "paused"), "both to stand still", id);
    const then = read.length;
    for (const one of f.both) one.time.advance(60_000);
    await pause(300);
    assert.deepEqual([read.length, f.arrived()], [then, []]);
    // The end of a freeze starts the count of this computer again. The transfer was counted before that, and it is not counted twice.
    await freeze(f[side], false);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.counts(), it.came()!.files["sea.txt"]!.length], [["arrived null", "arrived null"], side === "host" ? [0, 1] : [1, 0], 24_000_000]);
  });
});

test("the sender asks its own rules before each piece, also when the other computer cannot know of the change", long, async t => {
  const f = await between(t), it = way(f), path = it.made.put("users/me/work/art/sea.txt", "large ".repeat(4_000_000)), sent: number[] = [];
  await f.receive(true);
  await it.approve(join(it.made.home, "work", "art"));
  // The rules of the other computer say yes to everything, so only those of this one can stop it.
  const there = f.sides.away.rules.rules;
  there.may = () => null;
  f.sides.host.control.before = async (_, at) => { sent.push(at); if (sent.length === 3) confirmed(await f.host.submit({ kind: "pause", agentId: f.irisThere, paused: true })); };
  const id = await it.send({ kind: "file", path });
  await f.until(() => f.row(f.host, id)?.state === "paused", "the stop", id);
  await pause(200);
  // The two pieces before it can be there. The third one never went.
  assert.ok(Number(f.row(f.away, id)!.carried) <= 8 * 1024 * 1024, String(f.row(f.away, id)!.carried));
  assert.deepEqual([sent.length, f.arrived()], [3, []]);
});

// What a commit has to reach by itself, without a clock and without another word from anywhere.
test("a new limit, a folder that goes and the switch reach what waits or runs with their own commit", long, async t => {
  const f = await between(t), { host, away } = f;
  await f.receive(true);
  const path = await f.folder(3);
  // The limit here keeps back a yes, and more room starts it.
  await f.tier(host, f.sable.id, "A");
  f.sides.host.control.ready = false;
  const kept = await f.send(path);
  await f.allow(kept);
  host.app.tasks.batch(() => { f.fill(host); });
  f.sides.host.control.ready = true;
  host.app.files.goOn();
  await pause(300);
  assert.equal(f.row(host, kept), null);
  await f.setLimit(host, host.app.transferParts.limit.view().count + 5);
  await until(() => f.row(host, kept)?.state === "arrived" && f.row(away, kept)?.state === "arrived", "the one that the limit kept back").catch(error => { throw new Error(`${String(error)} ${JSON.stringify([f.said(kept), f.line(host, kept), host.view().transferLimit])}`); });
  f.clear();
  await f.tier(host, f.sable.id, "B");
  // The folder. Nothing of the transfer is asked for or sent at that moment: the disk holds the piece.
  const hold = () => { let go = () => {}; const gate = new Promise<void>(done => { go = done; }), at = { reached: false, go: () => go() }; f.before(1, () => { at.reached = true; return gate; }); return at; };
  const first = hold(), one = await f.send(path);
  await until(() => first.reached, "the second file");
  confirmed(await host.submit({ kind: "folder_remove", folderId: host.view().approvedFolders![0]!.id }));
  assert.deepEqual(f.said(one)[0], "cancelled rules", "in the moment of the action");
  await until(() => f.row(away, one)!.state === "cancelled", "the end there");
  first.go();
  // The switch of the other computer.
  await f.folder(3);
  await until(() => !parts(away).length, "the end of the part");
  const second = hold(), two = await f.send(path);
  await until(() => second.reached, "the second file");
  await f.receive(false);
  assert.equal(f.said(two)[1], "cancelled here_off", "in the moment of the action");
  await until(() => f.row(host, two)!.state === "cancelled", "the end here");
  second.go();
  await until(() => !parts(away).length, "the end of the part");
});

// Limits -------------------------------------------------------------------------------------------------

test("one limit for everything: reached here or there it stops new ones only, and the page starts them again", long, async t => {
  const f = await between(t), { host, away } = f, it = way(f);
  await f.receive(true);
  await f.folder(2);
  const file = (at: number) => ({ kind: "file" as const, path: join(it.made.home, "work", "art", `f${at}`) });
  for (const [service, code, where] of [[host, "transfer_limit", "here"], [away, "transfer_limit_there", "there"]] as const) {
    await f.setLimit(service, 1);
    const id = await it.send(file(0));
    await f.ends(id);
    const said = await it.wish(file(1));
    assert.deepEqual([!said.ok && said.code, service.view().transferLimit!.count, host.view().transferLimit!.stopped.map(item => item.where)], [code, 1, [where]]);
    confirmed(await service.submit({ kind: "chain_resume" }));
    await f.until(() => !host.view().transferLimit!.stopped.length, "room");
    const next = await it.send(file(1));
    await f.ends(next);
    assert.equal(service.view().transferLimit!.count, 1);
    await f.setLimit(service, 100);
    for (const one of f.both) if (one.view().transferLimit!.count) confirmed(await one.submit({ kind: "chain_resume" }));
    f.clear();
  }
});

test("a computer that takes back each yes cannot pile up transfers: from a number on the next one waits until one ends", long, async t => {
  const f = await between(t, { host: { limits: { outgoing: 3 } } }), { host, away } = f, it = way(f), { rules } = f.sides.away.rules, { may } = rules;
  await f.receive(true);
  await f.folder(6);
  // It says ready to the question about the size, and held to each offer.
  rules.may = () => "held";
  const said: { id: string; state: string }[] = [];
  for (let at = 0; at < 5; at++) {
    const answer = await it.wish({ kind: "file", path: join(it.made.home, "work", "art", `f${at}`) });
    assert.ok(answer.ok);
    said.push(answer);
    if (at < 3) await until(() => f.row(host, answer.id)?.reason === "held", "held there");
  }
  await pause(300);
  const made = () => said.map(({ id }) => f.row(host, id) !== null);
  // The chat hears that it waits, and the page shows those that were made.
  assert.deepEqual([made(), said.slice(3).map(({ state }) => state), host.view().transfers!.length, f.counts()], [[true, true, true, false, false], ["waiting", "waiting"], 3, [0, 0]]);
  assert.deepEqual(said.slice(3).map(({ id }) => f.line(host, id)!.state), ["allowed", "allowed"]);
  // He ends one of them, so the next one is made with that commit.
  confirmed(await host.submit({ kind: "transfer_cancel", machine: f.hostId, transferId: said[0]!.id }));
  await until(() => made().filter(Boolean).length === 4, "the next one");
  rules.may = may;
  for (const { id } of said.slice(1)) await f.ends(id);
  assert.deepEqual([said.slice(1).map(({ id }) => f.row(away, id)!.state), f.counts()], [Array(4).fill("arrived"), [4, 4]]);
});

test("one that stands still and gets a new yes goes on, also when no new one may be made", long, async t => {
  const f = await between(t, { host: { limits: { outgoing: 1 } } }), { host } = f, { rules } = f.sides.away.rules, { may } = rules;
  await f.receive(true);
  const path = await f.folder(3);
  f.before(1, () => { rules.may = () => "held"; });
  const id = await f.send(path);
  await until(() => f.row(host, id)?.state === "paused", "the hold");
  await f.tier(host, f.sable.id, "A");
  await f.until(() => host.view().transferQuestions!.length === 1, "the question");
  assert.equal(host.view().transferQuestions![0]!.id, id);
  rules.may = may;
  await f.allow(id);
  await f.ends(id);
  assert.deepEqual([f.said(id), f.counts()], [["arrived null", "arrived null"], [1, 1]]);
});

test("commits start no child process for one that cannot go, and one look at a time for one that can", long, async t => {
  const f = await between(t), { host } = f, it = way(f), folder = join(it.made.home, "work", "art");
  await f.receive(true);
  await f.folder(2);
  f.sides.host.control.ready = false;
  const id = await f.send(folder);
  const before = f.sides.host.control.looks;
  for (let at = 0; at < 20; at++) await freeze(host, at % 2 === 0);
  assert.equal(f.sides.host.control.looks, before, "nobody looked at the disk");
  assert.deepEqual([f.row(host, id), f.line(host, id)!.state], [null, "allowed"]);
  f.sides.host.control.ready = true;
  // Many commits at once ask for one look, because the first one is still at work.
  for (let at = 0; at < 20; at++) host.app.files.goOn();
  await f.ends(id);
  assert.deepEqual([f.sides.host.control.looks - before <= 3, f.counts()], [true, [1, 1]]);
});

// A stop, a start and a crash ----------------------------------------------------------------------------

for (const side of ["host", "away"] as const) test(`${side === "host" ? "the sender" : "the receiver"} is stopped and started: half sent, all sent, and while it gets its name`, long, async t => {
  await t.test("half sent", async t => {
    const f = await between(t, both), path = await f.folder(6), read: string[] = [];
    await f.receive(true);
    let stopped = false;
    // The sender is held at its fourth piece. The receiver can still be writing the pieces before it, and only a file that it has is not read again.
    const has = () => until(() => (store(f.away).parts()[0]?.done ?? 0) >= 2, "the first two files on the receiver");
    f.sides.host.control.before = async (piece, at) => { read.push(String(piece)); if (at === 3 && !stopped) { stopped = true; void restarted.then(has).then(() => f.restart(f[side])).then(done, done); go(); await new Promise(() => {}); } };
    let go = () => {}, done = (_?: unknown) => {};
    const restarted = new Promise<void>(next => { go = next; }), over = new Promise<unknown>(next => { done = next; });
    // What is stored when the store closes. The work of the receiver ends at once, so its end has to be there by then.
    const { db } = f.away.app.tasks as unknown as { db: DatabaseSync }, { close } = db;
    let last: unknown;
    db.close = () => { last = f.row(f.away, id)?.state; close.call(db); };
    const id = await f.send(path);
    assert.equal(await over, undefined);
    if (side === "away") assert.equal(last, "paused");
    await f.ends(id);
    assert.deepEqual([f.said(id), f.counts(), f.arrived().length], [["arrived null", "arrived null"], [1, 1], 1]);
    // It went on at the first file that was not complete, so the first two were read once.
    assert.deepEqual([read.filter(text => text === "art 0").length, read.filter(text => text === "art 1").length], [1, 1]);
  });
  for (const [what, name] of [["all sent", "hang-name"], ["the name", "wait"]] as const) await t.test(what, async t => {
    const f = await between(t, both), { made } = f.sides.away, { received } = f.away.app.transferParts, { finish } = received;
    await f.receive(true);
    if (name === "hang-name") made.put(name); else received.finish = (...given) => { made.put("wait"); return finish(...given); };
    t.after(() => rmSync(made.at(name), { force: true }));
    const id = await f.send(await f.folder(2));
    await f.until(() => f.row(f.host, id)?.state === "checking" && (name === "wait" || store(f.away).parts()[0]?.state === "placing"), "all files", id);
    const from = performance.now();
    if (side === "away") setTimeout(() => rmSync(made.at(name), { force: true }), 1_500);
    await f.restart(f[side]);
    if (side === "away") assert.ok(performance.now() - from < 20_000);
    rmSync(made.at(name), { force: true });
    await f.ends(id);
    assert.deepEqual([f.said(id), f.counts(), f.arrived().length, parts(f.away)], [["arrived null", "arrived null"], [1, 1], 1, []]);
  });
});

test("a start while the received folder does not answer: the service is there at once, and until then the other computer gets nothing", long, async t => {
  const f = await between(t, both), { host, away } = f, { made } = f.sides.away;
  await f.receive(true);
  const path = await f.folder(2);
  made.put("wait");
  t.after(() => rmSync(made.at("wait"), { force: true }));
  const from = performance.now();
  await f.restart(away);
  assert.ok(performance.now() - from < 8_000, "nobody waited for the folder");
  // Whatever this computer says about files over the link.
  const told: string[] = [], { devices } = away.app, { send } = devices;
  devices.send = (machine, body) => { const { op } = body as { op: string }; if (op.startsWith("files_")) told.push(op); return send.call(devices, machine, body); };
  await until(() => host.app.transferParts.own.counts(f.awayId) && away.app.transferParts.own.counts(f.hostId), "both marks").catch(() => f.linked());
  // The link is there, and the switch is on. A connection for files is closed without a word.
  assert.equal(away.view().receives!.find(item => item.machine === f.hostId)!.on, true);
  await until(() => host.app.devices.filesRoute(f.awayId) !== null, "the link");
  // The disk does not hold up the answer to this word, so only the start does.
  assert.ok(host.app.devices.send(f.awayId, { op: "files_over", id: crypto.randomUUID(), failed: false }));
  const { talk } = f.sides.away.running, said = f.wish(path), answer = await Promise.race([said, pause(1_500).then(() => "no answer" as const)]);
  assert.ok(answer === "no answer" || !answer.ok, JSON.stringify(answer));
  assert.deepEqual([talk.channels(), away.view().transfers, parts(away), told], [[], [], [], []]);
  const opened = f.host.app.devices.filesRoute(f.awayId) === "dial" ? await host.app.devices.openFiles(f.awayId) : null;
  if (opened) await until(() => opened.socket.destroyed, "the end of the connection");
  rmSync(made.at("wait"));
  await said;
  await f.until(() => f.sides.host.running.port.ready({ session: f.irisThere, machine: f.awayId, key: "" }), "the other computer");
  let id = "";
  await f.until(() => { if (!id) void f.wish(path).then(got => { if (got.ok) id ||= got.id; }); return id && f.row(away, id)?.state === "arrived"; }, "the transfer after that");
  assert.ok(f.arrived().length > 0);
});

test("a stop ends within its limit whatever the work does, and the next start goes on", long, async t => {
  await t.test("the child that names it hangs", async t => {
    const f = await between(t, both), { away } = f, { made } = f.sides.away;
    await f.receive(true);
    made.put("hang-name");
    t.after(() => rmSync(made.at("hang-name"), { force: true }));
    const id = await f.send(await f.folder(2));
    await f.until(() => store(away).parts()[0]?.state === "placing", "the work on the name", id);
    const from = performance.now();
    await away.app.stop();
    assert.ok(performance.now() - from < 4_000, `${performance.now() - from}`);
    rmSync(made.at("hang-name"));
    await f.restart(away);
    await f.ends(id);
    assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
  });
  await t.test("the work never ends", async t => {
    const f = await between(t, { host: quick, away: { ...quick, limits: { stop: 700 } } }), { away } = f, problems: unknown[] = [], seen = (problem: unknown) => { problems.push(problem); };
    process.on("unhandledRejection", seen);
    t.after(() => { process.off("unhandledRejection", seen); });
    await f.receive(true);
    let answer = (_: unknown) => {};
    const never = new Promise<unknown>(done => { answer = done; });
    store(away).finish = (() => never) as never;
    const id = await f.send(await f.folder(2));
    await f.until(() => f.row(away, id)?.state === "checking" && f.row(f.host, id)?.state === "checking", "all files", id);
    const from = performance.now();
    await away.app.stop();
    const took = performance.now() - from;
    assert.ok(took >= 650 && took < 4_000, String(took));
    // Its answer comes after the store was closed, and does nothing.
    answer(receivedRefusal("busy"));
    await pause(300);
    assert.deepEqual(problems, []);
    await f.restart(away);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.counts()], [["arrived null", "arrived null"], [1, 1]]);
  });
});

test("a connection for files that comes during the stop is closed", long, async t => {
  const f = await between(t), { host, away } = f, { running } = host.app.transferParts;
  await way(f, true).receive();
  const closing = running.close(), opened = await away.app.devices.openFiles(f.hostId);
  await closing;
  if (opened) {
    const wire = openWire(opened.socket);
    await wire.send({ op: "bring" }).catch(() => {});
    await until(() => opened.socket.destroyed, "the end of the connection");
  }
  assert.deepEqual([running.talk.channels(), parts(host)], [[], []]);
});

test("a service without pairing starts, shows no transfer, refuses a wish and stops", long, async t => {
  const made = computer(t, ownFolder(t)), f = await assembled(t, { files: { places: made.places } });
  assert.deepEqual([f.view().transfers, f.app.devices.port()], [[], null]);
  assert.equal(f.app.transferParts.running.port.ready({ session: "s", machine: "m", key: "k" }), false);
  refused(await f.submit({ kind: "transfer_cancel", machine: f.view().machines[0]!.id, transferId: crypto.randomUUID() }), "unknown_target");
  await f.restart();
  assert.deepEqual(f.view().transfers, []);
});

// The check after each action -------------------------------------------------------------------------------

// The fixture asks after each action whether everything reached the view. While a transfer runs it leaves out four fields, and no more.
const some = (view: WorkspaceView, change: object = {}, state: "running" | "paused" = "running"): WorkspaceView => ({ ...view, transfers: [{ machine: "m", id: "i", direction: "out", from: { chat: "a", machine: "m" }, to: { chat: "b", machine: "n" }, kind: "file",
  name: "river.txt", state, files: { done: 0, all: 2 }, bytes: { done: 1, all: 9 }, carried: 1, offeredAt: 1, movedAt: 1, nextTry: null, reason: null, space: null, saidBy: null, ...change }] });
const agree = (one: WorkspaceView, other: WorkspaceView) => { try { assert.deepEqual(withoutPace(one), withoutPace(other)); return true; } catch { return false; } };
test("the check of the fixture still fails when another field of a transfer that runs differs", long, async t => {
  const view = (await assembled(t)).view(), first = some(view);
  assert.equal(agree(first, some(view, { files: { done: 1, all: 2 }, bytes: { done: 5, all: 9 }, carried: 5, movedAt: 7 })), true, "the four fields");
  for (const change of [{ files: { done: 0, all: 3 } }, { bytes: { done: 1, all: 8 } }, { offeredAt: 2 }, { name: "hill.txt" }, { reason: "stalled" }, { nextTry: 5 }, { saidBy: "other_computer" }, { id: "j" }, { direction: "in" }]) {
    assert.equal(agree(first, some(view, change)), false, JSON.stringify(change));
  }
  assert.equal(agree(first, some(view, {}, "paused")), false, "its state");
  assert.equal(agree(first, { ...first, transfers: [] }), false, "the set of transfers");
  assert.equal(agree(first, { ...first, frozen: !first.frozen }), false, "something else on the page");
});
test("the check of the fixture still fails when a transfer that does not run differs in its bytes", long, async t => {
  const view = (await assembled(t)).view(), first = some(view, {}, "paused");
  assert.equal(agree(first, some(view, {}, "paused")), true);
  for (const change of [{ bytes: { done: 5, all: 9 } }, { files: { done: 1, all: 2 } }, { carried: 5 }, { movedAt: 7 }]) assert.equal(agree(first, some(view, change, "paused")), false, JSON.stringify(change));
});

// What the parts give each other -------------------------------------------------------------------------

test("one that came whole and gets no name: he deletes it on the page, and both computers and the record say how it ended", long, async t => {
  const f = await between(t), { host, away } = f, received = store(away), { finish } = received;
  await f.receive(true);
  received.finish = async () => receivedRefusal("busy");
  const id = await f.send(await f.folder(2));
  // The page shows it as soon as nothing works on it any more, and waits for no other change.
  await until(() => f.row(away, id)?.next_try && away.app.transferParts.running.unnamed.isFree(received.parts()[0]!), "the end of the work on its name");
  assert.equal(away.view().received!.unnamed.length, 1);
  received.finish = finish;
  const [part] = away.view().received!.unnamed;
  confirmed(await away.submit({ kind: "received_delete", partId: part!.id }));
  assert.deepEqual([f.said(id)[1], f.line(away, id)!.state], ["cancelled stopped", "cancelled"]);
  await f.ends(id);
  assert.deepEqual([f.line(host, id)!.state, f.arrived(), parts(away)], ["cancelled", [], []]);
});

test("what the other computer, the chats and the audit list get holds no path but the one that the receiving chat is told, and no name of a file but the first before the yes there", long, async t => {
  const f = await between(t), { host, away } = f, heard: string[] = [], { devices } = host.app, { send } = devices, it = way(f);
  devices.send = (machine, body) => { heard.push(JSON.stringify(body)); return send.call(devices, machine, body); };
  await f.receive(true);
  it.made.put("users/me/work/zebra/giraffe.txt", "tall");
  await it.approve(join(it.made.home, "work", "zebra"));
  const id = await it.send({ kind: "folder", path: join(it.made.home, "work", "zebra") });
  await f.ends(id);
  const all = (view: WorkspaceView) => JSON.stringify(view);
  assert.ok(it.came()!.files["zebra/giraffe.txt"] ?? it.came()!.files["giraffe.txt"]);
  // Over the link there are numbers only. The names go over the connection for files.
  assert.ok(heard.some(text => text.includes("files_told") || text.includes("files_size")) && heard.every(text => !/zebra|giraffe/.test(text) && !text.includes(it.made.root)));
  assert.equal(all(away.view()).includes(it.made.root), false);
  assert.equal(f.line(away, id)!.path!.includes(it.made.root), false);
  // On purpose one path reaches one chat: that of the folder in the received folder of its own computer, to the chat that the files are for, once they
  // arrived. Its last part is a name from the other computer. The chat that asked hears no path and no name.
  const [told, asked] = [await f.iris.call("inbox"), await f.sable.call("inbox")].map(answer => (answer as unknown as { transfers: { lines: { path?: string }[] } }).transfers.lines);
  assert.deepEqual(told!.map(({ path }) => path), [join(away.view().received!.path!, it.came()!.name)]);
  assert.deepEqual([JSON.stringify(told).includes(it.made.root), JSON.stringify(told).includes("giraffe"), /zebra|giraffe|path/.test(JSON.stringify(asked)), asked!.length], [false, false, false, 1]);
  for (const one of f.both) assert.doesNotMatch(JSON.stringify([one.app.actions.audit(null, 200), one.view().messages, one.view().tasks]), /zebra|giraffe/);
});

test("the mark taken back in the middle ends it, and a new mark starts nothing and switches nothing on", long, async t => {
  const f = await between(t), { host, away } = f;
  await f.receive(true);
  const path = await f.folder(3);
  f.before(1, async () => { confirmed(await unmark(away, f.hostId)); });
  const id = await f.send(path);
  await f.ends(id);
  await f.markAgain();
  await f.until(() => away.agent("Sable") && host.agent("Iris"), "both chats");
  await pause(200);
  assert.deepEqual([f.arrived(), away.view().receives!.map(({ on }) => on), parts(away)], [[], [false], []]);
});

test("the link breaks in the middle: it goes on by itself on the next one", long, async t => {
  const f = await between(t);
  await f.receive(true);
  const path = await f.folder(5);
  f.before(2, async () => { await cut(f.host, f.away, f.awayId); });
  const id = await f.send(path);
  await f.ends(id);
  assert.deepEqual([f.said(id), f.counts(), f.arrived().length], [["arrived null", "arrived null"], [1, 1], 1]);
});
