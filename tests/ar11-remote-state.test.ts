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
import { Permit, permitName } from "../src/dashboard/remote/permit.js";
import { keptEvents, keptRemoved, RemoteRecords, type Browser } from "../src/dashboard/remote/records.js";
import type { Removed } from "../src/dashboard/remote/state.js";
import { entryNames, knockOf, pinSealHolds, pinSealOf, sealHolds, sealInput, sealOf } from "../src/dashboard/remote/secrets.js";
import { addresses, id, keyOf, minute, names, ready, self, loose, world, type Place, type World } from "./ar11-remote-kit.js";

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
  tries: 0, epoch: 7, seal: "", pinSeal: "", state: "active", removedAt: null
});
const [pin, access] = ["11".repeat(32), "22".repeat(32)];
const page = "https://agents.example.com";

test("seal and knock have the fixed form", () => {
  // Made with a second implementation, in Python with hmac and hashlib. Those of the second seal were
  // made anew when the name and the date of the enrolment came into it: the same script, which first
  // gave the values from before, with "Phone" and "1" as two more fields at the end.
  assert.equal(knockOf(pin), "002882fee3214e3ecc9bba21b6999f93ab3c65928f23ddd1bb87abf8d1b44101");
  assert.equal(sealOf(pin, access, page, sample("passkey"), 3), "8da53bee303a4780c58f371decd97a623f7aa7ba3d371a3e6f3c8bcaeca55396");
  assert.equal(sealOf(pin, access, page, sample("password"), 3), "fd25df459fa394a1e0c41d29bbb240136e088bf394be5dde88d2af2a83c6f570");
  assert.equal(pinSealOf(pin, page, 3, sample("passkey")), "262e51721693624d236c88e44a4ea94d4d8fdc889a36ff53c09f00c541be1ffa");
  assert.equal(pinSealOf(pin, page, 3, sample("password")), "2dd310706959642de2a9670acfcae067ffec4d28e071cd41ae27359ffee1a24a");
});

test("the seal covers what the operator decided and nothing that changes by itself", () => {
  const row = sample("passkey");
  row.seal = sealOf(pin, access, page, row, 3);
  assert.equal(sealHolds(pin, access, page, row, 3), true);
  const key = row.passkey!;
  const covered: Partial<Browser>[] = [{ id: id(2) }, { key: "a0b2" }, { method: "password" }, { epoch: 8 }, { provenAt: 0 },
    { passkey: null }, { passkey: { ...key, id: "x" } }, { passkey: { ...key, user: "x" } }, { passkey: { ...key, key: "x" } },
    { passkey: { ...key, algorithm: -8 } }, { passkey: { ...key, eligible: false } }];
  for (const change of covered) assert.equal(sealHolds(pin, access, page, { ...row, ...change }, 3), false, JSON.stringify(change));
  const free: Partial<Browser>[] = [{ name: "x" }, { connectedAt: 5 }, { usedAt: 5 }, { tries: 4 },
    { passkey: { ...key, counter: 9 } }, { passkey: { ...key, backedUp: true } }];
  for (const change of free) assert.equal(sealHolds(pin, access, page, { ...row, ...change }, 3), true, JSON.stringify(change));
  assert.equal(sealHolds(pin, access, page + ":444", row, 3), false);
  assert.equal(sealHolds(access, pin, page, row, 3), false);
  assert.equal(sealHolds(pin, access, page, { ...row, seal: "" }, 3), false);
  // The same characters, cut at another place.
  assert.notDeepEqual(sealInput(page, { ...row, passkey: { ...key, id: "cre", user: "duser" } }, 3), sealInput(page, row, 3));
  // The number of the password belongs to a password browser, and to no other.
  assert.equal(sealHolds(pin, access, page, row, 4), true);
  const other = sample("password");
  other.seal = sealOf(pin, access, page, other, 3);
  assert.deepEqual([3, 2, 4, null].map(number => sealHolds(pin, access, page, other, number)), [true, false, false, false]);
});

test("the seal of the pin covers the same without the epoch and the proof, and the name and the date of the enrolment", () => {
  const row = sample("passkey");
  row.pinSeal = pinSealOf(pin, page, 3, row);
  const key = row.passkey!;
  for (const change of [{ epoch: 8 }, { provenAt: 0 }, { tries: 4 }, { connectedAt: 5 }, { usedAt: 5 }, { passkey: { ...key, counter: 9 } }]) {
    assert.equal(pinSealHolds(pin, page, 3, { ...row, ...change }), true, JSON.stringify(change));
  }
  for (const change of [{ id: id(2) }, { name: "x" }, { name: "Phone1", enrolledAt: 0 }, { enrolledAt: 2 }]) {
    assert.equal(pinSealHolds(pin, page, 3, { ...row, ...change }), false, JSON.stringify(change));
  }
  // The same characters, cut at another place.
  const cut = (name: string, enrolledAt: number) => pinSealOf(pin, page, 3, { ...row, name, enrolledAt });
  assert.notEqual(cut("Phone", 12), cut("Phone1", 2));
  assert.equal(pinSealHolds(pin, page + ":444", 3, row), false);
  assert.equal(pinSealHolds(pin, page, 4, row), false);
  assert.equal(pinSealHolds(access, page, 3, row), false);
  assert.equal(pinSealHolds(pin, page, 3, { ...row, pinSeal: "" }), false);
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
    assert.equal(of.timers.size, 0, name);
    assert.deepEqual(await of.restart(), ok);
    allGone(of);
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
  const seal = sealOf(of.vault.get(names.pin(row.id))!, of.vault.get(names.access(1))!, addresses.page, row, null);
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
  assert.deepEqual(steps(), ["ftruncateSync", "folder", "commit", "folder", "delete", "commit"]);
  assert.deepEqual(await of.state.letBackIn([id(1)]), ok);
  await of.idle();
  assert.deepEqual(steps(), ["commit", "set", "commit", "renameSync", "folder"]);
  of.state.turnOff();
  assert.deepEqual(steps(), ["ftruncateSync", "folder", "commit", "folder"]);
  assert.deepEqual(await of.state.turnOn(), ok);
  assert.deepEqual(steps(), ["commit", "renameSync", "folder"]);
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
  of.commitFails = "before";
  const { permit, database } = of.state.revoke();
  assert.deepEqual([permit, database, of.self().mode], [true, false, "on"]);
  of.commitFails = null;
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

test("a removal holds when the database or the pin is gone, and takes the permit when the database fails", async t => {
  for (const failing of [[], ["database"], ["store"], ["database", "store"], ["permit", "database", "store"]] as Place[][]) {
    const label = failing.join(", ") || "none";
    const of = await ready(t);
    for (const place of failing) of.failing.add(place);
    const database = !failing.includes("database"), store = !failing.includes("store");
    const permit = database ? "kept" : failing.includes("permit") ? "failed" : "destroyed";
    const removal = of.state.remove(id(1));
    // In the same turn, before the store has answered. The other browser stays.
    assert.deepEqual(of.inside(), [id(2)], label);
    assert.equal(of.hasPermit(), permit !== "destroyed", label);
    const result = await removal;
    assert.equal(of.state.unsaved, !database && !store, label);
    if (store && !database) {
      // The deletion of the pin was followed by a write that failed too.
      assert.deepEqual(result, { saved: true, database: false, store, permit }, label);
    } else assert.deepEqual(result, { saved: database || store, database, store, permit }, label);
    assert.deepEqual(of.inside(), [id(2)], label);
    const started = await of.restart();
    if (failing.length === 3) {
      assert.deepEqual(of.inside(), both);
      continue;
    }
    assert.deepEqual(started, database ? ok : no("revoked"), label);
    assert.deepEqual(of.inside(), database ? [id(2)] : [], label);
    if (database) assert.deepEqual(of.entries("browser"), [names.pin(id(2))]);
    // The list shows a lost removal as a browser that is only suspended.
    else assert.equal(of.rows()[id(1)], "suspended");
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
  await everyWait(fresh, of => of.state.setUp(addresses), ["revoke", "lock", "turnOff", "stop"], async (of, what, result) => {
    assert.deepEqual(result, no("changed"));
    // After a stop the store is left alone. The next start deletes what was noted.
    if (what === "stop") await of.restart();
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
      if (what !== "startOver" && what !== "stop") assert.deepEqual(of.entries("remote.access"), []);
      assert.equal(of.hasPermit(), false);
      await of.restart();
      closed(of);
      if (what !== "startOver") assert.deepEqual(of.entries("remote.access"), []);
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
  const later = await ready(t);
  later.failing.add("database");
  const pin = later.hold();
  const lost = later.state.remove(id(1)) as Promise<Removed>;
  await pin.arrived;
  later.failing.clear();
  later.state.revoke();
  const back = later.state.letBackIn([id(2)]);
  pin.release(true);
  assert.deepEqual([(await lost).database, await back], [true, ok]);
  await later.idle();
  assert.equal(later.hasPermit(), true);
  assert.deepEqual(await later.restart(), ok);
  assert.deepEqual(later.inside(), [id(2)]);
  // The same without a return: the removal is saved by another decision.
  const of = await ready(t);
  of.failing.add("database");
  const { arrived, release } = of.hold();
  const removal = of.state.remove(id(1));
  await arrived;
  of.failing.clear();
  // Another decision saves the removal too, while its pin is still being deleted.
  assert.equal(of.state.signOut(id(2)), true);
  release(true);
  assert.deepEqual(await removal, { saved: true, database: true, store: false, permit: "destroyed" });
  // Nothing that could seal it again is left in its row.
  const row = of.state.browsers().find(item => item.id === id(1))!;
  assert.deepEqual([row.seal, row.pinSeal, row.provenAt], ["", "", 0]);
  // The permit is not written again, so the next start asks the operator to choose.
  assert.deepEqual(await of.restart(), no("revoked"));
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "suspended" });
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
  const records = new RemoteRecords(of.db);
  const { stored } = records.load();
  for (let turn = 0; turn < 3; turn++) {
    assert.equal(records.save(stored, Array.from({ length: 90 }, () => ({ at: 5, event: "enrolled" as const, browser: id(turn) }))), true);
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

test("the database is written only as this object left it, and no number goes down", t => {
  const of = world(t);
  of.open();
  const records = new RemoteRecords(of.db);
  const { stored } = records.load();
  Object.assign(stored.self, { epoch: 3, lastEpoch: 4, lastKeySet: 2, lastPassword: 2 });
  assert.equal(records.save(stored), true);
  const with_ = (self: object) => ({ ...stored, self: { ...stored.self, ...self } });
  for (const lower of [{ epoch: 2 }, { lastEpoch: 3 }, { lastKeySet: 1 }, { lastPassword: 1 }]) {
    assert.equal(records.save(with_(lower)), false, JSON.stringify(lower));
  }
  assert.deepEqual(records.load(), { stored, sound: true, whole: true, dropped: [] });
  // Two that read the same state. The second one lost, at the same epoch and at the next.
  for (const epoch of [3, 5]) {
    const [first, second] = [new RemoteRecords(of.db), new RemoteRecords(of.db)];
    first.load();
    second.load();
    assert.equal(first.save(with_({ mode: "revoked", epoch, lastEpoch: 5 })), true);
    assert.equal(second.save(with_({ mode: "on", epoch, lastEpoch: 5 })), false);
    assert.equal(first.load().stored.self.mode, "revoked");
  }
  // Epoch and mode are the same for both here.
  const [first, second] = [new RemoteRecords(of.db), new RemoteRecords(of.db)];
  const { self: now } = first.load().stored;
  second.load();
  assert.equal(first.save(with_({ ...now, lastPassword: 3 })), true);
  assert.equal(second.save(with_({ ...now, lastPassword: 4 })), false);
  // Written by hand, without the count of writes.
  for (const change of ["epoch=6, lastEpoch=6", "mode='on'"]) {
    records.load();
    of.db.exec("UPDATE dash_remote_self SET " + change);
    assert.equal(records.save(with_({ mode: "off", epoch: 7, lastEpoch: 7 })), false, change);
  }
});

test("a commit that works and still reports an error counts as saved", async t => {
  const of = await ready(t);
  of.commitFails = "after";
  const { database, store } = of.state.revoke();
  assert.equal(database, true);
  await store;
  of.commitFails = null;
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.deepEqual(of.state.log().map(({ event }) => event), ["revoked", "returned", "returned", "returned"]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
});

test("a commit in doubt counts only when the database has exactly that state", t => {
  const of = world(t);
  of.open();
  // What the next commit and a way back do, and whether anything can be read.
  let commit: (() => void) | null = null, back = true, reads = true;
  const db = new Proxy(of.db, { get(target, key) {
    if (key === "exec") return (sql: string) => {
      if (sql === "ROLLBACK" && !back) throw Error("Simulated failure of a rollback");
      if (sql !== "COMMIT" || !commit) return target.exec(sql);
      const instead = commit;
      commit = null;
      instead();
      throw Error("Simulated error of a commit");
    };
    if (key === "prepare" && !reads) throw Error("Simulated failure of a read");
    const value: unknown = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  } });
  const records = new RemoteRecords(db);
  const { stored } = records.load();
  const next = (lastPassword: number) => ({ ...stored, self: { ...stored.self, lastPassword } });
  // It worked, and that shows only at the next write.
  commit = () => { of.db.exec("COMMIT"); reads = false; };
  assert.throws(() => records.save(next(1)), /error of a commit/);
  reads = true;
  assert.equal(records.save(next(2)), true);
  // Neither the commit nor the way back worked. What is read then was never stored.
  commit = () => { back = false; };
  assert.throws(() => records.save(next(3)), /error of a commit/);
  back = true;
  of.db.exec("ROLLBACK");
  assert.equal(of.self().lastPassword, 2);
  assert.equal(records.save(next(4)), true);
  // It failed, and somebody else wrote something at that moment.
  commit = () => {
    of.db.exec("ROLLBACK");
    const other = new RemoteRecords(of.db);
    other.load();
    assert.equal(other.save(next(5)), true);
  };
  assert.throws(() => records.save(next(6)), /error of a commit/);
  assert.equal(records.save(next(7)), false);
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

// Every end from every mode, with every combination of failures. What the answer calls saved
// has to hold after a restart, and also when the operator then switches access on.
test("what is told as saved holds after a restart and switching on, from every mode", async t => {
  const places = ["permit", "database", "store"] as Place[];
  const lost: string[] = [];
  for (const from of ["on", "off", "locked", "revoked"] as const) for (const act of ["revoke", "lock", "turnOff", "remove"] as const) {
    for (let mask = 0; mask < 8; mask++) {
      const failing = places.filter((_, index) => mask & (1 << index));
      const label = `${act} from ${from}, failing: ${failing.join(", ") || "none"}`;
      const of = await ready(t, 2, from !== "off");
      if (from === "locked") of.state.lock();
      if (from === "revoked") of.state.revoke();
      await of.idle();
      for (const place of failing) of.failing.add(place);
      let saved: boolean;
      if (act === "remove") {
        const result = (await of.state.remove(id(1))) as Removed;
        saved = result.saved;
        assert.equal(result.permit, !failing.includes("database") ? "kept"
          : from === "on" && !failing.includes("permit") ? "destroyed" : "failed", label);
      } else {
        const ended = of.state[act]();
        const store = await ended.store;
        saved = ended.permit || ended.database || store;
      }
      assert.equal(of.state.unsaved, !saved, label);
      if (!saved) lost.push(label);
      await of.restart();
      if (saved && act === "turnOff") closed(of);
      if (of.state.mode === "off") await of.state.turnOn();
      if (saved && (act === "revoke" || act === "lock")) closed(of);
      if (saved && act !== "turnOff") {
        assert.ok(!of.inside().includes(id(1)), label);
        // A removed browser cannot be let back in either.
        if (act === "remove" && of.rows()[id(1)] === "suspended") {
          assert.notDeepEqual(await (of.state.open ? of.state.letBackOne(id(1)) : of.state.letBackIn([id(1)])), ok, label);
        }
      }
      of.db.close();
    }
  }
  // Nothing more than these is told as not saved.
  const both_ = "database, store", all = "permit, database, store";
  assert.deepEqual(lost, [`revoke from on, failing: ${all}`, `lock from on, failing: ${all}`,
    `turnOff from on, failing: permit, database`, `turnOff from on, failing: ${all}`,
    `remove from on, failing: ${both_}`, `remove from on, failing: ${all}`,
    ...["revoke", "lock"].flatMap(act => [both_, all].map(what => `${act} from off, failing: ${what}`)),
    ...["off", "locked", "revoked"].flatMap(from => [both_, all].map(what => `remove from ${from}, failing: ${what}`))]
    .sort((a, b) => lost.indexOf(a) - lost.indexOf(b)));
});

test("a revoke from off that nobody saved is repeated until one place has it", async t => {
  const of = await ready(t, 2, false);
  of.failing.add("database").add("store");
  const { permit, database, store } = of.state.revoke();
  assert.deepEqual([permit, database, await store, of.state.unsaved], [false, false, false, true]);
  await of.pass();
  assert.equal(of.state.unsaved, true);
  of.failing.delete("store");
  await of.pass();
  assert.equal(of.state.unsaved, false);
  await of.restart();
  assert.deepEqual(await of.state.turnOn(), no("revoked"));
});

test("trying again during a return never deletes its secret", async t => {
  // An older deletion is still open, and the new name stands behind it in the list.
  const of = await ready(t);
  of.failing.add("store");
  await of.state.revoke().store;
  of.failing.clear();
  // Two pins and two keys are read, then the new secret is written.
  const { arrived, release } = of.hold(5);
  const back = of.state.letBackIn(both);
  await arrived;
  const again = of.state.start();
  release();
  assert.deepEqual([await again, await back], [ok, ok]);
  await of.idle();
  assert.deepEqual(of.entries("remote.access"), [names.access(3)]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), both);
});

test("a second revoke deletes the secret of the saved epoch, and only one that can exist", async t => {
  const of = await ready(t);
  for (const place of ["permit", "database", "store"] as Place[]) of.failing.add(place);
  await of.state.revoke().store;
  of.failing.delete("store");
  of.calls.length = 0;
  assert.equal(await of.state.revoke().store, true);
  assert.equal(of.state.epoch, 3);
  assert.deepEqual(of.calls, ["delete " + names.access(1)]);
  assert.deepEqual(of.entries("remote.access"), []);
  assert.equal(of.state.unsaved, false);
  // It is gone, and a third one does not forget that, even when the store fails now.
  of.failing.add("store");
  const third = of.state.revoke();
  assert.deepEqual([third.permit, third.database, await third.store, of.state.unsaved], [false, false, true, false]);
  assert.equal(of.calls.length, 1);
  of.failing.clear();
  await of.pass();
  // The end is stored, so there is nothing left that could be deleted.
  const [epoch, dump] = [of.state.epoch, of.dump()];
  for (const end of [of.state.revoke(), of.state.lock(), of.state.turnOff()]) assert.deepEqual([end.database, await end.store], [true, false]);
  assert.equal(of.calls.length, 1);
  assert.deepEqual([of.state.epoch, of.dump()], [epoch, dump]);
  assert.deepEqual(of.state.log().map(({ event }) => event), ["revoked"]);
  // After a lock that was stored, this one is written. The secret is gone already.
  const locked = await ready(t);
  await locked.state.lock().store;
  locked.calls.length = 0;
  assert.equal(await locked.state.revoke().store, true);
  await locked.idle();
  assert.deepEqual([locked.self().mode, locked.calls], ["revoked", []]);
});

test("a later lock or off never weakens a revoke, in memory or in what is repeated", async t => {
  for (const later of ["lock", "turnOff"] as const) {
    const of = await ready(t);
    of.failing.add("database");
    of.state.revoke();
    of.state[later]();
    assert.equal(of.state.mode, "revoked");
    of.failing.clear();
    await of.pass();
    assert.equal(of.self().mode, "revoked");
    of.state[later]();
    assert.equal(of.self().mode, "revoked");
  }
  // The other way round it gets stronger. The lock holds while that is not saved.
  const of = await ready(t);
  of.state.lock();
  await of.idle();
  of.state.turnOff();
  assert.equal(of.self().mode, "locked");
  of.failing.add("database").add("store").add("permit");
  assert.equal(of.state.revoke().database, true);
  assert.deepEqual([of.state.mode, of.state.unsaved, of.self().mode], ["revoked", false, "locked"]);
  of.failing.clear();
  await of.pass();
  assert.equal(of.self().mode, "revoked");
  // From off the permit holds nobody back, so an answer to a later call may not say so.
  const off = await ready(t, 2, false);
  off.failing.add("database").add("store");
  await off.state.revoke().store;
  const { permit, database } = off.state.turnOff();
  assert.deepEqual([permit, database, off.state.unsaved], [false, false, true]);
});

test("a row that was changed between a revoke and a return is not let back in", async t => {
  const one = `WHERE id='${id(1)}'`;
  for (const change of ["key='ff'", "passkeyKey='ff'", "passkeyId='ff'", "passkeyUser='ff'", "passkeyAlgorithm=-8",
    "passkeyEligible=0", "method='password'", "name='New'", "enrolledAt=enrolledAt-1", "pinSeal=''", `pinSeal=(SELECT pinSeal FROM dash_remote_browsers WHERE id='${id(2)}')`]) {
    const of = await ready(t);
    await revoked(of);
    of.db.exec(`UPDATE dash_remote_browsers SET ${change} ${one}`);
    await of.restart();
    assert.deepEqual(await of.state.letBackIn(both), { ok: false, why: "altered", browser: id(1) }, change);
    assert.deepEqual(of.entries("remote.access"), []);
    assert.deepEqual(await of.state.letBackIn([id(2)]), ok);
    assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "altered", browser: id(1) }, change);
    assert.deepEqual(of.inside(), [id(2)]);
    of.db.close();
  }
  // What changes without the operator is not in it.
  const of = await ready(t);
  await revoked(of);
  of.db.exec(`UPDATE dash_remote_browsers SET connectedAt=5, usedAt=5, provenAt=1, passkeyCounter=9, passkeyBackedUp=1, tries=4 ${one}`);
  await of.restart();
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.deepEqual(of.inside(), both);
  // While access is on, the second seal counts as well.
  of.db.exec(`UPDATE dash_remote_browsers SET pinSeal='' ${one}`);
  await of.restart();
  assert.deepEqual(of.inside(), [id(2)]);
});

const nameRow = (of: World, number: number) => of.db.prepare("SELECT name, enrolledAt, pinSeal FROM dash_remote_browsers WHERE id=?").get(id(number)) as
  { name: string; enrolledAt: number; pinSeal: string };
const altered = (number: number) => ({ ok: false, why: "altered", browser: id(number) });
const swap = (of: World, columns: readonly ("name" | "enrolledAt" | "pinSeal")[]) => {
  const rows = [nameRow(of, 1), nameRow(of, 2)] as const;
  for (const column of columns) for (const [number, from] of [[1, rows[1]], [2, rows[0]]] as const) {
    of.db.prepare(`UPDATE dash_remote_browsers SET ${column}=? WHERE id=?`).run(from[column], id(number));
  }
};
const edit = (change: string) => (of: World) => of.db.exec(`UPDATE dash_remote_browsers SET ${change} WHERE id='${id(1)}'`);

test("a name or a date that was edited puts its browser out at the next start, and two that were swapped both", async t => {
  const edits: [string, (of: World) => void, number[]][] = [["name", edit("name='New'"), [1]], ["date", edit("enrolledAt=5"), [1]],
    ["names swapped", of => swap(of, ["name"]), [1, 2]], ["dates swapped", of => swap(of, ["enrolledAt"]), [1, 2]],
    ["names swapped with their seals", of => swap(of, ["name", "enrolledAt", "pinSeal"]), [1, 2]]];
  for (const [what, change, out] of edits) {
    const of = await ready(t);
    change(of);
    assert.deepEqual(await of.restart(), ok, what);
    assert.deepEqual(of.inside(), [1, 2].filter(number => !out.includes(number)).map(id), what);
    for (const number of out) assert.deepEqual(await of.state.letBackOne(id(number)), altered(number), what);
    of.db.close();
    // The same between a revoke and the return: no choice by a wrong name lets anybody in.
    const back = await ready(t);
    await revoked(back);
    change(back);
    await back.restart();
    for (const number of out) assert.deepEqual(await back.state.letBackIn([id(number)]), altered(number), what);
    closed(back);
    back.db.close();
  }
});

test("two rows with one id are damaged whatever their order, and nobody is let back in by either", async t => {
  for (const date of ["enrolledAt+500", "enrolledAt-500", "enrolledAt"]) for (const way of ["revoked", "on"]) {
    const of = await ready(t), what = `${way} ${date}`;
    if (way === "revoked") await revoked(of);
    loose(of, `name='My new phone', key='${"ab".repeat(32)}', enrolledAt=${date}`);
    assert.deepEqual(await of.restart(), no("damaged"), what);
    assert.deepEqual([of.state.damaged, of.state.open, of.state.browsers().map(row => row.id)], ["rows", false, [id(2)]], what);
    for (const chosen of [[id(1)], [id(2)], []]) assert.deepEqual(await of.state.letBackIn(chosen), no("damaged"), what);
    assert.deepEqual([await of.state.rename(id(1), "Mine"), await of.state.check()], [no("damaged"), no("damaged")], what);
    assert.deepEqual(of.inside(), [], what);
    // A revoke clears it. Neither of the two is there then, and the pin of that id goes.
    of.state.revoke();
    await of.idle();
    assert.deepEqual([await of.restart(), of.state.damaged, of.state.browsers().map(row => row.id)], [ok, null, [id(2)]], what);
    assert.equal(of.vault.has(names.pin(id(1))), false, what);
    assert.deepEqual([await of.state.letBackIn([id(2)]), await of.restart(), of.inside()], [ok, ok, [id(2)]], what);
    of.db.close();
  }
  // Also when one of the two is a removed one, whichever comes first.
  for (const date of ["enrolledAt+500", "enrolledAt-500"]) for (const removed of ["the copy", "the first"]) {
    const of = await ready(t), what = `${removed} is removed, ${date}`;
    await revoked(of);
    loose(of, `name='My new phone', enrolledAt=${date}`);
    of.db.exec(`UPDATE dash_remote_browsers SET state='removed', removedAt=5, seal='', pinSeal='' WHERE id='${id(1)}' AND name${removed === "the copy" ? "=" : "<>"}'My new phone'`);
    assert.deepEqual(await of.restart(), no("damaged"), what);
    assert.deepEqual([of.state.damaged, of.state.browsers().map(row => row.id)], ["rows", [id(2)]], what);
    for (const chosen of [[id(1)], [id(2)]]) assert.deepEqual(await of.state.letBackIn(chosen), no("damaged"), what);
    assert.deepEqual(of.inside(), [], what);
    of.db.close();
  }
  // The same without its rules, and with no row twice, is no reason.
  const same = await ready(t);
  loose(same);
  assert.deepEqual([await same.restart(), same.inside()], [ok, both]);
});

test("a method or a state that is none counts as damaged, and nothing throws", async t => {
  for (const change of ["method=''", "method='other'", "method=x'70'", "method=NULL", "state=''", "state='other'", "state=NULL", "state=x'61'"]) for (const way of ["revoked", "on"]) {
    const of = await ready(t);
    if (way === "revoked") await revoked(of);
    loose(of);
    edit(change)(of);
    assert.deepEqual(await of.restart(), no("damaged"), change);
    assert.deepEqual([of.state.damaged, of.state.open, await of.state.rename(id(1), "Mine"), await of.state.letBackIn([])], ["rows", false, no("damaged"), no("damaged")], change);
    of.state.revoke();
    await of.idle();
    assert.deepEqual([await of.state.letBackIn([id(2)]), of.inside()], [ok, [id(2)]], change);
    of.db.close();
  }
});

const alterations = (of: World) => of.state.log().filter(({ event }) => event === "altered");
const marked = (of: World) => both.filter(browser => of.state.altered(browser));

test("a check marks each suspended row that was edited, without letting anybody in, and the log says it once", async t => {
  for (const change of ["name='New'", "enrolledAt=5", "key='ff'", "pinSeal=''"]) {
    const of = await ready(t);
    await revoked(of);
    edit(change)(of);
    await of.restart();
    // The start reads no pin after a revoke.
    assert.deepEqual([marked(of), alterations(of)], [[], []], change);
    of.calls.length = 0;
    const before = [of.self().epoch, of.self().mode, of.rows()];
    for (let time = 0; time < 3; time++) assert.deepEqual(await of.state.check(), { ok: true, right: [id(2)], missing: [] }, change);
    assert.deepEqual([marked(of), alterations(of)], [[id(1)], [{ at: of.clock.now, event: "altered", browser: id(1) }]], change);
    assert.deepEqual(of.calls, Array.from({ length: 3 }, () => both.map(browser => `get ${names.pin(browser)}`)).flat());
    closed(of);
    assert.deepEqual([of.self().epoch, of.self().mode, of.rows()], before, change);
    // A refused way back adds no second one, and after a restart it is found once more.
    assert.deepEqual([await of.state.letBackIn(both), alterations(of).length], [altered(1), 1], change);
    await of.restart();
    await of.state.check();
    assert.deepEqual([marked(of), alterations(of).length], [[id(1)], 2], change);
    await of.state.remove(id(1));
    assert.deepEqual(marked(of), [], change);
    of.db.close();
  }
  const whole = await ready(t);
  await revoked(whole);
  const before = whole.dump();
  assert.deepEqual([await whole.state.check(), marked(whole), whole.dump()], [{ ok: true, right: both, missing: [] }, [], before]);
});

test("every opening and every refused way back marks an edited row and logs it once", async t => {
  const one = (of: World, what: string) => assert.deepEqual([marked(of), alterations(of).map(({ browser }) => browser)], [[id(1)], [id(1)]], what);
  const start = await ready(t);
  edit("name='New'")(start);
  assert.deepEqual([await start.restart(), start.inside()], [ok, [id(2)]]);
  one(start, "start");
  assert.deepEqual([await start.state.letBackOne(id(1)), await start.state.rename(id(1), "Mine"), await start.state.check()], [altered(1), altered(1), { ok: true, right: [], missing: [] }]);
  one(start, "afterwards");
  const off = await ready(t, 2, false);
  edit("enrolledAt=5")(off);
  off.abandon();
  off.open();
  assert.deepEqual([await off.state.start(), marked(off)], [ok, []]);
  assert.deepEqual([await off.state.turnOn(), off.inside()], [ok, [id(2)]]);
  one(off, "turnOn");
  for (const way of ["letBackIn", "rename"] as const) {
    const back = await ready(t);
    await revoked(back);
    edit("name='New'")(back);
    await back.restart();
    assert.deepEqual(await (way === "rename" ? back.state.rename(id(1), "Mine") : back.state.letBackIn(both)), altered(1));
    // A refused name writes nothing. The next write says it, at the latest at the stop.
    assert.deepEqual([marked(back), alterations(back).length], [[id(1)], way === "rename" ? 0 : 1], way);
    await back.state.stop();
    one(back, way);
  }
});

test("a check that cannot read the store says so and calls nobody right", async t => {
  const of = await ready(t);
  await revoked(of);
  edit("name='New'")(of);
  await of.restart();
  of.failing.add("store");
  of.calls.length = 0;
  assert.deepEqual([await of.state.check(), of.calls.length], [no("store_locked"), 1]);
  of.failing.clear();
  of.hasStore = false;
  assert.deepEqual([await of.state.check(), of.calls.length], [no("no_store"), 1]);
  of.hasStore = true;
  // What was found before the store stopped answering stays.
  const held = of.hold(2), half = of.state.check();
  await held.arrived;
  held.release(true);
  assert.deepEqual([await half, marked(of), alterations(of).length], [no("store_locked"), [id(1)], 1]);
  of.vault.delete(names.pin(id(2)));
  assert.deepEqual(await of.state.check(), { ok: true, right: [], missing: [id(2)] });
  await of.state.stop();
  assert.deepEqual(await of.state.check(), no("stopped"));
  const none = world(t);
  assert.deepEqual(await none.open().check(), no("not_set_up"));
});

test("a check says nothing of a browser that changed while it waited", async t => {
  const of = await ready(t);
  await revoked(of);
  const first = of.hold(), late = of.state.check();
  await first.arrived;
  const removal = of.state.remove(id(1));
  first.release();
  assert.deepEqual([await late, marked(of), alterations(of)], [{ ok: true, right: [id(2)], missing: [] }, [], []]);
  await removal;
  await of.state.letBackIn([]);
  const second = of.hold(), old = of.state.check();
  await second.arrived;
  of.state.revoke();
  second.release();
  assert.deepEqual(await old, no("changed"));
  await of.idle();
});

test("without a store a new name says so and not that the pin is missing", async t => {
  const of = await ready(t);
  await revoked(of);
  of.hasStore = false;
  of.calls.length = 0;
  assert.deepEqual([await of.state.rename(id(1), "Mine"), of.calls], [no("no_store"), []]);
  // While the browser is in, its pin is here and no store is needed.
  const on = await ready(t);
  on.hasStore = false;
  assert.deepEqual(await on.state.rename(id(1), "Mine"), ok);
});

test("a new name gets a new seal, with the pin that is here or the one from the store", async t => {
  const of = await ready(t), before = nameRow(of, 1);
  of.calls.length = 0;
  assert.deepEqual(await of.state.rename(id(1), "Hall phone"), ok);
  assert.deepEqual(of.calls, [], "while the browser is in, no question of the system can come up");
  assert.equal(nameRow(of, 1).name, "Hall phone");
  assert.notEqual(nameRow(of, 1).pinSeal, before.pinSeal);
  assert.deepEqual([await of.restart(), of.inside()], [ok, both]);
  await revoked(of);
  of.calls.length = 0;
  assert.deepEqual(await of.state.rename(id(2), "Desk"), ok);
  assert.deepEqual(of.calls, [`get ${names.pin(id(2))}`]);
  // It opens nothing, and the pin is not kept.
  closed(of);
  assert.equal(of.state.knock(id(2)), null);
  await of.restart();
  assert.deepEqual([await of.state.letBackIn(both), of.inside()], [ok, both]);
  of.state.turnOff();
  assert.deepEqual(await of.state.rename(id(1), "Third"), ok);
  assert.deepEqual([await of.state.turnOn(), of.inside(), of.state.browsers().map(({ name }) => name)], [ok, both, ["Third", "Desk"]]);
  // An old copy of the row brings back the old name of the same browser. Known, and in the ADR.
  of.db.prepare("UPDATE dash_remote_browsers SET name=?, pinSeal=? WHERE id=?").run(before.name, before.pinSeal, id(1));
  await of.restart();
  assert.deepEqual([of.inside(), of.state.browser(id(1))!.name], [both, before.name]);
});

test("a new name for an entry that was changed is refused and writes nothing", async t => {
  for (const change of ["key='ff'", "passkeyKey='ff'", "method='password'", "name='New'", "enrolledAt=5", "pinSeal=''"]) for (const open of [true, false]) {
    const of = await ready(t);
    if (!open) await revoked(of);
    edit(change)(of);
    await of.restart();
    const before = of.dump(), rows = of.state.browsers();
    assert.deepEqual(await of.state.rename(id(1), "Mine"), altered(1), change);
    assert.deepEqual([of.dump(), of.state.browsers()], [before, rows], change);
    of.db.close();
  }
});

test("a new name that cannot be sealed or saved leaves the name and the seal as they were", async t => {
  const of = await ready(t);
  await revoked(of);
  const before = of.dump(), rows = of.state.browsers();
  const same = (label: string) => assert.deepEqual([of.dump(), of.state.browsers()], [before, rows], label);
  of.failing.add("store");
  assert.deepEqual(await of.state.rename(id(1), "Mine"), no("store_locked"));
  same("the store does not answer");
  of.failing.clear();
  const held = of.hold(), late = of.state.rename(id(1), "Mine");
  await held.arrived;
  held.release(true);
  assert.deepEqual(await late, no("store_locked"));
  same("the store fails later");
  of.failing.add("database");
  assert.deepEqual(await of.state.rename(id(1), "Mine"), no("database"));
  same("the database fails");
  of.failing.clear();
  const pin = of.vault.get(names.pin(id(1)))!;
  for (const wrong of [null, "ab"]) {
    if (wrong) of.vault.set(names.pin(id(1)), wrong); else of.vault.delete(names.pin(id(1)));
    assert.deepEqual(await of.state.rename(id(1), "Mine"), { ok: false, why: "no_pin", browser: id(1) });
    same("without its pin");
  }
  of.vault.set(names.pin(id(1)), "22".repeat(32));
  assert.deepEqual(await of.state.rename(id(1), "Mine"), altered(1));
  same("another pin");
  of.vault.set(names.pin(id(1)), pin);
  assert.deepEqual(await of.state.rename(id(1), "Mine"), ok);
});

test("a revoke, a removal and a stop win over a new name that waits for the store", async t => {
  const ends: [string, (of: World) => unknown][] = [["revoke", of => of.state.revoke()], ["removal", of => of.state.remove(id(1))], ["stop", of => of.state.stop()]];
  for (const [what, end] of ends) {
    // Access is on and this browser is suspended, so its pin has to be read.
    const of = await ready(t);
    await revoked(of);
    assert.deepEqual(await of.state.letBackIn([]), ok);
    const held = of.hold(), waits = of.state.rename(id(1), "Mine");
    await held.arrived;
    void end(of);
    held.release();
    assert.deepEqual(await waits, no("changed"), what);
    await of.idle();
    assert.deepEqual([of.state.browser(id(1))!.name, nameRow(of, 1).name], ["Browser 1", "Browser 1"], what);
    await of.state.stop();
    assert.deepEqual(await of.state.rename(id(2), "Late"), no("stopped"), what);
  }
});

test("two new names at once leave a name and a seal that fit", async t => {
  const of = await ready(t);
  await revoked(of);
  assert.deepEqual(await Promise.all([of.state.rename(id(1), "First"), of.state.rename(id(1), "Second")]), [ok, ok]);
  assert.equal(nameRow(of, 1).name, "Second");
  // The same name for two browsers. The second look refuses the later one.
  assert.deepEqual(await Promise.all([of.state.rename(id(1), "Same"), of.state.rename(id(2), "same")]), [ok, no("name_taken")]);
  assert.deepEqual([nameRow(of, 1).name, nameRow(of, 2).name], ["Same", "Browser 2"]);
  assert.deepEqual([await of.restart(), await of.state.letBackIn(both), of.inside()], [ok, ok, both]);
});

test("the pin of a new name is in no answer and no log, and is not kept", async t => {
  const of = await ready(t);
  await revoked(of);
  const answers: unknown[] = [];
  for (const [name, place] of [["Mine", null], ["Other", "database"], ["Third", "store"]] as const) {
    if (place) of.failing.add(place);
    answers.push(await of.state.rename(id(1), name));
    of.failing.clear();
  }
  const shown = [inspect(answers, { depth: 9 }), inspect(of.state, { depth: 9, showHidden: true }), JSON.stringify(of.state.log()), of.dump()].join();
  for (const secret of of.seen) assert.ok(!shown.includes(secret));
  assert.equal(of.state.knock(id(1)), null);
});

test("a secret of the wrong form counts as damaged, and no exception gets out", async t => {
  for (const wrong of ["", "ab", "g".repeat(64), "A".repeat(64), "11".repeat(33), "11".repeat(32) + "\n"]) {
    for (const count of [0, 2]) for (const kind of ["access", "key", "room"] as const) {
      const expected = no(kind === "access" ? "revoked" : "damaged");
      const running = await ready(t, count);
      running.vault.set(names[kind](1), wrong);
      assert.deepEqual(await running.restart(), expected);
      closed(running);
      const off = await ready(t, count, false);
      off.vault.set(names[kind](1), wrong);
      assert.deepEqual(await off.state.turnOn(), expected);
      closed(off);
      if (kind === "access") continue;
      const back = await ready(t, count);
      await revoked(back);
      back.vault.set(names[kind](1), wrong);
      assert.deepEqual(await back.state.letBackIn([]), expected);
      closed(back);
    }
    const of = await ready(t);
    of.vault.set(names.pin(id(1)), wrong);
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual(of.inside(), [id(2)]);
    assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "no_pin", browser: id(1) });
    await revoked(of);
    of.calls.length = 0;
    assert.deepEqual(await of.state.letBackIn(both), { ok: false, why: "no_pin", browser: id(1) });
    assert.ok(of.calls.every(call => call.startsWith("get")), "no epoch and no secret is spent");
  }
});

test("an id or a number from an edited database never becomes the name of an entry", async t => {
  const bad = `x remote.key.${self}.1`;
  const rows = [`UPDATE dash_remote_browsers SET id='${bad}' WHERE id='${id(1)}'`, `UPDATE dash_remote_browsers SET id='../x' WHERE id='${id(1)}'`,
    "UPDATE dash_remote_browsers SET epoch='x'", "UPDATE dash_remote_browsers SET provenAt=1.5", "UPDATE dash_remote_browsers SET tries=-1"];
  for (const change of rows) {
    const of = await ready(t);
    of.db.exec(change);
    assert.deepEqual(await of.restart(), no("damaged"), change);
    closed(of);
    assert.equal(of.calls.length, 0);
    assert.deepEqual(await of.state.turnOn(), no("damaged"));
    assert.deepEqual(await of.state.letBackIn([]), no("damaged"));
    // The way out.
    assert.deepEqual(await of.state.startOver(), ok);
    await of.idle();
    assert.ok(of.calls.every(call => names.ours(call.split(" ").slice(1).join(" "))));
    assert.deepEqual(await of.state.turnOn(), ok);
    assert.deepEqual(of.inside(), []);
    assert.deepEqual(await of.restart(), ok);
  }
  for (const change of ["epoch='x'", "epoch=-1", "epoch=1.5", "keySet='x'", "keySet=1.5", "keySet=2", "lastEpoch=0", "lastPassword='x'", "revision='x'"]) {
    const of = await ready(t);
    of.db.exec("UPDATE dash_remote_self SET " + change);
    assert.deepEqual(await of.restart(), no("damaged"), change);
    const before = of.dump();
    for (const result of [await of.state.turnOn(), await of.state.letBackIn([]), await of.state.setUp(addresses), of.state.changeAddresses(addresses)]) {
      assert.deepEqual(result, no("damaged"), change);
    }
    assert.equal(of.state.revoke().database, false);
    await of.pass();
    closed(of);
    assert.equal(of.dump(), before, "nothing is written over it");
    assert.ok(of.calls.every(call => names.ours(call.split(" ")[1]!)), change);
    // The revoke has taken the permit, so nothing can come back when somebody repairs the number.
    assert.equal(of.hasPermit(), false);
  }
});

test("a permit that is no regular file is not opened, and nothing else is ever emptied", t => {
  const { home, permit: path } = world(t);
  const good = new Permit(home, self);
  assert.equal(good.write(7), true);
  const never = () => { throw assert.fail("opened"); };
  // What a pipe looks like. Opening a real one would wait for its other end.
  const pipe = new Permit(home, self, { ...fs, openSync: never,
    lstatSync: (() => ({ isFile: () => false })) as unknown as typeof fs.lstatSync });
  assert.equal(pipe.allows(7), false);
  // A large file is not read.
  fs.writeFileSync(path, fileOf(7) + "x".repeat(100_000));
  assert.equal(new Permit(home, self, { ...fs, readSync: never }).allows(7), false);
  // A link that takes the place between the look and the opening, where no flag refuses it.
  const other = join(home, "other");
  fs.writeFileSync(other, fileOf(7));
  assert.equal(good.write(7), true);
  const follows = new Permit(home, self, { ...fs, unlinkSync: () => { throw Error("Simulated failure"); },
    openSync: ((name: string, flags: number) => fs.openSync(name === path ? other : name, flags)) as typeof fs.openSync });
  assert.equal(follows.allows(7), false);
  assert.equal(follows.destroy(), false);
  assert.equal(fs.readFileSync(other, "utf8"), fileOf(7));
  // A directory in its place is no permit, so there is nothing to repeat.
  fs.rmSync(path);
  fs.mkdirSync(path);
  assert.deepEqual([good.allows(7), good.destroy(), good.write(7)], [false, true, false]);
});

test("a deletion that was not synced does not count at the second try either", t => {
  const { home } = world(t);
  let noHandles = true, noSync = true;
  const permit = new Permit(home, self, { ...fs,
    openSync: ((name: string, flags: string | number, mode?: number) => {
      if (noHandles && typeof flags === "number") throw Error("No free handles");
      if (noSync && flags === "r") throw Error("The directory cannot be synced");
      return fs.openSync(name, flags, mode);
    }) as typeof fs.openSync });
  assert.equal(new Permit(home, self).write(7), true);
  assert.equal(permit.destroy(), false);
  noHandles = false;
  assert.equal(permit.destroy(), false);
  noSync = false;
  assert.equal(permit.destroy(), true);
});

test("an old draft does not keep a permit from being written", t => {
  const { home, permit: path } = world(t);
  fs.writeFileSync(path + ".new", fileOf(6));
  const permit = new Permit(home, self);
  assert.equal(permit.write(7), true);
  assert.deepEqual([permit.allows(7), fs.existsSync(path + ".new")], [true, false]);
});

test("an answer after a stop leaves the permit, the database and the store of the next run alone", async t => {
  for (const act of ["remove", "revoke"] as const) for (const fails of [true, false]) {
    const of = await ready(t);
    of.alone = false;
    if (act === "remove") of.failing.add("database");
    const { arrived, release } = of.hold();
    const late = act === "remove" ? of.state.remove(id(1)) : of.state.revoke().store;
    await arrived;
    const stopping = of.state.stop();
    for (const { delayMs, run } of of.timers) if (delayMs === 3000) run();
    await stopping;
    of.failing.clear();
    // The next run, with a permit of its own.
    const [old, next] = [of.state, of.open()];
    await next.start();
    const back = next.letBackIn([id(2)]);
    release(fails);
    await late;
    assert.deepEqual(await back, ok);
    await of.idle();
    const [dump, calls] = [of.dump(), of.calls.length];
    await old.settled();
    assert.equal(old.signOut(id(2)), null);
    old.revoke();
    await of.idle();
    assert.equal(of.hasPermit(), true, act);
    assert.equal(of.dump(), dump, act);
    assert.equal(of.calls.length, calls);
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual(of.inside(), [id(2)]);
  }
});

test("a deletion that ends after a stop writes nothing", async t => {
  const of = await ready(t);
  const { arrived, release } = of.hold();
  const { store } = of.state.revoke();
  await arrived;
  const stopping = of.state.stop();
  for (const { delayMs, run } of of.timers) if (delayMs === 3000) run();
  await stopping;
  const before = of.dump();
  release();
  assert.equal(await store, true);
  assert.equal(of.dump(), before);
});

test("what still stands in the line at a stop does not reach the store", async t => {
  const of = await ready(t, 2, false);
  const { arrived, release } = of.hold();
  const on = of.state.turnOn();
  await arrived;
  const removal = of.state.remove(id(1)) as Promise<Removed>;
  await of.state.stop();
  const before = of.dump();
  release();
  assert.deepEqual([await on, (await removal).store], [no("changed"), false]);
  assert.deepEqual(of.calls, ["get " + names.access(1)]);
  assert.equal(of.dump(), before);
  await of.restart();
  assert.deepEqual(of.entries("browser"), [names.pin(id(2))]);
});

test("the repeat of a removal takes a permit that could not be destroyed at first", async t => {
  const of = await ready(t);
  for (const place of ["permit", "database", "store"] as Place[]) of.failing.add(place);
  assert.equal((await of.state.remove(id(1)) as Removed).permit, "failed");
  of.failing.delete("permit");
  await of.pass();
  assert.equal(of.hasPermit(), false);
  assert.deepEqual(await of.restart(), no("revoked"));
});

test("one repeat waits for the one before it", async t => {
  const of = await ready(t);
  for (const place of ["permit", "database", "store"] as Place[]) of.failing.add(place);
  await of.state.revoke().store;
  const { arrived, release } = of.hold();
  const running = of.pass();
  await arrived;
  assert.equal(of.timers.size, 0);
  // Not by another failure meanwhile either.
  const removal = of.state.remove(id(1));
  assert.equal(of.timers.size, 0);
  release();
  await Promise.all([running, removal]);
  assert.equal(of.timers.size, 1);
});

test("the log has every end and removal once, also when the first write failed", async t => {
  const of = await ready(t);
  of.failing.add("database");
  const at = of.clock.now;
  await of.state.remove(id(1));
  of.clock.now += 5;
  await of.state.lock().store;
  of.state.revoke();
  of.state.revoke();
  await of.pass();
  assert.deepEqual(of.state.log(), []);
  of.clock.now += minute;
  of.failing.clear();
  await of.pass();
  await of.pass();
  assert.deepEqual(of.state.log(), [{ at, event: "removed", browser: id(1) }, { at: at + 5, event: "locked", browser: null },
    { at: at + 5, event: "revoked", browser: null }]);
});

test("a number that is too large closes remote access and stops nothing else", async t => {
  const large = [2n ** 60n, 2n ** 53n, 2n ** 48n + 1n];
  for (const field of ["epoch", "lastEpoch", "keySet", "lastKeySet", "lastPassword", "revision", "passwordNumber"]) for (const value of large) {
    const of = await ready(t);
    // The others rise with it, so that only the size is wrong.
    const more = field === "epoch" ? `, lastEpoch=${value}` : field === "keySet" ? `, lastKeySet=${value}` : "";
    of.db.exec(`UPDATE dash_remote_self SET ${field}=${value}${more}`);
    const label = `${field}=${value}`;
    assert.deepEqual(await of.restart(), no("damaged"), label);
    for (const result of [await of.state.turnOn(), await of.state.letBackIn([])]) {
      assert.deepEqual(result, no("damaged"), label);
    }
    assert.equal(of.state.revoke().database, false);
    closed(of);
    of.db.close();
  }
  for (const field of ["enrolledAt", "connectedAt", "usedAt", "provenAt", "tries", "epoch", "removedAt", "passkeyCounter", "passkeyAlgorithm"]) {
    const of = await ready(t);
    of.db.exec(`UPDATE dash_remote_browsers SET ${field}=${2n ** 60n} WHERE id='${id(1)}'`);
    assert.deepEqual(await of.restart(), no("damaged"), field);
    closed(of);
    // Only that row is lost.
    assert.deepEqual(Object.keys(of.rows()), [id(2)], field);
    assert.deepEqual(await of.state.startOver(), ok);
    of.db.close();
  }
  const of = await ready(t);
  of.state.revoke();
  await of.idle();
  of.db.exec(`UPDATE dash_remote_log SET at=${2n ** 60n}`);
  assert.equal(of.state.log().length, 1);
  // The highest one that counts can still rise.
  of.db.exec(`UPDATE dash_remote_self SET lastEpoch=${2n ** 48n}, revision=${2n ** 48n}`);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(await of.state.letBackIn(both), ok);
  assert.equal(of.state.epoch, 2 ** 48 + 1);
});

test("a name, a removal and a link that was used twice leave the lock of a damaged row in place", async t => {
  const acts: [string, (of: World) => unknown, unknown][] = [["rename", of => of.state.rename(id(2), "Other"), no("damaged")],
    ["rename the damaged one", of => of.state.rename(id(1), "Other"), no("damaged")],
    ["remove", of => of.state.remove(id(2)), no("damaged")], ["link", of => { of.state.linkUsedTwice(); }, undefined]];
  for (const [what, act, answer] of acts) {
    const of = await ready(t);
    of.db.exec(`UPDATE dash_remote_browsers SET provenAt=1.5 WHERE id='${id(1)}'`);
    assert.deepEqual(await of.restart(), no("damaged"), what);
    const before = of.dump(), entries = of.entries();
    assert.deepEqual(await act(of), answer, what);
    await of.idle();
    await of.pass();
    assert.deepEqual([of.dump(), of.entries(), of.hasPermit()], [before, entries, true], what);
    assert.deepEqual(await of.state.start(), no("damaged"), what);
    await of.state.stop();
    assert.equal(of.dump(), before, what);
    assert.deepEqual(await of.restart(), no("damaged"), what);
    closed(of);
    // The way out for a removal: first off, then the removal, then on.
    of.state.turnOff();
    assert.equal((await of.state.remove(id(2)) as Removed).saved, true, what);
    assert.deepEqual([await of.state.turnOn(), of.inside()], [ok, []], what);
  }
});

test("a revoke, a lock and off lead out of a damaged row in every mode, and nobody gets in by that", async t => {
  const ways = { revoked: (of: World) => of.state.revoke(), locked: (of: World) => of.state.lock(), off: (of: World) => of.state.turnOff() };
  const strength = ["on", "off", "locked", "revoked"];
  for (const from of ["on", "off", "locked", "revoked"] as const) for (const way of ["off", "locked", "revoked"] as const) {
    const of = await ready(t), label = `${way} from ${from}`;
    if (from !== "on") await ways[from](of).store;
    await of.idle();
    of.db.exec(`UPDATE dash_remote_browsers SET provenAt=1.5 WHERE id='${id(1)}'`);
    assert.deepEqual(await of.restart(), no("damaged"), label);
    const mode = strength[Math.max(strength.indexOf(from), strength.indexOf(way))];
    // A database that did not get it leaves the lock where it is.
    of.failing.add("database");
    await ways[way](of).store;
    closed(of);
    assert.deepEqual(await of.state.remove(id(2)), no("damaged"), label);
    of.failing.clear();
    await ways[way](of).store;
    closed(of);
    assert.deepEqual([of.state.mode, of.self().mode, of.hasPermit()], [mode, mode, false], label);
    assert.deepEqual(await of.restart(), ok, label);
    closed(of);
    // Only now a removal and a name are possible.
    assert.deepEqual([await of.state.rename(id(2), "Other"), (await of.state.remove(id(2)) as Removed).saved], [ok, true], label);
    closed(of);
    assert.deepEqual(await of.restart(), ok, label);
    closed(of);
  }
});

test("a stop with something to say to the log writes nothing over a damaged row", async t => {
  const of = await ready(t);
  of.db.exec(`UPDATE dash_remote_browsers SET provenAt=1.5 WHERE id='${id(1)}'`);
  assert.deepEqual(await of.restart(), no("damaged"));
  const before = of.dump();
  of.state.guard.watch(() => { throw Error("x"); });
  await of.state.stop();
  assert.equal(of.dump(), before);
  assert.deepEqual(await of.restart(), no("damaged"));
});

test("a removal while the numbers of the database are none takes the pin and writes nothing over them", async t => {
  for (const rows of [2, 1]) {
    const of = await ready(t);
    of.db.exec("UPDATE dash_remote_self SET lastEpoch='x'");
    // A damaged row besides.
    if (rows === 1) of.db.exec(`UPDATE dash_remote_browsers SET provenAt=1.5 WHERE id='${id(1)}'`);
    assert.deepEqual(await of.restart(), no("damaged"));
    const before = of.dump(), known = of.state.browsers().map(browser => browser.id);
    for (const browser of known) assert.equal((await of.state.remove(browser) as Removed).store, true);
    assert.deepEqual([of.dump(), of.entries("browser.").length, known.length], [before, 2 - rows, rows]);
  }
});

const madeUp = "seven quiet otters by the lake";
test("whoever hears of a change and throws stops nothing, and the log says so without its words", async t => {
  const acts: [string, (of: World) => unknown][] = [["revoke", of => of.state.revoke()], ["lock", of => of.state.lock()], ["remove", of => of.state.remove(id(1))],
    ["signOut", of => of.state.signOut(id(1))], ["removePassword", of => of.state.removePassword()], ["turnOff", of => of.state.turnOff()], ["stop", of => of.state.stop()]];
  for (const [what, act] of acts) {
    const seen: unknown[] = [];
    for (const throws of [false, true]) {
      const of = await ready(t, 2, true, { password: madeUp });
      let told = 0;
      if (throws) of.state.guard.watch(() => { throw Error("SECRET words"); });
      of.state.guard.watch(() => { told++; });
      const ticket = of.state.guard.ticket([id(1)]), result = act(of);
      // In that turn.
      const now = [of.state.mode, of.state.open, of.inside(), of.hasPermit(), of.lost, ticket.holds(), told];
      const answer = await result as object | boolean | undefined;
      const said = typeof answer === "object" && "store" in answer ? { ...answer, store: await answer.store } : answer;
      if (what !== "stop") await of.idle();
      const log = new RemoteRecords(of.db).log();
      assert.equal(log.filter(({ event, browser }) => event === "watcher_failed" && browser === null).length, throws ? 1 : 0, what);
      assert.equal(of.dump().includes("SECRET"), false);
      const provenAt = Object.fromEntries(of.state.browsers().map(browser => [browser.id, browser.provenAt]));
      seen.push([now, inspect(said), of.self().mode, of.rows(), provenAt, of.entries(), of.hasPermit(), log.filter(({ event }) => event !== "watcher_failed").map(({ event }) => event)]);
      assert.equal(now[5], false, what);
      assert.equal(told, 1, what);
    }
    assert.deepEqual(seen[1], seen[0], what);
  }
});

test("tables that cannot be read or made count as damaged", async t => {
  for (const change of ["DROP TABLE dash_remote_self; CREATE TABLE dash_remote_self(slot INTEGER)",
    "DROP TABLE dash_remote_self; CREATE TABLE dash_remote_self(slot, mode, epoch, lastEpoch, keySet, lastKeySet, page, relayAddress, way, a, b, c, d, e, f, g); DELETE FROM dash_remote_self",
    "DROP TABLE dash_remote_browsers; CREATE TABLE dash_remote_browsers(other)"]) {
    const of = await ready(t);
    of.db.exec(change);
    assert.deepEqual(await of.restart(), no("damaged"), change);
    closed(of);
    assert.equal(of.state.revoke().database, false);
    assert.deepEqual([of.hasPermit(), of.calls], [false, []]);
    of.db.close();
  }
});

test("a row from before starting over is not let back in", async t => {
  const of = await ready(t);
  const old = of.db.prepare(`SELECT * FROM dash_remote_browsers WHERE id='${id(1)}'`).get()!;
  // It is missing while the operator starts over, so its pin stays in the store.
  of.db.exec(`DELETE FROM dash_remote_browsers WHERE id='${id(1)}'`);
  await of.restart();
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  assert.deepEqual(of.entries("browser"), [names.pin(id(1))]);
  of.state.revoke();
  await of.idle();
  of.db.prepare(`INSERT INTO dash_remote_browsers VALUES(${Object.keys(old).map(() => "?").join()})`)
    .run(...Object.values({ ...old, state: "suspended" }));
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(await of.state.letBackIn([id(1)]), { ok: false, why: "altered", browser: id(1) });
  assert.deepEqual(await of.state.letBackIn([]), ok);
  assert.deepEqual(await of.state.letBackOne(id(1)), { ok: false, why: "altered", browser: id(1) });
  assert.deepEqual(of.inside(), []);
});

test("starting over that fails has done nothing but revoke", async t => {
  // At the revoke, and at the write after it.
  // Either all writes from there on fail, or only that one.
  for (const [first, last] of [[1, Infinity], [2, Infinity], [1, 1], [2, 2]] as const) {
    const of = await ready(t);
    let write = 0;
    const real = DatabaseSync.prototype.exec;
    t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, sql: string) {
      if (sql.startsWith("BEGIN") && ++write >= first && write <= last) throw Error("Simulated failure of the database");
      real.call(this, sql);
    });
    assert.deepEqual(await of.state.startOver(), no("database"));
    t.mock.restoreAll();
    assert.deepEqual([of.state.mode, of.rows()], ["revoked", { [id(1)]: "suspended", [id(2)]: "suspended" }]);
    assert.deepEqual(of.entries("remote.key"), [names.key(1)]);
    await of.pass();
    assert.deepEqual([of.self().keySet, of.self().mode], [1, "revoked"]);
    assert.deepEqual(of.state.log().map(({ event }) => event), ["revoked"]);
    assert.deepEqual(await of.state.startOver(), ok);
    assert.deepEqual(of.state.log().map(({ event }) => event), ["revoked", "removed", "removed"]);
  }
  // A permit that stays does not matter: it names an epoch that never comes back.
  const of = await ready(t);
  of.failing.add("permit");
  assert.deepEqual(await of.state.startOver(), ok);
  assert.equal(of.timers.size, 1);
  of.failing.clear();
  await of.pass();
  assert.deepEqual([of.timers.size, of.hasPermit()], [0, false]);
});

test("without a store nothing is set up, and nothing is concluded from it", async t => {
  const none = world(t);
  none.hasStore = false;
  assert.deepEqual(await none.open().setUp(addresses), no("no_store"));
  assert.equal(none.self().lastEpoch, 0);
  const of = await ready(t);
  of.hasStore = false;
  const before = of.dump();
  assert.deepEqual(await of.restart(), no("no_store"));
  assert.deepEqual([of.dump(), of.hasPermit(), of.calls], [before, true, []]);
  closed(of);
  of.state.revoke();
  assert.deepEqual(await of.state.letBackIn(both), no("no_store"));
});

test("of two calls at once only one counts", async t => {
  const fresh = world(t);
  fresh.open();
  assert.deepEqual(await Promise.all([fresh.state.setUp(addresses), fresh.state.setUp(addresses)]), [ok, no("changed")]);
  await fresh.idle();
  assert.equal(fresh.entries().length, 3);
  const of = await ready(t, 2, false);
  assert.deepEqual(await Promise.all([of.state.turnOn(), of.state.turnOn()]), [ok, no("changed")]);
  assert.deepEqual(of.inside(), both);
  of.abandon();
  of.open();
  assert.deepEqual(await Promise.all([of.state.start(), of.state.start()]), [ok, no("changed")]);
  assert.deepEqual(of.inside(), both);
  assert.deepEqual(await Promise.all([of.state.startOver(), of.state.startOver()]), [ok, no("changed")]);
  await of.idle();
  assert.equal(of.entries().length, 3);
  assert.deepEqual(await of.state.turnOn(), ok);
  const one = await ready(t);
  await revoked(one);
  await one.state.letBackIn([]);
  assert.deepEqual(await Promise.all([one.state.letBackOne(id(1)), one.state.letBackOne(id(1))]), [ok, no("changed")]);
  assert.deepEqual(one.inside(), [id(1)]);
});

test("a removal in any turn of a return is a change, and never an altered row", async t => {
  for (let turns = 0; turns < 24; turns++) {
    const of = await ready(t);
    await revoked(of);
    const back = of.state.letBackIn(both);
    for (let turn = 0; turn < turns; turn++) await null;
    const removal = of.state.remove(id(1));
    const result = await back;
    assert.ok(result.ok || (result.why === "changed" && result.browser === undefined), `${turns} ${JSON.stringify(result)}`);
    await removal;
    assert.equal(of.inside().includes(id(1)), false, String(turns));
    of.db.close();
  }
});

test("nobody can change a row or a ticket from outside", async t => {
  const typed = "seven quiet herons at noon";
  const of = await ready(t, 2, true, { password: typed });
  const rows = of.state.browsers();
  rows[0]!.key = "ff";
  rows[0]!.passkey!.key = "ff";
  rows.pop();
  assert.deepEqual(of.state.browsers().map(({ key, passkey }) => [key, passkey?.key]), [[keyOf(1), "spki1"], [keyOf(2), undefined]]);
  const watched = [id(1)];
  const ticket = of.state.guard.ticket(watched);
  watched[0] = id(2);
  of.state.signOut(id(1));
  assert.equal(ticket.holds(), false);
});

// Reads the sources, because a program that does not do something looks like one that failed to.
const root = resolve(import.meta.dirname, "..", "..");
const folder = join("src", "dashboard", "remote");
const sources = ["src", join("dashboard", "src")].flatMap(base => fs.readdirSync(join(root, base), { recursive: true, encoding: "utf8" })
  .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(base, file)));
const textOf = (file: string) => fs.readFileSync(join(root, file), "utf8");
const here = sources.filter(file => file.startsWith(folder + sep));

test("only the assembly imports the remote folder, and only its index", () => {
  assert.ok(here.length >= 4);
  for (const file of sources.filter(name => !here.includes(name))) {
    const text = textOf(file);
    assert.doesNotMatch(text, /dashboard\/remote/, file);
    for (const [, path] of text.matchAll(/["'`](\.{1,2}\/[^"'`\n]*)["'`]/g)) {
      const target = relative(folder, join(dirname(file), path!));
      if (file === join("src", "dashboard", "assembly.ts") && target === "index.js") continue;
      assert.ok(target.startsWith(".."), `${file} names ${path}`);
    }
  }
});

test("no file of the remote folder gets the action layer or a store of the platform", () => {
  // The files that may name what the host hands out. Each later step adds its own on purpose.
  const mayName: Record<string, string[]> = {
    createAccess: [], RelayDoor: ["browsers.ts", "index.ts"], DoorOptions: ["browsers.ts", "index.ts"], mayAct: ["browsers.ts"], MayAct: [],
    Proof: ["proofs.ts"], Covering: ["proofs.ts"], createRemote: ["index.ts"]
  };
  // Comments may speak of the seams. Only the code counts.
  const code = new Map(here.map(file => [file, textOf(file).replace(/^\s*\/\/.*$/gm, "")]));
  for (const [seam, files] of Object.entries(mayName)) {
    assert.deepEqual([...code].filter(([, text]) => new RegExp(`\\b${seam}\\b`).test(text)).map(([file]) => relative(folder, file)), files, seam);
  }
  for (const [file, text] of code) {
    assert.doesNotMatch(text, /actions\s*\??\.?\s*\[?["'`]?\s*\.?\s*submit/, file);
    // One place gives the door what a proof was for. It has no other way to an action.
    const given = text.match(/\bsubmit\b.*/g) ?? [];
    assert.deepEqual(given, file.endsWith(`${sep}browsers.ts`)
      ? ["submit(session, { value: action }, end => { tab.running.add(stop = end); }, given);"] : [], file);
    assert.doesNotMatch(text, /\bactions\b|ActionProvider|\/actions\//, file);
    assert.doesNotMatch(text, /platformCredentialStore|keychainStore|dpapiStore|spawnRun|child_process/, file);
    // Only the link reaches out. It may never listen, nor use what does.
    const link = file === join(folder, "link.ts");
    assert.doesNotMatch(text, link ? /node:(tls|dgram|http2)|\bfetch\(|\bconsole\b|createServer|\blisten\(|WebSocketServer/
      : /node:(net|http|https|tls|dgram|http2)|from "ws"|\bfetch\(|\bWebSocket\b|\bconsole\b/, file);
  }
  // What this folder is given, by name. freezeAll can only freeze.
  const [, parts] = /export type RemoteParts = \{\n([\s\S]*?)\n\};/.exec(code.get(join(folder, "guard.ts"))!)!;
  assert.deepEqual([...parts!.matchAll(/^  (\w+)[(:?]/gm)].map(([, name]) => name), ["db", "directory", "self", "credentials", "freezeAll"]);
  assert.match(parts!, /^  freezeAll\(browserId: string, requestId: string\): Promise<\{ frozen: boolean \}>;$/m);
});

test("only secrets.ts calls the store, and these tests never make the real one", () => {
  for (const file of here.filter(name => !name.endsWith("secrets.ts"))) {
    assert.doesNotMatch(textOf(file), /credentials\s*\??\.\s*(get|set|delete)\b|capability\(/, file);
  }
  const tests = fs.readdirSync(join(root, "tests")).filter(file => file.startsWith("ar11-remote-") && file.endsWith(".ts"));
  assert.ok(tests.length >= 4);
  for (const file of tests) {
    assert.doesNotMatch(textOf(join("tests", file)), /platformCredentialStore\(|keychainStore\(|dpapiStore\(/, file);
  }
});
