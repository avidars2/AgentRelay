// #49, step 1. The stored state of remote access: numbered secrets, the seal, the permit file,
// the start in every bad state, and an end of access that must hold. Nothing here is reachable
// from the shipped program. The credential store is simulated, see the kit.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { inspect } from "node:util";
import { spawnRun } from "../src/dashboard/devices/credentials.js";
import type { RemoteParts } from "../src/dashboard/remote/guard.js";
import { Permit, permitName } from "../src/dashboard/remote/permit.js";
import { keptEvents, keptRemoved, RemoteRecords, type Browser } from "../src/dashboard/remote/records.js";
import { entryNames, knockOf, sealHolds, sealInput, sealOf } from "../src/dashboard/remote/secrets.js";
import { addresses, id, minute, names, ready, self, world, type Place, type World } from "./ar11-remote-kit.js";

const both = [id(1), id(2)];
const ok = { ok: true };
const no = (why: string) => ({ ok: false, why });
const closed = (of: World) => {
  assert.equal(of.state.open, false);
  assert.deepEqual(of.inside(), []);
  assert.equal(of.state.serviceKeys(), null);
};
// Revoked in all three places, and no secret of an epoch is left.
const allGone = (of: World) => {
  closed(of);
  assert.equal(of.self().mode, "revoked");
  assert.equal(of.hasPermit(), false);
  assert.deepEqual(of.entries("remote.access"), []);
  assert.equal(of.self().leftovers, "");
};
const fileOf = (epoch: number, machine = self) => `${JSON.stringify({ version: 1, self: machine, epoch })}\n`;

test("these tests cannot start a program", async () => {
  assert.throws(() => spawn("true"), /start no program/);
  // The one function that the real store starts its tool with.
  await assert.rejects(async () => spawnRun("true", [], ""), /start no program/);
});

test("the names of the entries fit the store and belong to this machine", () => {
  const all = [names.key(1), names.room(2), names.access(7), names.pass(3), names.pin(id(9))];
  assert.deepEqual(all, [`remote.key.${self}.1`, `remote.room.${self}.2`, `remote.access.${self}.7`,
    `remote.pass.${self}.3`, `browser.${self}.${id(9)}`]);
  for (const name of all) {
    assert.match(name, /^[a-z0-9.]{1,80}$/);
    assert.equal(names.ours(name), true);
  }
  assert.ok(names.access(Number.MAX_SAFE_INTEGER).length <= 80);
  for (const other of ["identity." + self, `peer.${self}.${id(1)}`, names.access(0), `remote.access.${id(1)}.7`, names.pin("x")]) {
    assert.equal(names.ours(other), false, other);
  }
  assert.throws(() => entryNames("short"));
});

const sample = (method: Browser["method"]): Browser => ({
  id: id(1), name: "Phone", key: "a0b1", method,
  passkey: method === "password" ? null
    : { id: "cred", user: "user", key: "spki", algorithm: -7, counter: 3, eligible: true, backedUp: false },
  enrolledAt: 1, connectedAt: null, usedAt: null, provenAt: method === "password" ? 0 : 1_700_000_000_000,
  tries: 0, epoch: 7, seal: "", state: "active", removedAt: null
});
const [pin, access] = ["11".repeat(32), "22".repeat(32)];
const page = "https://agents.example.com";

test("seal and knock have the fixed form", () => {
  // Made with a second implementation, in Python with hmac and hashlib.
  assert.equal(knockOf(pin), "002882fee3214e3ecc9bba21b6999f93ab3c65928f23ddd1bb87abf8d1b44101");
  assert.equal(sealOf(pin, access, page, sample("passkey")), "8da53bee303a4780c58f371decd97a623f7aa7ba3d371a3e6f3c8bcaeca55396");
  assert.equal(sealOf(pin, access, page, sample("password")), "aa3d4f3c03df89a3324b004aa06531b41b11e5482f897bb5a1a84a5d387dc9e2");
});

test("the seal covers what the operator decided and nothing that changes by itself", () => {
  const row = sample("passkey");
  row.seal = sealOf(pin, access, page, row);
  assert.equal(sealHolds(pin, access, page, row), true);
  const key = row.passkey!;
  const covered: Partial<Browser>[] = [{ id: id(2) }, { key: "a0b2" }, { method: "password" }, { epoch: 8 }, { provenAt: 0 },
    { passkey: null }, { passkey: { ...key, id: "x" } }, { passkey: { ...key, user: "x" } }, { passkey: { ...key, key: "x" } },
    { passkey: { ...key, algorithm: -8 } }, { passkey: { ...key, eligible: false } }];
  for (const change of covered) assert.equal(sealHolds(pin, access, page, { ...row, ...change }), false, JSON.stringify(change));
  const free: Partial<Browser>[] = [{ name: "x" }, { connectedAt: 5 }, { usedAt: 5 }, { tries: 4 },
    { passkey: { ...key, counter: 9 } }, { passkey: { ...key, backedUp: true } }];
  for (const change of free) assert.equal(sealHolds(pin, access, page, { ...row, ...change }), true, JSON.stringify(change));
  assert.equal(sealHolds(pin, access, page + ":444", row), false);
  assert.equal(sealHolds(access, pin, page, row), false);
  assert.equal(sealHolds(pin, access, page, { ...row, seal: "" }), false);
  // The same characters, cut at another place.
  assert.notDeepEqual(sealInput(page, { ...row, passkey: { ...key, id: "cre", user: "duser" } }), sealInput(page, row));
});

test("a permit counts only when every byte is right", t => {
  const { home, permit: path } = world(t);
  const permit = new Permit(home, self);
  assert.equal(permit.allows(7), false);
  assert.equal(permit.write(7), true);
  assert.equal(permit.allows(7), true);
  assert.equal(fs.statSync(path).mode & 0o777, 0o600);
  assert.equal(permit.allows(8), false);
  assert.equal(new Permit(home, id(1)).allows(7), false);
  for (const text of ["", " ", fileOf(7).trim(), fileOf(7) + " ", fileOf(7).replace("1", "2"), "{}", "7"]) {
    fs.writeFileSync(path, text);
    assert.equal(permit.allows(7), false, JSON.stringify(text));
  }
  assert.equal(permit.write(7), true);
  assert.equal(permit.destroy(), true);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(permit.destroy(), true);
  // A link to a valid permit somewhere else is none.
  const other = join(home, "other");
  fs.writeFileSync(other, fileOf(7));
  fs.symlinkSync(other, path);
  assert.equal(permit.allows(7), false);
  assert.equal(permit.destroy(), true);
  assert.equal(fs.readFileSync(other, "utf8"), fileOf(7));
});

test("a permit that is emptied and synced counts as destroyed, and nothing less does", t => {
  const { home, permit: path } = world(t);
  const fail = () => { throw Error("Simulated failure"); };
  const order: string[] = [];
  const watched = new Permit(home, self, { ...fs,
    ftruncateSync: (file, length) => { order.push("empty"); fs.ftruncateSync(file, length); },
    fsyncSync: file => { order.push("sync"); fs.fsyncSync(file); },
    unlinkSync: name => { order.push("delete"); fs.unlinkSync(name); } });
  watched.write(7);
  order.length = 0;
  assert.equal(watched.destroy(), true);
  assert.deepEqual(order, ["empty", "sync", "delete", "sync"]);
  const cases: [string, Partial<typeof fs>, boolean, boolean][] = [
    ["cannot be deleted", { unlinkSync: fail }, true, false],
    ["cannot be emptied, but deleted", { ftruncateSync: fail }, true, false],
    ["cannot be emptied or deleted", { ftruncateSync: fail, unlinkSync: fail }, false, true],
    ["not synced and not deleted", { fsyncSync: fail, unlinkSync: fail }, false, false],
    ["nothing synced", { fsyncSync: fail }, false, false]
  ];
  for (const [name, broken, destroyed, valid] of cases) {
    assert.equal(new Permit(home, self).write(7), true);
    assert.equal(new Permit(home, self, { ...fs, ...broken }).destroy(), destroyed, name);
    assert.equal(new Permit(home, self).allows(7), valid, name);
  }
  for (const broken of [{ fsyncSync: fail }, { renameSync: fail }, { writeFileSync: fail }]) {
    fs.rmSync(path, { force: true });
    const written = new Permit(home, self, { ...fs, ...broken }).write(7);
    assert.equal(written, false);
    assert.equal(new Permit(home, self).allows(7), false);
  }
});

test("set up, on, off and on again", async t => {
  const of = world(t);
  const state = of.open();
  assert.deepEqual(await state.start(), no("not_set_up"));
  assert.deepEqual(await state.turnOn(), no("not_set_up"));
  assert.deepEqual(of.calls, [], "the store is not touched before the set-up");
  assert.deepEqual(await state.setUp(addresses), ok);
  assert.deepEqual(of.entries(), [names.access(1), names.key(1), names.room(1)]);
  assert.deepEqual([state.mode, state.epoch, state.open, of.hasPermit()], ["off", 1, false, false]);
  assert.deepEqual(await state.setUp(addresses), no("not_now"));
  assert.deepEqual(await state.turnOn(), ok);
  assert.equal(fs.readFileSync(of.permit, "utf8"), fileOf(1));
  assert.deepEqual(state.serviceKeys(), { key: of.vault.get(names.key(1)), room: of.vault.get(names.room(1)) });
  assert.deepEqual(await state.turnOn(), no("not_now"));
  const off = state.turnOff();
  assert.deepEqual([off.permit, off.database, await off.store], [true, true, false]);
  assert.deepEqual([state.mode, state.epoch, of.hasPermit(), state.unsaved], ["off", 1, false, false]);
  closed(of);
  assert.equal(of.entries("remote.access").length, 1);
  assert.deepEqual(await of.restart(), ok);
  closed(of);
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.state.open, true);
});

test("off suspends nobody, and cannot undo a revoke", async t => {
  const of = await ready(t);
  of.state.turnOff();
  closed(of);
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(of.inside(), both);
  of.state.revoke();
  of.state.turnOff();
  assert.equal(of.state.mode, "revoked");
  assert.deepEqual(await of.state.turnOn(), no("not_now"));
  of.state.lock();
  assert.deepEqual(await of.state.turnOn(), no("not_now"));
  closed(of);
});

test("without a right permit nothing is read from the store, and the access secret is deleted once", async t => {
  const bad: [string, (of: World) => void][] = [
    ["missing", of => fs.rmSync(of.permit)],
    ["empty", of => fs.writeFileSync(of.permit, "")],
    ["another epoch", of => fs.writeFileSync(of.permit, fileOf(2))],
    ["another machine", of => fs.writeFileSync(of.permit, fileOf(1, id(1)))],
    ["no file", of => { fs.rmSync(of.permit); fs.mkdirSync(of.permit); }],
    ["unreadable", of => fs.chmodSync(of.permit, 0)]
  ];
  for (const [name, spoil] of bad) for (const failing of [false, true]) {
    // Nothing is unreadable for this user.
    if (name === "unreadable" && process.getuid?.() === 0) continue;
    const of = await ready(t);
    of.abandon();
    spoil(of);
    if (failing) of.failing.add("store");
    const state = of.open();
    assert.deepEqual(await state.start(), no("revoked"), name);
    assert.deepEqual(of.calls, ["delete " + names.access(1)], name);
    closed(of);
    assert.deepEqual([of.self().mode, of.self().epoch], ["revoked", 2], name);
    assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "suspended" });
    assert.equal(of.entries("remote.access").length, failing ? 1 : 0);
    // Not again by itself while it runs. The next start tries once more, from the note.
    await of.pass();
    assert.equal(of.calls.length, 1);
    if (name !== "no file") assert.deepEqual(await of.restart(), ok);
    if (name !== "no file") allGone(of);
  }
});

test("a store that does not answer is not a missing secret: nothing is written", async t => {
  const of = await ready(t);
  for (let answered = 0; answered < 5; answered++) {
    of.abandon();
    const state = of.open();
    const [before, permit] = [of.dump(), fs.readFileSync(of.permit, "utf8")];
    const { arrived, release } = of.hold(answered + 1);
    const start = state.start();
    await arrived;
    of.failing.add("store");
    release();
    assert.deepEqual(await start, no("store_locked"));
    of.failing.clear();
    closed(of);
    assert.equal(of.dump(), before);
    assert.equal(fs.readFileSync(of.permit, "utf8"), permit);
    assert.equal(of.timers.size, 0, "nothing repeats by itself");
    // "Try again".
    assert.deepEqual(await state.start(), ok);
    assert.deepEqual(of.inside(), both);
  }
});

test("a missing or damaged access secret ends access for all", async t => {
  for (const spoil of [(of: World) => of.vault.delete(names.access(1)), (of: World) => of.damaged.add(names.access(1))]) {
    for (const on of [true, false]) {
      const of = await ready(t, 2, on);
      of.abandon();
      spoil(of);
      const state = of.open();
      assert.deepEqual(await (on ? state.start() : state.turnOn()), no("revoked"));
      assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "suspended" });
      allGone(of);
      assert.deepEqual(state.log().map(({ event }) => event), ["revoked"]);
    }
  }
});

test("a damaged service key keeps access closed until the operator starts over", async t => {
  const of = await ready(t);
  of.vault.delete(names.room(1));
  assert.deepEqual(await of.restart(), no("damaged"));
  closed(of);
  assert.equal(of.self().mode, "on");
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "removed" });
  assert.deepEqual([of.state.mode, of.hasPermit()], ["off", false]);
  // The number of the revoke is not used again.
  assert.deepEqual(of.entries(), [names.access(3), names.key(2), names.room(2)]);
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(of.inside(), []);
});

test("one bad pin or row costs that browser its place and no other", async t => {
  const sql = (of: World, text: string) => { of.db.exec(text); };
  const one = `WHERE id = '${id(1)}'`;
  const spoil: ((of: World) => void)[] = [
    of => { of.vault.delete(names.pin(id(1))); },
    of => { of.damaged.add(names.pin(id(1))); },
    of => { of.vault.set(names.pin(id(1)), "33".repeat(32)); },
    of => { of.vault.set(names.pin(id(1)), of.vault.get(names.pin(id(2)))!); },
    of => sql(of, `UPDATE dash_remote_browsers SET key='ff' ${one}`),
    of => sql(of, `UPDATE dash_remote_browsers SET provenAt=provenAt+1 ${one}`),
    of => sql(of, `UPDATE dash_remote_browsers SET epoch=2 ${one}`),
    of => sql(of, `UPDATE dash_remote_browsers SET method='password' ${one}`)
  ];
  for (const change of spoil) {
    const of = await ready(t);
    change(of);
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual(of.inside(), [id(2)]);
    assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "active" });
  }
});

test("a row or an old name that somebody wrote into the database adds nothing", async t => {
  const of = await ready(t);
  of.vault.set("identity." + self, "44".repeat(32));
  of.state.revoke();
  await of.idle();
  of.db.exec(`UPDATE dash_remote_self SET mode='on', leftovers='identity.${self} nonsense'`);
  of.db.exec("UPDATE dash_remote_browsers SET state='active'");
  assert.deepEqual(await of.restart(), no("revoked"));
  closed(of);
  of.db.exec(`UPDATE dash_remote_self SET leftovers='identity.${self} ${names.pass(1)}'`);
  of.vault.set(names.pass(1), "55".repeat(32));
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.vault.has(names.pass(1)), false);
  assert.ok(of.vault.has("identity." + self));
});

test("a row that is sealed for another epoch does not count", async t => {
  const of = await ready(t);
  const row = of.state.browsers()[0]!;
  row.epoch = 2;
  const seal = sealOf(of.vault.get(names.pin(row.id))!, of.vault.get(names.access(1))!, addresses.page, row);
  of.db.prepare("UPDATE dash_remote_browsers SET epoch=2, seal=? WHERE id=?").run(seal, row.id);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(2)]);
});

test("the permit is written last and destroyed first", async t => {
  const of = await ready(t, 1);
  const steps = () => of.trace.splice(0).filter(step => step !== "writeFileSync" && step !== "unlinkSync" && step !== "fsyncSync");
  steps();
  await of.state.revoke().store;
  await of.idle();
  assert.deepEqual(steps(), ["ftruncateSync", "commit", "delete", "commit"]);
  assert.deepEqual(await of.state.letBackIn([id(1)]), ok);
  await of.idle();
  assert.deepEqual(steps(), ["commit", "set", "commit", "renameSync"]);
  of.state.turnOff();
  assert.deepEqual(steps(), ["ftruncateSync", "commit"]);
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(steps(), ["commit", "renameSync"]);
});

test("without its permit access is not switched on", async t => {
  const of = await ready(t, 2, false);
  of.failing.add("permit");
  assert.deepEqual(await of.state.turnOn(), no("permit"));
  closed(of);
  assert.equal(of.self().mode, "off");
  of.failing.clear();
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(of.inside(), both);
});

test("a commit that fails leaves the database usable", async t => {
  const of = await ready(t);
  of.commitFails = true;
  const { permit, database } = of.state.revoke();
  assert.deepEqual([permit, database, of.self().mode], [true, false, "on"]);
  of.commitFails = false;
  await of.pass();
  allGone(of);
});

// Every combination of the three places that can fail at a revoke, each with a restart.
test("after a revoke one of the three places is enough", async t => {
  for (let mask = 0; mask < 8; mask++) for (const kind of ["revoke", "lock"] as const) {
    const failing = (["permit", "database", "store"] as Place[]).filter((_, index) => mask & (1 << index));
    const label = `${kind}, failing: ${failing.join(", ") || "none"}`;
    const all = failing.length === 3;
    const of = await ready(t);
    for (const place of failing) of.failing.add(place);
    const ended = of.state[kind]();
    // In the same turn, whatever failed.
    closed(of);
    assert.deepEqual([of.state.mode, of.state.epoch], [kind === "lock" ? "locked" : "revoked", 2], label);
    assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "suspended" }, label);
    assert.deepEqual([ended.permit, ended.database], [!failing.includes("permit"), !failing.includes("database")], label);
    assert.equal(await ended.store, !failing.includes("store"), label);
    assert.equal(of.state.unsaved, all, label);
    const result = await of.restart();
    if (all) {
      // What remains: three faults and a restart before one repeat works.
      assert.deepEqual(result, ok, label);
      assert.deepEqual(of.inside(), both, label);
      continue;
    }
    assert.deepEqual(result, failing.includes("database") ? no("revoked") : ok, label);
    closed(of);
    // The start has put the other places in order.
    assert.equal(of.hasPermit(), false, label);
    assert.deepEqual(of.entries("remote.access"), [], label);
    assert.equal(of.self().mode, kind === "lock" && !failing.includes("database") ? "locked" : "revoked", label);
    assert.deepEqual(await of.restart(), ok, label);
    closed(of);
  }
});

test("one place is enough even when the others still fail after the restart", async t => {
  for (const works of ["permit", "database", "store"] as Place[]) {
    const of = await ready(t);
    const broken = (["permit", "database", "store"] as Place[]).filter(place => place !== works);
    for (const place of broken) of.failing.add(place);
    await of.state.revoke().store;
    for (let start = 0; start < 3; start++) {
      of.abandon();
      // The tables exist, so only reading is needed to open.
      const state = of.open();
      // A store that never answers says neither "missing" nor "there", and access stays closed.
      await state.start();
      closed(of);
    }
  }
});

test("a revoke that nobody saved is repeated each minute, and by any one place", async t => {
  for (const back of ["permit", "database", "store"] as Place[]) {
    const of = await ready(t);
    for (const place of ["permit", "database", "store"] as Place[]) of.failing.add(place);
    await of.state.revoke().store;
    await of.pass();
    assert.equal(of.state.unsaved, true);
    // The clock of the wall has no say in it.
    of.clock.now -= 40 * 24 * 60 * minute;
    of.failing.delete(back);
    await of.pass();
    assert.equal(of.state.unsaved, false, back);
    const failing = new Set(of.failing);
    of.abandon();
    failing.delete("store");
    of.failing.clear();
    for (const place of failing) of.failing.add(place);
    const state = of.open();
    await state.start();
    closed(of);
    of.failing.clear();
    await of.pass();
    await of.restart();
    allGone(of);
  }
});

test("once everything is in place nothing repeats", async t => {
  const of = await ready(t);
  of.failing.add("database");
  await of.state.revoke().store;
  assert.equal(of.timers.size, 1);
  of.failing.clear();
  await of.pass();
  allGone(of);
  assert.equal(of.timers.size, 0);
});

test("a clean stop tries once more, for three seconds at most", async t => {
  const all = ["permit", "database", "store"] as Place[];
  for (const back of all) {
    const of = await ready(t);
    for (const place of all) of.failing.add(place);
    await of.state.revoke().store;
    of.failing.delete(back);
    await of.state.stop();
    assert.deepEqual([...of.timers], []);
    const result = await of.restart();
    assert.deepEqual(result, back === "database" ? ok : no("revoked"), back);
    allGone(of);
  }
  const of = await ready(t);
  for (const place of all) of.failing.add(place);
  await of.state.revoke().store;
  const { arrived } = of.hold();
  let over = false;
  const stopping = of.state.stop().then(() => { over = true; });
  await arrived;
  assert.equal(over, false);
  assert.deepEqual([...of.timers].map(({ delayMs }) => delayMs), [3000]);
  for (const { run } of of.timers) run();
  await stopping;
  assert.equal(over, true);
});

test("a stop without anything unsaved leaves access as it is, and ends this object", async t => {
  const of = await ready(t);
  await of.state.stop();
  closed(of);
  assert.deepEqual(of.calls, []);
  for (const result of [await of.state.start(), await of.state.turnOn(), await of.state.letBackIn([]), await of.state.letBackOne(id(1)),
    await of.state.setUp(addresses), await of.state.startOver()]) assert.deepEqual(result, no("stopped"));
  assert.equal(await of.state.remove(id(1)), null);
  const late = of.state.revoke();
  assert.deepEqual([late.permit, late.database], [false, false]);
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
});

test("a repeat never writes over another epoch", async t => {
  const of = await ready(t);
  of.failing.add("database");
  await of.state.revoke().store;
  of.failing.clear();
  const other = new DatabaseSync(join(of.home, "tasks.sqlite"));
  other.exec("UPDATE dash_remote_self SET epoch=9, lastEpoch=9");
  other.close();
  const before = of.dump();
  await of.pass();
  assert.equal(of.dump(), before);
});

test("access returns only for the chosen browsers, and each needs a proof", async t => {
  const of = await ready(t, 4);
  of.state.revoke();
  await of.idle();
  assert.deepEqual(await of.state.letBackIn([id(2), id(4), id(2)]), ok);
  await of.idle();
  assert.deepEqual(of.inside(), [id(2), id(4)]);
  for (const row of of.state.browsers()) {
    const chosen = row.id === id(2) || row.id === id(4);
    assert.deepEqual([row.state, row.provenAt > 0, row.tries, row.epoch], [chosen ? "active" : "suspended", !chosen, 0, chosen ? 3 : 1]);
  }
  assert.deepEqual([of.state.mode, of.state.epoch, fs.readFileSync(of.permit, "utf8")], ["on", 3, fileOf(3)]);
  assert.deepEqual(of.entries("remote.access"), [names.access(3)]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(2), id(4)]);
  // One more later, in the same epoch.
  assert.deepEqual(await of.state.letBackOne(id(1)), ok);
  assert.equal(of.state.epoch, 3);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(1), id(2), id(4)]);
  assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "not_now", browser: id(1) });
  assert.deepEqual(await of.state.letBackIn([id(3)]), no("not_now"));
});

test("a browser without its pin, a removed one and an unknown one cannot be let back in", async t => {
  const of = await ready(t, 3);
  await of.state.remove(id(3));
  of.state.revoke();
  await of.idle();
  of.vault.delete(names.pin(id(1)));
  const refused = async (chosen: string[], why: string, browser: string) => {
    assert.deepEqual(await of.state.letBackIn(chosen), { ok: false, why, browser });
    closed(of);
    assert.deepEqual(of.entries("remote.access"), []);
  };
  await refused(both, "no_pin", id(1));
  await refused([id(2), id(3)], "not_now", id(3));
  await refused([id(9)], "not_now", id(9));
  of.damaged.add(names.pin(id(2)));
  await refused([id(2)], "no_pin", id(2));
  of.damaged.clear();
  assert.deepEqual(await of.state.letBackIn([id(2)]), ok);
  assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "no_pin", browser: id(1) });
  assert.equal(of.rows()[id(1)], "suspended");
  assert.deepEqual(of.inside(), [id(2)]);
});

test("a return that fails anywhere leaves access revoked and no secret", async t => {
  const of = await ready(t);
  of.state.revoke();
  await of.idle();
  for (const place of ["database", "permit"] as Place[]) {
    of.failing.add(place);
    assert.deepEqual(await of.state.letBackIn(both), no(place));
    of.failing.clear();
    await of.idle();
    allGone(of);
    assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "suspended" });
  }
  // The database refuses only the last transaction.
  const { arrived, release } = of.hold(5);
  const back = of.state.letBackIn(both);
  await arrived;
  of.failing.add("database");
  release();
  assert.deepEqual(await back, no("database"));
  assert.deepEqual(of.entries("remote.access"), []);
  assert.deepEqual(await of.restart(), ok);
  allGone(of);
  of.failing.add("store");
  assert.deepEqual(await of.state.letBackIn(both), no("store_locked"));
  of.failing.clear();
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.deepEqual(of.inside(), both);
});

test("a deletion that was put off never hits the secret of a later epoch", async t => {
  const of = await ready(t);
  of.failing.add("store");
  assert.equal(await of.state.revoke().store, false);
  of.failing.clear();
  assert.deepEqual(of.entries("remote.access"), [names.access(1)]);
  assert.deepEqual(await of.state.letBackIn(both), ok);
  await of.idle();
  assert.deepEqual(of.entries("remote.access"), [names.access(3)]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
  // The same, but the late deletion runs only after a restart.
  of.failing.add("store");
  await of.state.revoke().store;
  of.failing.clear();
  const { arrived, release } = of.hold(6);
  const back = of.state.letBackIn(both);
  await back;
  await arrived;
  release(true);
  await of.idle();
  assert.equal(of.entries("remote.access").length, 2);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.entries("remote.access"), [names.access(5)]);
  assert.deepEqual(of.inside(), both);
});

test("an attempt that failed never shares its names with the next one", async t => {
  const of = await ready(t);
  of.state.revoke();
  await of.idle();
  // The new secret is written, and then neither the look nor its deletion works.
  const { arrived, release } = of.hold(5);
  const back = of.state.letBackIn(both);
  await arrived;
  of.state.revoke();
  release();
  await back;
  await of.idle();
  const written = of.calls.filter(call => call.startsWith("set"));
  assert.deepEqual(await of.state.letBackIn(both), ok);
  const later = of.calls.filter(call => call.startsWith("set"));
  assert.equal(new Set(later).size, written.length + 1);
  assert.deepEqual(of.entries("remote.access"), [names.access(of.state.epoch)]);
});

test("a removal holds when the database or the pin is gone, and else takes the permit", async t => {
  for (const failing of [[], ["database"], ["store"], ["database", "store"], ["permit", "database", "store"]] as Place[][]) {
    const label = failing.join(", ") || "none";
    const of = await ready(t);
    for (const place of failing) of.failing.add(place);
    const removal = of.state.remove(id(1));
    // In the same turn. The other one stays.
    assert.deepEqual(of.inside(), [id(2)], label);
    const result = await removal;
    const lost = failing.length > 1;
    assert.deepEqual(result, { database: !failing.includes("database"), store: !failing.includes("store"),
      permit: !lost ? "kept" : failing.includes("permit") ? "failed" : "destroyed" }, label);
    assert.equal(of.state.unsaved, lost, label);
    assert.deepEqual(of.inside(), [id(2)], label);
    const started = await of.restart();
    if (failing.length === 3) {
      assert.deepEqual(of.inside(), both);
      continue;
    }
    assert.deepEqual(started, lost ? no("revoked") : ok, label);
    assert.deepEqual(of.inside(), lost ? [] : [id(2)], label);
    if (!lost) assert.deepEqual(of.entries("browser"), [names.pin(id(2))]);
  }
});

test("an unsaved removal is repeated for its own browser and stays out of a later return", async t => {
  const of = await ready(t);
  of.failing.add("database").add("store");
  await of.state.remove(id(1));
  await of.pass();
  assert.equal(of.state.unsaved, true);
  of.failing.clear();
  await of.pass();
  assert.equal(of.state.unsaved, false);
  assert.equal(of.timers.size, 0);
  assert.deepEqual(of.entries("browser"), [names.pin(id(2))]);
  // The permit does not come back by itself.
  assert.deepEqual(await of.restart(), no("revoked"));
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "suspended" });
  assert.deepEqual(await of.state.letBackIn([id(2)]), ok);
  // Now the removal fails, and access returns before its repeat.
  of.failing.add("database").add("store");
  await of.state.remove(id(2));
  await of.state.revoke().store;
  of.failing.clear();
  assert.deepEqual(await of.state.letBackIn([]), ok);
  await of.pass();
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.state.open, true);
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "removed" });
});

test("a sign-out is stored, and one that is not saved leaves the permit alone", async t => {
  const of = await ready(t);
  const proven = () => of.state.browsers().map(({ provenAt }) => provenAt > 0);
  assert.equal(of.state.signOut(id(1)), true);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(proven(), [false, true]);
  assert.deepEqual(of.inside(), both);
  of.failing.add("database");
  assert.equal(of.state.signOut(id(2)), false);
  assert.deepEqual(proven(), [false, false]);
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await of.restart(), ok);
  // It held only while the service ran.
  assert.deepEqual(proven(), [false, true]);
  of.state.revoke();
  assert.equal(of.state.signOut(id(1)), null);
});

test("an old copy of the directory brings back nobody who was revoked or removed", async t => {
  const of = await ready(t);
  of.abandon();
  const copy = join(of.home, "copy");
  const keep = () => {
    fs.rmSync(copy, { recursive: true, force: true });
    fs.mkdirSync(copy);
    for (const file of ["tasks.sqlite", permitName]) fs.copyFileSync(join(of.home, file), join(copy, file));
  };
  const putBack = (files = ["tasks.sqlite", permitName]) => {
    of.abandon();
    for (const file of files) fs.copyFileSync(join(copy, file), join(of.home, file));
    of.open();
    return of.restart();
  };
  keep();
  of.open();
  await of.state.start();
  await of.state.revoke().store;
  assert.deepEqual(await putBack(), no("revoked"));
  allGone(of);
  // After a return the old copy, or a part of it, still counts for nothing.
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.deepEqual(await putBack([permitName]), no("revoked"));
  await of.state.letBackIn(both);
  assert.deepEqual(await putBack(["tasks.sqlite"]), no("revoked"));
  closed(of);
  assert.equal(of.self().mode, "revoked");
  await of.state.letBackIn(both);
  of.abandon();
  keep();
  of.open();
  await of.state.start();
  await of.state.remove(id(1));
  assert.deepEqual(await putBack(), ok);
  assert.deepEqual(of.inside(), [id(2)]);
  assert.equal(of.rows()[id(1)], "suspended");
  assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "no_pin", browser: id(1) });
});

// A crash before each single step that touches a disk or the store, and after the last one.
type Job = { name: string; on?: boolean; before?: (of: World) => Promise<void>; run(of: World): Promise<unknown>; check(of: World, done: boolean): void };
const revoked = async (of: World) => { of.state.revoke(); await of.idle(); };
const jobs: Job[] = [
  { name: "revoke", run: of => of.state.revoke().store, check(of, done) {
    if (done) allGone(of); else assert.ok(!of.state.open || of.inside().length === 2);
  } },
  { name: "off", run: async of => { of.state.turnOff(); }, check(of, done) { if (done) closed(of); } },
  { name: "on", on: false, run: of => of.state.turnOn(), check(of, done) { if (done) assert.deepEqual(of.inside(), both); } },
  { name: "return", before: revoked, run: of => of.state.letBackIn([id(2)]), check(of, done) {
    assert.deepEqual(of.inside(), of.state.open ? [id(2)] : []);
    assert.equal(of.rows()[id(1)], "suspended");
    if (done) assert.equal(of.state.open, true);
  } },
  { name: "return of one", before: async of => { await revoked(of); await of.state.letBackIn([id(2)]); await of.idle(); },
    run: of => of.state.letBackOne(id(1)), check(of, done) { assert.deepEqual(of.inside(), done ? both : [id(2)]); } },
  { name: "removal", run: of => of.state.remove(id(1)), check(of, done) {
    if (done) assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "active" });
    assert.ok(of.inside().includes(id(2)));
  } },
  { name: "start over", run: of => of.state.startOver(), check(of, done) {
    if (done) assert.deepEqual([of.state.mode, of.self().keySet], ["off", 2]);
    // Before its first transaction the old state stands. After it everyone is gone for good.
    const rows = Object.values(of.rows());
    assert.ok(rows.every(state => state === "removed") || of.self().keySet === 1);
  } }
];
test("a crash after any step leaves an old or a new state, and no secret that nobody knows", async t => {
  for (const job of jobs) {
    let shut = false;
    for (let crashAt = 1, done = false; !done; crashAt++) {
      const label = `${job.name}, crash before step ${crashAt}`;
      const of = await ready(t, 2, job.on ?? true);
      await job.before?.(of);
      await of.idle();
      Object.assign(of.steps, { count: 0, crashAt });
      await job.run(of);
      await of.idle();
      done = of.steps.count < crashAt;
      assert.ok(crashAt < 60, label);
      await of.restart();
      try {
        job.check(of, done);
        if (job.name === "revoke" || job.name === "off") {
          // Once one place has it, no later crash brings access back.
          assert.ok(!shut || !of.state.open);
          shut ||= !of.state.open;
        }
        const { mode, epoch, keySet, leftovers } = of.self();
        const live = keySet ? [names.key(Number(keySet)), names.room(Number(keySet)),
          ...mode === "on" || mode === "off" ? [names.access(Number(epoch))] : []] : [];
        // One more start, because a start without a permit deletes only the access secret.
        await of.restart();
        assert.equal(of.self().leftovers, "", String(leftovers));
        assert.deepEqual(of.entries(), [...live, ...of.state.browsers().filter(({ state }) => state !== "removed")
          .map(({ id }) => names.pin(id))].sort());
        assert.equal(of.hasPermit(), of.state.open);
      } catch (error) {
        throw Error(label, { cause: error });
      }
    }
  }
});

test("a crash while the first keys are made leaves all of them or none", async t => {
  for (let crashAt = 1, done = false; !done; crashAt++) {
    const of = world(t);
    of.open();
    Object.assign(of.steps, { count: 0, crashAt });
    await of.state.setUp(addresses);
    await of.idle();
    done = of.steps.count < crashAt;
    await of.restart();
    assert.equal(of.entries().length, done ? 3 : 0, `crash before step ${crashAt}`);
    assert.equal(of.self().keySet, done ? 1 : 0);
    if (!done) assert.deepEqual(await of.state.setUp(addresses), ok);
  }
});

// The rule for every wait. The store is held at each of its calls in turn, something else
// happens, and the store goes on.
type Meanwhile = "revoke" | "lock" | "turnOff" | "stop" | "remove" | "startOver";
async function meanwhile(of: World, what: Meanwhile) {
  if (what === "remove") return void of.state.remove(id(1));
  if (what === "startOver") return void of.state.startOver();
  if (what === "stop") return void of.state.stop();
  of.state[what]();
}
async function everyWait(make: () => Promise<World>, run: (of: World) => Promise<unknown>, others: Meanwhile[],
  check: (of: World, what: Meanwhile, result: unknown, at: number) => void | Promise<void>) {
  const dry = await make();
  dry.calls.length = 0;
  const result = await run(dry);
  // Only the calls that the answer waits for.
  const waits = dry.calls.findLastIndex(call => !call.startsWith("delete")) + 1;
  assert.deepEqual(result, ok);
  assert.ok(waits > 0);
  await dry.idle();
  for (const what of others) for (let at = 1; at <= waits; at++) {
    const of = await make();
    of.calls.length = 0;
    const { arrived, release } = of.hold(at);
    const running = run(of);
    await arrived;
    await meanwhile(of, what);
    release();
    const answer = await running;
    await of.idle();
    try {
      // Whoever has lost asks the store for nothing more, and writes nothing more to it.
      // A call behind a deletion stands in the line already.
      if (what !== "startOver" && what !== "remove" && !of.calls[at - 1]!.startsWith("delete")) assert.deepEqual(of.calls.slice(at).filter(call => !call.startsWith("delete")), []);
      await check(of, what, answer, at);
    } catch (error) {
      throw Error(`${what} during call ${at}`, { cause: error });
    }
  }
}

test("wait 1: what happens while the secrets are read wins over switching on and a start", async t => {
  await everyWait(() => ready(t, 2, false), of => of.state.turnOn(), ["revoke", "lock", "turnOff", "stop"], async (of, what, result) => {
    assert.deepEqual(result, no("changed"));
    closed(of);
    assert.equal(of.hasPermit(), false);
    await of.restart();
    closed(of);
    assert.equal(of.self().mode, what === "revoke" ? "revoked" : what === "lock" ? "locked" : "off");
  });
  const started = async () => { const of = await ready(t); of.abandon(); of.open(); return of; };
  await everyWait(started, of => of.state.start(), ["revoke", "lock", "turnOff", "stop"], async (of, what, result) => {
    assert.deepEqual(result, no("changed"));
    closed(of);
    // A stop is no end of access.
    assert.equal(of.hasPermit(), what === "stop");
    await of.restart();
    assert.equal(of.state.open, what === "stop");
  });
  await everyWait(started, of => of.state.start(), ["remove"], async (of, _, result) => {
    assert.deepEqual(result, ok);
    assert.deepEqual(of.inside(), [id(2)]);
    assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "active" });
  });
});

test("wait 2: a start that finds the secret missing writes only over what it read", async t => {
  const of = await ready(t);
  of.abandon();
  of.vault.delete(names.access(1));
  of.open();
  const { arrived, release } = of.hold();
  const start = of.state.start();
  await arrived;
  of.state.turnOff();
  release();
  assert.deepEqual(await start, no("changed"));
  assert.deepEqual([of.self().mode, of.self().epoch], ["off", 1]);
  // Another epoch stands there by then.
  const late = await ready(t);
  late.abandon();
  late.vault.delete(names.access(1));
  late.open();
  const wait = late.hold();
  const second = late.state.start();
  await wait.arrived;
  late.db.exec("UPDATE dash_remote_self SET epoch=9, lastEpoch=9");
  const before = late.dump();
  wait.release();
  await second;
  assert.equal(late.dump(), before);
  closed(late);
});

test("waits 3 and 4: first keys and new keys are deleted when something else happened", async t => {
  const fresh = async () => { const of = world(t); of.open(); return of; };
  await everyWait(fresh, of => of.state.setUp(addresses), ["revoke", "lock", "turnOff", "stop"], (of, _, result) => {
    assert.deepEqual(result, no("changed"));
    assert.deepEqual(of.entries(), []);
    assert.equal(of.self().keySet, 0);
  });
  await everyWait(() => ready(t), of => of.state.startOver(), ["revoke", "lock", "turnOff", "stop"], async (of, _, result) => {
    assert.deepEqual(result, no("changed"));
    await of.restart();
    assert.deepEqual(of.entries(), []);
    assert.equal(of.self().keySet, 0);
    assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "removed" });
    assert.deepEqual(await of.state.startOver(), ok);
    assert.deepEqual(await of.state.turnOn(), ok);
  });
});

test("waits 12 and 13: what happens during a return wins over it", async t => {
  const suspended = async () => { const of = await ready(t); await revoked(of); return of; };
  await everyWait(suspended, of => of.state.letBackIn(both), ["revoke", "lock", "turnOff", "stop", "remove", "startOver"],
    async (of, what, result) => {
      assert.deepEqual(result, no("changed"));
      closed(of);
      if (what !== "startOver") assert.deepEqual(of.entries("remote.access"), []);
      assert.equal(of.hasPermit(), false);
      await of.restart();
      closed(of);
      if (what === "remove") assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "suspended" });
    });
  const one = async () => { const of = await suspended(); assert.deepEqual(await of.state.letBackIn([id(2)]), ok); await of.idle(); return of; };
  await everyWait(one, of => of.state.letBackOne(id(1)), ["revoke", "lock", "turnOff", "stop", "remove"], async (of, what, result) => {
    assert.deepEqual(result, no("changed"));
    assert.ok(!of.inside().includes(id(1)));
    assert.equal(of.rows()[id(1)], what === "remove" ? "removed" : "suspended");
    await of.restart();
    assert.ok(!of.inside().includes(id(1)));
  });
});

// An answer passes through a few turns before its caller goes on. A revoke can fall into each.
test("a revoke in any turn after the last wait still wins", async t => {
  const off = () => ready(t, 1, false);
  const started = async () => { const of = await ready(t, 1); of.abandon(); of.open(); return of; };
  const suspended = async () => { const of = await ready(t, 1); await revoked(of); return of; };
  const empty = async () => { const of = await suspended(); await of.state.letBackIn([]); await of.idle(); return of; };
  const ways: [() => Promise<World>, (of: World) => Promise<unknown>][] = [
    [off, of => of.state.turnOn()], [started, of => of.state.start()],
    [suspended, of => of.state.letBackIn([id(1)])], [empty, of => of.state.letBackOne(id(1))]
  ];
  for (const [make, run] of ways) {
    const dry = await make();
    dry.calls.length = 0;
    await run(dry);
    const waits = dry.calls.filter(call => !call.startsWith("delete")).length;
    for (let at = 1; at <= waits; at++) for (let turns = 0; turns < 16; turns++) {
      const of = await make();
      const { arrived, release } = of.hold(at);
      const running = run(of);
      await arrived;
      release();
      for (let turn = 0; turn < turns; turn++) await null;
      of.state.revoke();
      await running;
      await of.idle();
      allGone(of);
      assert.deepEqual(of.rows(), { [id(1)]: "suspended" });
      assert.deepEqual(of.state.log().at(-1)?.event, "revoked");
      of.db.close();
    }
  }
});

test("a start in between does not delete the secret of a return that is under way", async t => {
  const of = await ready(t);
  await revoked(of);
  const { arrived, release } = of.hold(5);
  const back = of.state.letBackIn(both);
  await arrived;
  const start = of.state.start();
  release();
  assert.deepEqual([await start, await back], [ok, ok]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
});

test("of two returns at once only one counts", async t => {
  const of = await ready(t);
  await revoked(of);
  const results = await Promise.all([of.state.letBackIn([id(1)]), of.state.letBackIn([id(2)])]);
  await of.idle();
  assert.deepEqual(results, [ok, no("changed")]);
  assert.deepEqual(of.inside(), [id(1)]);
  assert.deepEqual(of.entries("remote.access"), [names.access(of.state.epoch)]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(1)]);
});

test("waits 15 and 16: a return that began after a revoke stands, whatever the revoke still does", async t => {
  for (const failing of [[], ["database"], ["permit", "database"]] as Place[][]) for (const works of [true, false]) {
    const of = await ready(t);
    for (const place of failing) of.failing.add(place);
    const { arrived, release } = of.hold();
    const { store } = of.state.revoke();
    await arrived;
    of.failing.clear();
    // Now the deletion of the revoke hangs, and the operator lets everyone back in.
    const back = of.state.letBackIn(both);
    release(!works);
    assert.equal(await store, works);
    assert.deepEqual(await back, ok);
    await of.idle();
    await of.pass();
    assert.deepEqual([of.state.mode, of.state.unsaved, of.timers.size], ["on", false, 0]);
    assert.deepEqual(of.inside(), both);
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual(of.inside(), both);
    assert.deepEqual(of.entries("remote.access"), [names.access(of.state.epoch)]);
  }
});

test("wait 16: a revoke that nobody saved is dropped in the turn of a return", async t => {
  const of = await ready(t);
  const all = ["permit", "database", "store"] as Place[];
  for (const place of all) of.failing.add(place);
  await of.state.revoke().store;
  assert.equal(of.timers.size, 1);
  of.failing.clear();
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.equal(of.timers.size, 0);
  await of.pass();
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
});

test("wait 16: the end of a removal does not take the permit of a later return", async t => {
  const of = await ready(t);
  of.failing.add("database");
  const { arrived, release } = of.hold();
  const removal = of.state.remove(id(1));
  await arrived;
  of.failing.clear();
  // Another decision saves the removal too, while its pin is still being deleted.
  assert.equal(of.state.signOut(id(2)), true);
  release(true);
  assert.deepEqual(await removal, { database: true, store: false, permit: "kept" });
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(2)]);
});

test("a ticket is lost by everything that it names, and by a condition that is not exactly true", async t => {
  const of = await ready(t);
  const { guard } = of.state;
  const [plain, first] = [guard.ticket(), guard.ticket([id(1)])];
  const kept = guard.ticket([id(2)]);
  let channel: unknown = true;
  const open = guard.ticket([], () => channel as boolean);
  assert.equal(open.holds(), true);
  for (const value of [false, 1, "yes", {}, Promise.resolve(true), undefined]) {
    channel = value;
    assert.equal(open.holds(), false);
  }
  assert.equal(guard.ticket([], () => { throw Error("gone"); }).holds(), false);
  of.state.signOut(id(1));
  assert.deepEqual([plain.holds(), first.holds(), kept.holds()], [true, false, true]);
  guard.rise();
  assert.deepEqual([plain.holds(), kept.holds()], [false, false]);
  // The database fails, and the ticket is lost all the same.
  const before = guard.ticket();
  of.failing.add("database");
  of.state.revoke();
  assert.equal(before.holds(), false);
});

test("the epoch rises at a revoke, a lock and a return, also when the database fails", async t => {
  const of = await ready(t);
  const epochs = [of.state.epoch];
  const next = () => { epochs.push(of.state.epoch); };
  of.state.revoke(); next();
  await of.state.letBackIn(both); next();
  of.state.lock(); next();
  await of.state.letBackIn(both); next();
  of.state.turnOff();
  await of.state.turnOn(); next();
  of.failing.add("database");
  of.state.revoke(); next();
  assert.deepEqual(epochs, [1, 2, 3, 4, 5, 5, 6]);
  assert.equal(of.self().epoch, 5);
  assert.deepEqual(of.state.log().map(({ event, browser }) => browser ? event + " one" : event),
    ["revoked", "returned", "returned one", "returned one", "locked", "returned", "returned one", "returned one"]);
});

test("the list keeps 50 removed browsers and the log 200 events", t => {
  const of = world(t);
  of.open();
  const records = new RemoteRecords(of.db, () => 5);
  const stored = records.load();
  for (let turn = 0; turn < 3; turn++) {
    assert.equal(records.save(stored, 0, Array.from({ length: 90 }, () => ({ event: "enrolled" as const, browser: id(turn) }))), true);
  }
  assert.equal(records.log().length, keptEvents);
  assert.deepEqual(records.log().at(-1), { at: 5, event: "enrolled", browser: id(2) });
});

test("the oldest removed browser is forgotten first", async t => {
  const of = await ready(t, keptRemoved + 2);
  for (let number = 1; number <= keptRemoved + 1; number++) {
    of.clock.now++;
    await of.state.remove(id(number));
  }
  assert.equal(of.state.browsers().length, keptRemoved + 1);
  assert.deepEqual([of.rows()[id(1)], of.rows()[id(2)], of.rows()[id(keptRemoved + 2)]], [undefined, "removed", "active"]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(keptRemoved + 2)]);
});

test("no number ever goes down in the database", t => {
  const of = world(t);
  of.open();
  const records = new RemoteRecords(of.db, () => 0);
  const stored = records.load();
  Object.assign(stored.self, { epoch: 3, lastEpoch: 4, lastKeySet: 2, lastPassword: 2 });
  assert.equal(records.save(stored, 0), true);
  for (const lower of [{ lastEpoch: 3 }, { lastKeySet: 1 }, { lastPassword: 1 }]) {
    assert.equal(records.save({ ...stored, self: { ...stored.self, ...lower } }, 3), false, JSON.stringify(lower));
  }
  assert.equal(records.save({ ...stored, self: { ...stored.self, epoch: 5, lastEpoch: 5 } }, 2), false);
  assert.deepEqual(records.load(), stored);
});

test("no secret shows in the state, an answer, the database or the permit", async t => {
  const of = await ready(t);
  const answers: unknown[] = [of.state.revoke(), await of.state.letBackIn([id(1)]), await of.state.letBackOne(id(2)), await of.state.remove(id(1))];
  await of.idle();
  const shown = [inspect(of.state, { depth: 9, showHidden: true }), JSON.stringify(of.state), inspect(answers, { depth: 9 }),
    ...fs.readdirSync(of.home).map(file => fs.readFileSync(join(of.home, file), "latin1"))].join("\n");
  assert.ok(of.seen.size >= 6);
  // Not with assert.match, because a failure would print them.
  for (const secret of of.seen) assert.ok(!shown.toLowerCase().includes(secret), "a secret shows");
});

test("a database that already has other tables keeps them", t => {
  const of = world(t);
  const db = new DatabaseSync(join(of.home, "tasks.sqlite"));
  db.exec("CREATE TABLE older(id INTEGER PRIMARY KEY, text TEXT); INSERT INTO older VALUES(1, 'kept'); PRAGMA user_version = 3");
  db.close();
  of.open();
  of.abandon();
  of.open();
  assert.deepEqual({ ...of.db.prepare("SELECT * FROM older").get() }, { id: 1, text: "kept" });
  assert.equal(of.db.prepare("PRAGMA user_version").get()!.user_version, 3);
  assert.equal(of.db.prepare("SELECT count(*) AS n FROM dash_remote_self").get()!.n, 1);
});

// Reads the sources, because a program that does not do something looks like one that failed to.
const root = resolve(import.meta.dirname, "..", "..");
const folder = join("src", "dashboard", "remote");
const sources = ["src", join("dashboard", "src")].flatMap(base => fs.readdirSync(join(root, base), { recursive: true, encoding: "utf8" })
  .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(base, file)));
const textOf = (file: string) => fs.readFileSync(join(root, file), "utf8");
const here = sources.filter(file => file.startsWith(folder + sep));

test("nothing of the program imports the remote folder yet", () => {
  assert.ok(here.length >= 4);
  for (const file of sources.filter(name => !here.includes(name))) {
    const text = textOf(file);
    assert.doesNotMatch(text, /dashboard\/remote/, file);
    for (const [, path] of text.matchAll(/["'`](\.{1,2}\/[^"'`\n]*)["'`]/g)) {
      const target = relative(folder, join(dirname(file), path!));
      assert.ok(target.startsWith(".."), `${file} names ${path}`);
    }
  }
});

test("no file of the remote folder gets the action layer or a store of the platform", () => {
  // The files that may name what the host hands out. Each later step adds its own on purpose.
  const mayName: Record<string, string[]> = {
    createAccess: [], RelayDoor: [], DoorOptions: [], mayAct: [], MayAct: [], Proof: [], createRemote: []
  };
  // Comments may speak of the seams. Only the code counts.
  const code = new Map(here.map(file => [file, textOf(file).replace(/^\s*\/\/.*$/gm, "")]));
  for (const [seam, files] of Object.entries(mayName)) {
    assert.deepEqual([...code].filter(([, text]) => new RegExp(`\\b${seam}\\b`).test(text)).map(([file]) => relative(folder, file)), files, seam);
  }
  for (const [file, text] of code) {
    assert.doesNotMatch(text, /actions\s*\??\.?\s*\[?["'`]?\s*\.?\s*submit/, file);
    assert.doesNotMatch(text, /\bactions\b|\bsubmit\b|ActionProvider|\/actions\//, file);
    assert.doesNotMatch(text, /platformCredentialStore|keychainStore|dpapiStore|spawnRun|child_process/, file);
    assert.doesNotMatch(text, /node:(net|http|https|tls|dgram|http2)|from "ws"|\bfetch\(|\bWebSocket\b|\bconsole\b/, file);
  }
  // What this folder is given has the one function that can only freeze.
  const none: "actions" extends keyof RemoteParts ? never : true = true;
  const freeze: RemoteParts["freezeAll"] = async (browserId: string, requestId: string) => ({ frozen: !!browserId && !!requestId });
  assert.ok(none && freeze);
});

test("only secrets.ts calls the store, and these tests never make the real one", () => {
  for (const file of here.filter(name => !name.endsWith("secrets.ts"))) {
    assert.doesNotMatch(textOf(file), /credentials\s*\??\.\s*(get|set|delete)\b|capability\(/, file);
  }
  for (const file of ["ar11-remote-kit.ts", "ar11-remote-state.test.ts"]) {
    assert.doesNotMatch(textOf(join("tests", file)), /platformCredentialStore\(|keychainStore\(|dpapiStore\(/, file);
  }
});
