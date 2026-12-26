// #49, step 4b, the stored state: an end that also outlives a power cut, a second revoke, the
// ways out of a damaged database, and a changed page address. The store is simulated, see the
// kit. No test here looks at a journal of the database.
import "./no-store.js";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Permit, permitName } from "../src/dashboard/remote/permit.js";
import { RemoteRecords, type Mode } from "../src/dashboard/remote/records.js";
import type { Removed, RemoteState } from "../src/dashboard/remote/state.js";
import { addresses, id, minute, names, ready, self, world, type Place, type World } from "./ar11-remote-kit.js";
import { right } from "./ar11-remote-sign-in-kit.js";

const both = [id(1), id(2)], ok = { ok: true };
const no = (why: string, browser?: string) => ({ ok: false, why, ...browser !== undefined && { browser } });
const moved = { page: "https://new.example.com", relayAddress: "wss://new.example.com", way: "alone" } as const;
const file = (of: World) => join(of.home, "tasks.sqlite");
const closed = (of: World, label = "") => assert.deepEqual([of.state.open, of.inside(), of.state.serviceKeys()], [false, [], null], label);
const edit = (of: World, change: string) => of.db.exec("UPDATE dash_remote_self SET " + change);
// A power cut that takes the commits since then with it. The other two places are as they were.
async function powerCut(of: World, before: Buffer) {
  of.db.close();
  fs.writeFileSync(file(of), before);
  of.db = of.connect();
  return of.restart();
}
async function inMode(of: World, mode: Mode) {
  if (mode === "off") of.state.turnOff();
  if (mode === "revoked") of.state.revoke();
  await of.idle();
}
// Switches on whatever the mode is, for everyone that may come back.
async function openAll(of: World) {
  if (of.state.mode === "off") return of.state.turnOn();
  if (of.state.mode === "on") return of.state.open ? ok : of.state.start();
  return of.state.letBackIn(of.state.browsers().filter(({ state }) => state === "suspended").map(({ id }) => id));
}

test("an end or a removal counts as saved only when the folder was synced, and what is told as saved outlives a power cut", async t => {
  const places = ["permit", "database", "store", "folder"] as Place[];
  let untold = 0;
  for (const from of ["on", "off"] as const) for (const act of ["revoke", "remove"] as const) for (let mask = 0; mask < 16; mask++) {
    const failing = places.filter((_, index) => mask & (1 << index));
    const label = `${act} from ${from}, failing: ${failing.join(", ") || "none"}`;
    const of = await ready(t, 2, from === "on");
    const before = fs.readFileSync(file(of));
    for (const place of failing) of.failing.add(place);
    const lasts = !failing.includes("database") && !failing.includes("folder");
    let saved: boolean;
    if (act === "remove") {
      const result = await of.state.remove(id(1)) as Removed;
      saved = result.saved;
      assert.equal(result.database, lasts, label);
      assert.equal(result.permit === "kept", lasts, label);
    } else {
      const ended = of.state[act]();
      assert.equal(ended.database, lasts, label);
      saved = ended.permit || ended.database || await ended.store;
    }
    assert.equal(of.state.unsaved, !saved, label);
    if (!saved) untold++;
    // Without the sync the last commits can be gone. With it they are there.
    if (lasts) await of.restart(); else await powerCut(of, before);
    if (of.state.mode === "off") await of.state.turnOn();
    if (saved) assert.ok(!of.inside().includes(id(1)), label);
    of.db.close();
  }
  assert.ok(untold > 0 && untold < 40);
});

test("the folder is synced after the commit, once, and the database file is never opened for it", async t => {
  const of = await ready(t, 2, false);
  const steps = () => of.trace.splice(0).filter(step => step === "commit" || step === "folder");
  steps();
  // From "off" there is no permit whose deletion would be synced too.
  const ended = of.state.revoke();
  assert.deepEqual(steps(), ["folder", "commit", "folder"]);
  assert.equal(ended.database, true);
  await of.idle();
  steps();
  await of.state.remove(id(1));
  assert.deepEqual(steps(), ["commit", "folder", "commit"]);
  // What the permit opens, by name. The folder stands for itself.
  const names_: string[] = [];
  const watched = new Permit(of.home, self, { ...fs, openSync: ((path: string, flags: string) => { names_.push(path); return fs.openSync(path, flags); }) as typeof fs.openSync });
  assert.equal(watched.syncCommit(), true);
  assert.deepEqual(names_, [of.home]);
  assert.doesNotMatch(fs.readFileSync("src/dashboard/remote/state.ts", "utf8") + fs.readFileSync("src/dashboard/remote/records.ts", "utf8"), /PRAGMA/);
});

test("where a folder cannot be synced the commit alone counts, and only there", async t => {
  const fails = { ...fs, openSync: (() => { throw Object.assign(Error("no"), { code: "EPERM" }); }) as typeof fs.openSync };
  const { home } = world(t);
  assert.deepEqual(["win32", "darwin", "linux"].map(platform => new Permit(home, self, fails, platform).syncCommit()), [true, false, false]);
  // The deletion of a permit needs more than that on every system.
  const of = await ready(t, 1, false);
  of.abandon();
  of.open(self, { platform: "win32" });
  await of.state.start();
  of.failing.add("folder").add("store");
  assert.equal(of.state.revoke().database, true);
  assert.equal(of.state.unsaved, false);
});

test("an end or a removal whose folder was not synced is repeated each minute until it is", async t => {
  for (const act of ["revoke", "remove"] as const) {
    const of = await ready(t, 2, false);
    of.failing.add("folder").add("store");
    await (act === "revoke" ? of.state.revoke().store : of.state.remove(id(1)));
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size], [true, 1], act);
    of.failing.delete("folder");
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size], [false, 0], act);
  }
  // A revoke that is not sure to last is no place that a second one may rely on. That one tries at once.
  const of = await ready(t, 2, false);
  of.failing.add("folder").add("store");
  assert.equal(of.state.revoke().database, false);
  assert.equal(of.state.revoke().database, false);
  of.failing.delete("folder");
  assert.equal(of.state.revoke().database, true);
  assert.equal(of.state.unsaved, false);
});

test("a return whose permit was synced settles what was not, and its repeat takes no permit", async t => {
  const of = await ready(t);
  of.failing.add("folder").add("store");
  await of.state.remove(id(1));
  of.state.turnOff();
  assert.equal(of.state.unsaved, true);
  of.failing.delete("store");
  // It fails for the commit, and works for the permit after it.
  const real = Permit.prototype.write;
  t.mock.method(Permit.prototype, "write", function (this: Permit, epoch: number) { of.failing.clear(); return real.call(this, epoch); });
  assert.deepEqual(await of.state.turnOn(), ok);
  t.mock.restoreAll();
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.hasPermit(), of.timers.size], [false, true, 0]);
  assert.deepEqual(await of.restart(), ok);
  assert.deepEqual(of.inside(), [id(2)]);
});

// The two returns that write a permit.
const returns: [string, (of: World) => Promise<unknown>][] = [
  ["off and on", async of => { of.state.turnOff(); return of.state.turnOn(); }],
  ["a revoke and a return", async of => { of.state.revoke(); await of.idle(); return of.state.letBackIn([id(2)]); }]
];
// Only the deletion of the pin of the first browser fails. A return needs the rest of the store.
function keepsPin(of: World) {
  const real = of.store.delete;
  of.store.delete = async name => { if (name === names.pin(id(1))) throw Error("Simulated failure"); return real(name); };
  return () => { of.store.delete = real; };
}

test("a removal that the folder never confirmed takes no permit that was written after it, once its pin is gone", async t => {
  for (const [how, back] of returns) {
    const of = await ready(t, 3);
    of.failing.add("folder");
    const removed = await of.state.remove(id(1)) as Removed;
    assert.deepEqual([removed.permit, of.hasPermit(), of.state.unsaved], ["destroyed", false, false], how);
    assert.deepEqual(await back(of), ok, how);
    for (let minutes = 0; minutes < 3; minutes++) {
      await of.pass();
      assert.deepEqual([of.hasPermit(), of.state.open, of.inside().includes(id(1)), of.state.unsaved], [true, true, false, false], how);
    }
    // A removal after the return closes as any other, and says so.
    assert.deepEqual([(await of.state.remove(id(3)) as Removed).permit, of.hasPermit()], ["destroyed", false], how);
    assert.deepEqual(await of.restart(), no("revoked"), how);
    const kept = await ready(t);
    kept.failing.add("folder");
    await kept.state.remove(id(1));
    assert.deepEqual(await back(kept), ok, how);
    await kept.pass();
    assert.deepEqual(await kept.restart(), ok, how);
    assert.deepEqual([kept.inside(), kept.rows()[id(1)]], [[id(2)], "removed"], how);
  }
});

test("a removal that is neither sure to last nor without its pin lets no return write a permit", async t => {
  for (const [how, back] of returns) for (const settles of ["store", "folder"] as const) for (const again of how === "off and on" ? [false] : [false, true]) {
    const of = await ready(t), label = [how, settles, again].join(", "), epochs = () => of.entries("remote.access.");
    of.failing.add("folder");
    const works = keepsPin(of);
    await of.state.remove(id(1));
    if (again) {
      // The program starts again, and nobody has told it of the removal.
      of.abandon();
      of.open();
      assert.deepEqual(await of.state.start(), no("revoked"), label);
      await of.idle();
    }
    for (let tries = 0; tries < 2; tries++) {
      assert.deepEqual(await back(of), no("removal"), label);
      assert.deepEqual([of.hasPermit(), of.state.mode, of.state.unsaved], [false, how === "off and on" ? "off" : "revoked", true], label);
      closed(of, label);
      await of.pass();
    }
    if (how !== "off and on") assert.deepEqual(epochs(), [], "nothing was made for it");
    // Either is enough, and the return asks by itself.
    if (settles === "store") works(); else of.failing.delete("folder");
    assert.deepEqual(await back(of), ok, label);
    await of.pass();
    await of.pass();
    assert.deepEqual([of.hasPermit(), of.inside()], [true, [id(2)]], label);
    works();
    assert.deepEqual(await of.restart(), ok, label);
    assert.deepEqual(of.inside(), [id(2)], label);
  }
});

test("the same holds for a removal that an earlier run left, while access is off", async t => {
  for (const settles of ["store", "folder"] as const) {
    const of = await ready(t, 2, false);
    of.failing.add("folder");
    const works = keepsPin(of);
    await of.state.remove(id(1));
    of.abandon();
    of.open();
    assert.deepEqual(await of.state.start(), ok);
    await of.idle();
    assert.deepEqual([await of.state.turnOn(), of.hasPermit(), of.state.mode], [no("removal"), false, "off"], settles);
    if (settles === "store") works(); else of.failing.delete("folder");
    assert.deepEqual([await of.state.turnOn(), of.hasPermit(), of.inside()], [ok, true, [id(2)]], settles);
  }
});

test("a removal during a return stops it when it is not finished, and not when its pin is gone", async t => {
  for (const how of ["on", "back"] as const) for (const fails of [true, false]) {
    const of = await ready(t, 3, how === "back"), label = `${how}, ${fails}`;
    if (how === "back") { of.state.revoke(); await of.idle(); }
    of.failing.add("folder");
    if (fails) keepsPin(of);
    const held = of.hold(how === "on" ? 2 : 4);
    const back = how === "on" ? of.state.turnOn() : of.state.letBackIn([id(2)]);
    await held.arrived;
    const removed = of.state.remove(id(1));
    held.release();
    const answer = await back;
    await removed;
    // The deletion may stand in the line behind the return. Then the return does not know that it will work.
    if (fails) assert.deepEqual([answer, of.hasPermit(), of.state.open], [no("removal"), false, false], label);
    else if (!(answer as { ok: boolean }).ok) assert.deepEqual([answer, of.hasPermit()], [no("removal"), false], label);
    assert.ok(!of.inside().includes(id(1)), label);
    await of.pass();
    assert.equal(of.hasPermit(), of.state.open, label);
  }
});

// Every step that has a part in it, each once and in every order. The first returns from the second.
const steps: Record<string, (of: World) => Promise<unknown>> = {
  folder: async of => of.failing.add("folder"),
  store: async of => keepsPin(of),
  database: async of => of.failing.add("database"),
  repaired: async of => of.failing.delete("database"),
  remove: of => of.state.remove(id(1)),
  off: async of => { of.state.turnOff(); await of.idle(); },
  on: of => of.state.turnOn(),
  revoke: async of => { of.state.revoke(); await of.idle(); },
  back: of => of.state.letBackIn([id(2)]),
  again: async of => { of.abandon(); of.open(); await of.state.start(); await of.idle(); }
};
const ends = [["off", "on"], ["revoke", "back"]] as const;
const mixed = (left: string[]): string[][] => left.length ? left.flatMap((first, at) => mixed(left.filter((_, other) => other !== at)).map(rest => [first, ...rest])) : [[]];
const ordersOf = ([end, back]: readonly [string, string]) => mixed(["folder", "store", "remove", end, back, "again"]).filter(order => order.indexOf(end) < order.indexOf(back));

test("in no order of an unsynced folder, a store that deletes nothing, off and on, and a power cut is a removed browser in again", async t => {
  let cuts = 0, refused = 0, opened = 0, lostWithTheCut = 0;
  for (const last of ends) for (const order of ordersOf(last)) {
    const of = await ready(t, 2, true, { syncs: false }), label = order.join(", "), at = (step: string) => order.indexOf(step);
    // A removal before the folder fails lasts.
    const lasts = at("remove") < at("folder");
    // The disk has what was there at the last commit that was synced. The folder tells when one was.
    let disk = fs.readFileSync(file(of)), isOut = false;
    for (const step of order) {
      const answer = await steps[step]!(of) as { ok?: boolean; why?: string } | undefined;
      if (step === "remove") isOut = true;
      if (!of.failing.has("folder")) disk = fs.readFileSync(file(of));
      if (isOut) assert.ok(!of.inside().includes(id(1)), label);
      if (step !== last[1]) continue;
      if (answer?.ok) {
        opened++;
        // A return that wrote a permit keeps it.
        await of.pass();
        assert.equal(of.hasPermit(), true, label);
      } else if (answer?.why === "removal") refused++;
      // One that lasts refuses nothing, except after a restart with that folder, which cannot know that it lasts.
      if (lasts) assert.deepEqual(answer, at("store") < at("remove") && at("folder") < at("again") && at("again") < at(step) ? no("removal") : ok, label);
    }
    const told = of.state.unsaved;
    await powerCut(of, disk);
    cuts++;
    if (isOut) assert.ok(!of.inside().includes(id(1)), label);
    if (lasts) assert.equal(of.rows()[id(1)], "removed", label);
    // The cut took the removal with it where access was off before, and no other place has it. Then the next "On"
    // lets that browser in. The machine had said until the cut that the removal is not saved.
    if (of.state.mode === "off") {
      await of.state.turnOn();
      if (of.inside().includes(id(1))) { assert.ok(told && !lasts, label); lostWithTheCut++; }
    }
    of.db.close();
  }
  assert.ok(cuts === 720 && refused > 50 && opened > 100 && lostWithTheCut > 0, [cuts, refused, opened, lostWithTheCut].join());
});

test("the same with a database that fails for a while and a second return: whoever is in again was told as not saved before", async t => {
  let runs = 0, lost = 0, back = 0;
  // All orders of the two would be thousands, so each order above gets them at one place that moves on.
  for (const last of ends) for (const [number, order] of ordersOf(last).entries()) {
    const from = number % 6, all = [...order.slice(0, from), "database", ...order.slice(from, from + 1 + number % 3), "repaired", ...order.slice(from + 1 + number % 3), ...last];
    const of = await ready(t, 2, true, { syncs: false }), label = all.join(", ");
    let disk = fs.readFileSync(file(of)), isOut = false, permit = true;
    // A restart or a power cut that finds the browser as it was has lost the removal. That may be only one that was told.
    const after = (told: boolean) => {
      if (!isOut) return;
      assert.ok(!of.inside().includes(id(1)), label + ": in at the start itself");
      // Without its key the old row lets nobody in, so then it holds too.
      if (of.rows()[id(1)] === "removed" || !of.vault.has(names.pin(id(1)))) return;
      assert.ok(told, label + ": lost without a word");
      isOut = false;
      lost++;
    };
    for (const step of all) {
      const told = of.state.unsaved, answer = await steps[step]!(of) as { ok?: boolean; permit?: string } | undefined;
      if (step === "again") after(told);
      if (step === "remove") isOut = true;
      if (!of.failing.has("folder")) disk = fs.readFileSync(file(of));
      if (isOut) assert.ok(!of.inside().includes(id(1)), label);
      if (step === last[1] && answer?.ok) permit = true;
      if (step === last[0] || (step === "remove" && answer?.permit !== "kept")) permit = false;
      await of.pass();
      if (of.state.open && permit) assert.equal(of.hasPermit(), true, label + ": the permit went without a word");
    }
    const told = of.state.unsaved;
    await powerCut(of, disk);
    after(told);
    if (of.state.mode === "off") {
      await of.state.turnOn();
      if (isOut) assert.ok(!of.inside().includes(id(1)), label);
      else if (of.inside().includes(id(1))) back++;
    }
    runs++;
    of.db.close();
  }
  assert.ok(runs === 720 && lost > 0 && back > 0, [runs, lost, back].join());
});

test("what an earlier run left closes no permit that is there, and only the key of a browser refuses a return", async t => {
  const of = await ready(t);
  keepsPin(of);
  // It lasts, and only its key stays.
  assert.deepEqual(await of.state.remove(id(1)), { saved: true, database: true, store: false, permit: "kept" });
  of.abandon();
  of.failing.add("folder");
  of.open();
  assert.deepEqual(await of.state.start(), ok);
  for (let minutes = 0; minutes < 2; minutes++) {
    await of.pass();
    assert.deepEqual([of.hasPermit(), of.state.open, of.inside()], [true, true, [id(2)]]);
  }
  assert.deepEqual(await of.restart(), ok);
  // The old key of a revoke is still there in the same way.
  const other = await ready(t), real = other.store.delete;
  other.store.delete = async name => { if (name.startsWith("remote.access.")) throw Error("Simulated failure"); return real(name); };
  other.state.revoke();
  await other.idle();
  other.abandon();
  other.failing.add("folder");
  other.open();
  await other.state.start();
  assert.deepEqual([other.state.undeleted, await other.state.letBackIn([id(2)])], [["access"], ok]);
});

test("what an earlier run left beside a damaged row waits for the operator", async t => {
  const of = await ready(t, 3, false);
  of.failing.add("folder");
  const works = keepsPin(of);
  await of.state.remove(id(1));
  works();
  of.db.exec(`UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(3)}'`);
  of.abandon();
  of.open();
  const dump = of.dump();
  await of.pass();
  assert.deepEqual([of.dump() === dump, of.vault.has(names.pin(id(1))), await of.state.start(), await of.state.turnOn()], [true, true, no("damaged"), no("damaged")]);
  of.failing.clear();
  await of.pass();
  assert.deepEqual([of.dump() === dump, of.state.unsaved], [true, false]);
});

test("a sign-out says that it is not saved when the folder was not synced, and a new password syncs it too", async t => {
  const of = await ready(t, 2, true, { password: right });
  of.failing.add("folder");
  assert.equal(of.state.signOut(id(1)), false);
  assert.equal(of.hasPermit(), true, "no sign of an attack");
  of.failing.clear();
  assert.equal(of.state.signOut(id(1)), true);
  const synced = () => of.trace.splice(0).filter(step => step === "folder").length;
  synced();
  assert.deepEqual(await of.state.setPassword(right + " again"), ok);
  await of.idle();
  assert.equal(synced(), 1);
  assert.deepEqual(of.state.removePassword(), ok);
  await of.idle();
  assert.equal(synced(), 1);
});

test("a browser that is replaced is removed as any other: without the sync the permit goes", async t => {
  const of = await ready(t);
  const wanted = { name: "New phone", key: "ab".repeat(32), provenAt: of.clock.now, replaces: id(1),
    passkey: { id: "other", user: "u", key: "k", algorithm: -7, counter: 0, eligible: true, backedUp: false } };
  of.failing.add("folder");
  const made = of.state.newBrowser();
  assert.deepEqual(await of.state.enrol(made, wanted, () => true), { ok: true, permit: "destroyed" });
  assert.deepEqual([of.state.unsaved || of.vault.has(names.pin(id(1))) === false, of.hasPermit()], [true, false]);
  assert.deepEqual(of.inside().sort(), [id(2), made.id].sort());
  of.failing.clear();
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.timers.size], [false, 0]);
  assert.deepEqual(await of.restart(), no("revoked"));
  assert.equal(of.rows()[id(1)], "removed");
  // With a permit that cannot go either, the answer says that. Without a failure it says nothing.
  for (const [places, answer] of [[["folder", "permit"], { ok: true, permit: "failed" }], [["permit"], ok], [[], ok]] as [Place[], object][]) {
    const next = await ready(t);
    for (const place of places) next.failing.add(place);
    assert.deepEqual(await next.state.enrol(next.state.newBrowser(), wanted, () => true), answer);
    assert.equal(next.hasPermit(), true);
  }
});

test("a second revoke reads what is stored, and closes in full when that is no end any more", async t => {
  for (const now of ["off", "on"] as const) for (const restarted of [false, true]) {
    const label = `edited to ${now}${restarted ? " after a restart" : ""}`;
    const of = await ready(t);
    // Only the database had the first one.
    of.failing.add("store");
    await of.state.revoke().store;
    if (restarted) { await of.restart(); await of.idle(); of.vault.set(names.access(1), "ab".repeat(32)); }
    edit(of, `mode='${now}'`);
    of.db.exec("UPDATE dash_remote_browsers SET state='active'");
    const epoch = of.state.epoch;
    of.calls.length = 0;
    const ended = of.state.revoke();
    assert.equal(ended.database, true, label);
    closed(of);
    assert.deepEqual([of.state.epoch, of.self().epoch], [epoch + 1, epoch + 1], label);
    assert.equal(of.self().mode, "revoked", label);
    assert.deepEqual(of.rows(), { [id(1)]: "suspended", [id(2)]: "suspended" }, label);
    await of.idle();
    assert.deepEqual(of.calls.slice(0, 1), ["delete " + names.access(epoch)], label);
    await of.restart();
    closed(of, label);
    assert.deepEqual(await of.state.turnOn(), no("not_now"), label);
  }
});

test("a second revoke over a database that was replaced takes its numbers, and none goes down", async t => {
  const of = await ready(t);
  await of.state.revoke().store;
  edit(of, "mode='on', epoch=7, lastEpoch=8, lastPassword=9, lastKeySet=4, revision=3");
  assert.equal(of.state.revoke().database, true);
  const row = of.self();
  assert.deepEqual([row.mode, row.epoch, row.lastEpoch, row.lastPassword, row.lastKeySet, row.keySet], ["revoked", 9, 9, 9, 4, 1]);
  await of.idle();
  assert.ok(of.calls.includes("delete " + names.access(7)), "the secret that a restart would have read");
  // An older copy has lower ones, and those of the service stay.
  assert.deepEqual(await of.state.letBackIn(both), ok);
  await of.state.revoke().store;
  edit(of, "mode='on', epoch=1, lastEpoch=1, lastPassword=0, lastKeySet=1, revision=2");
  assert.equal(of.state.revoke().database, true);
  assert.deepEqual([of.self().epoch, of.self().lastPassword], [12, 9]);
  // Numbers that are none cannot be written over by a revoke. It is told as not saved.
  edit(of, "mode='on', epoch=1.5");
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, of.state.unsaved], [false, false, true]);
  await of.restart();
  closed(of);
});

test("a second revoke that cannot read what is stored says so, and is repeated", async t => {
  const of = await ready(t);
  await of.state.revoke().store;
  const real = of.db.prepare;
  let broken = true;
  t.mock.method(Object.getPrototypeOf(of.db) as { prepare: typeof real }, "prepare", function (this: unknown, sql: string) {
    if (broken && sql.startsWith("SELECT")) throw Error("Simulated failure of a read");
    return Reflect.apply(real, of.db, [sql]) as unknown;
  });
  of.failing.add("database");
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true]);
  closed(of);
  broken = false;
  of.failing.clear();
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.self().mode, of.self().epoch], [false, "revoked", of.state.epoch]);
  t.mock.restoreAll();
  await of.restart();
  closed(of);
});

test("a permit with a second name is only deleted, and the other file keeps its content", async t => {
  const of = await ready(t);
  const other = join(of.home, "other"), text = fs.readFileSync(of.permit, "utf8");
  fs.linkSync(of.permit, other);
  // A backup may work with such names, so the permit still counts.
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.state.revoke().permit, true);
  assert.deepEqual([fs.readFileSync(other, "utf8"), fs.existsSync(of.permit)], [text, false]);
  // When it can be deleted neither, it is not destroyed. When its folder was not synced neither.
  const permit = new Permit(of.home, self, { ...fs, unlinkSync: () => { throw Error("Simulated failure"); } });
  fs.linkSync(other, of.permit);
  assert.equal(permit.destroy(), false);
  const unsynced = new Permit(of.home, self, { ...fs, fsyncSync: () => { throw Error("Simulated failure"); } });
  assert.equal(unsynced.destroy(), false);
  assert.equal(unsynced.destroy(), false);
  assert.equal(fs.readFileSync(other, "utf8"), text);
  assert.equal(join(of.home, permitName), of.permit);
});

test("the secret of a browser whose row is damaged is deleted once the operator has answered", async t => {
  const of = await ready(t, 3);
  of.db.exec(`UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  of.db.exec(`UPDATE dash_remote_browsers SET id='../x', tries=-1 WHERE id='${id(3)}'`);
  const before = of.dump();
  assert.deepEqual(await of.restart(), no("damaged"));
  await of.idle();
  assert.deepEqual([of.dump() === before, of.entries("browser").length], [true, 3], "nothing before that");
  assert.equal(of.state.turnOff().database, true);
  assert.equal(of.self().leftovers, names.pin(id(1)), "noted, and only a name of ours");
  assert.deepEqual(await of.state.turnOn(), ok);
  await of.idle();
  assert.deepEqual(of.inside(), [id(2)]);
  assert.deepEqual([of.entries("browser"), of.self().leftovers], [[names.pin(id(2)), names.pin(id(3))], ""]);
  assert.deepEqual(await of.restart(), ok);
});

const damaged = ["epoch='x'", ...["epoch", "lastEpoch", "keySet", "lastKeySet", "lastPassword", "revision", "passwordNumber"]
  .flatMap(field => ["''", "'0x1'", "x'31'"].map(value => `${field}=${value}`)), "epoch=-1", "epoch=1.5", "keySet='x'", "keySet=2", "lastEpoch=0", "lastPassword='x'", "revision='x'", "mode='on', epoch=0", "mode='off', epoch=0",
  ...["epoch", "lastEpoch", "keySet", "lastKeySet", "lastPassword", "revision", "passwordNumber"].map(field => `${field}=${2n ** 60n}`), `lastEpoch=${2n ** 48n + 1n}`];

test("starting over leads out of damaged numbers, and all numbers begin anew at the clock", async t => {
  for (const change of damaged) for (const mode of ["on", "revoked"] as const) {
    if (mode === "revoked" && change.startsWith("mode")) continue;
    const of = await ready(t, 2, true, { password: right });
    await inMode(of, mode);
    const seen = new Set(of.calls.concat([...of.vault.keys()].map(name => "set " + name)).map(call => call.split(" ")[1]));
    edit(of, change);
    assert.deepEqual(await of.restart(), no("damaged"), change);
    of.calls.length = 0;
    assert.deepEqual(await of.state.startOver(), ok, change);
    await of.idle();
    for (const call of of.calls.filter(call => call.startsWith("set"))) assert.ok(!seen.has(call.split(" ")[1]), "an old name came again: " + call);
    const row = of.self(), now = of.clock.now;
    assert.deepEqual([row.mode, row.epoch, row.lastEpoch, row.keySet, row.lastKeySet, row.passwordNumber, row.lastPassword],
      ["off", now + 1, now + 1, now + 1, now + 1, null, now], change);
    assert.ok(Number(row.revision) > now);
    assert.deepEqual([of.rows(), of.hasPermit(), of.entries("browser"), row.leftovers],
      [{ [id(1)]: "removed", [id(2)]: "removed" }, false, [], ""], change);
    // The numbers that could be read led to the old entries.
    if (["lastEpoch=0", "revision='x'"].includes(change)) assert.equal(of.entries().length, 3, change);
    assert.deepEqual([...of.state.log().map(({ event }) => event)].slice(-3), ["revoked", "removed", "removed"]);
    // It is an ordinary database again.
    assert.deepEqual(await of.restart(), ok, change);
    assert.deepEqual(await of.state.turnOn(), ok, change);
    assert.deepEqual(await of.state.setPassword(right), ok);
    assert.equal(of.self().passwordNumber, now + 1);
    await of.state.revoke().store;
    assert.deepEqual(await of.state.letBackIn([]), ok, change);
    assert.deepEqual(await of.restart(), ok, change);
    assert.equal(of.state.open, true, change);
    of.db.close();
  }
});

test("starting over without a key set removes every browser, and neither a return nor an old copy brings one back", async t => {
  const row = `; UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`;
  // Each edited database, with access on, off and revoked before.
  for (const change of ["keySet=0", "keySet=0, lastKeySet=0"]) for (const [count, damage] of [[2, ""], [2, row], [1, row], [0, ""]] as const) for (const from of ["on", "off", "revoked"] as const) {
    const label = `${change}, ${count} browsers${damage && ", a damaged row"}, ${from}`, of = await ready(t, count);
    of.abandon();
    const copies = [file(of), of.permit].map(path => [path, fs.readFileSync(path)] as const);
    of.open();
    await of.state.start();
    await inMode(of, from);
    edit(of, change + damage);
    await of.restart();
    assert.equal(of.state.damaged, damage ? "rows" : null, label);
    const { epoch } = of.state;
    assert.deepEqual(await of.state.startOver(), ok, label);
    await of.idle();
    assert.deepEqual([of.state.damaged, of.state.mode, of.state.epoch > epoch, of.hasPermit(), of.inside()], [null, "off", true, false, []], label);
    assert.deepEqual(of.rows(), Object.fromEntries(both.slice(damage ? 1 : 0, count).map(browser => [browser, "removed"])), label);
    // Only the new ones: no pin, no old access secret and no old keys.
    const set = Number(of.self().keySet);
    assert.deepEqual(of.entries(), [names.access(of.state.epoch), names.key(set), names.room(set)], label);
    assert.deepEqual([of.state.undeleted, of.self().leftovers], [[], ""], label);
    // Nobody comes back with access, and nobody can be chosen after a revoke.
    assert.deepEqual([await of.state.turnOn(), of.inside()], [ok, []], label);
    await of.state.revoke().store;
    assert.deepEqual(await of.state.letBackIn([id(2)]), no("not_now", id(2)), label);
    assert.deepEqual([await openAll(of), of.inside()], [ok, []], label);
    // The files from before, with their permit.
    of.db.close();
    for (const [path, bytes] of copies) fs.writeFileSync(path, bytes);
    of.open();
    assert.deepEqual(await of.restart(), no("revoked"), label);
    closed(of, label);
    assert.equal(of.state.mode, "revoked", label);
  }
});

test("starting over deletes the old access secret when somebody wrote an end into the database", async t => {
  for (const count of [2, 0]) for (const more of ["", ", keySet=0", ", keySet=0, lastKeySet=0"]) {
    const of = await ready(t, count), label = `revoked${more}, ${count} browsers`, secret = of.vault.get(names.access(1))!;
    of.abandon();
    const copies = [file(of), of.permit].map(path => [path, fs.readFileSync(path)] as const);
    of.open();
    edit(of, `mode='revoked'${more}`);
    await of.restart();
    assert.deepEqual(await of.state.startOver(), ok, label);
    await of.idle();
    const set = Number(of.self().keySet), { epoch } = of.state;
    assert.deepEqual(of.entries(), [names.access(epoch), names.key(set), names.room(set)], label);
    assert.deepEqual([epoch > 1, [...of.vault.values()].includes(secret), of.state.undeleted], [true, false, []], label);
    // The files from before, with their permit.
    of.db.close();
    for (const [path, bytes] of copies) fs.writeFileSync(path, bytes);
    of.open();
    assert.deepEqual(await of.restart(), no("revoked"), label);
    closed(of, label);
  }
});

test("starting over deletes the access secret of the highest epoch, also where a lower one was written", async t => {
  const of = await ready(t);
  await of.state.revoke().store;
  assert.deepEqual(await of.state.letBackIn(both), ok);
  const { epoch } = of.state;
  assert.ok(epoch > 1 && of.vault.has(names.access(epoch)));
  edit(of, "mode='revoked', epoch=1");
  await of.restart();
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  assert.deepEqual(of.entries("remote.access"), [names.access(of.state.epoch)]);
  assert.ok(of.state.epoch > epoch);
});

test("starting over from access that is on asks the store once for each old entry", async t => {
  const of = await ready(t);
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  assert.deepEqual(of.calls.filter(call => call.startsWith("delete")).sort(),
    [names.access(1), names.key(1), names.room(1), ...both.map(names.pin)].map(name => "delete " + name).sort());
});

test("starting over deletes the keys of both numbers in an edited database", async t => {
  for (const change of ["keySet=0", "page=NULL, keySet=0", "page=NULL, lastKeySet=3"]) {
    const of = await ready(t);
    if (change.endsWith("3")) for (const name of [names.key(3), names.room(3)]) of.vault.set(name, "ab".repeat(32));
    edit(of, change);
    await of.restart();
    assert.deepEqual(await of.state.startOver(change.startsWith("page") ? moved : undefined), ok, change);
    await of.idle();
    const set = Number(of.self().keySet);
    assert.deepEqual([of.entries("remote.key"), of.entries("remote.room"), of.state.undeleted], [[names.key(set)], [names.room(set)], []], change);
  }
});

test("starting over without a store changes nothing", async t => {
  for (const [change, given] of [["mode='on'", undefined], ["keySet=0", undefined], ["page=NULL", moved], ["epoch='x'", undefined], ["page=NULL, epoch='x'", moved]] as const) {
    const of = await ready(t);
    edit(of, change);
    of.hasStore = false;
    await of.restart();
    const all = () => [of.dump(), [...of.vault], of.hasPermit(), of.state.mode, of.state.damaged, of.rows(), of.calls.length], before = all();
    assert.deepEqual(await of.state.startOver(given), no("no_store"), change);
    await of.idle();
    assert.deepEqual(all(), before, change);
    // What is wrong with the addresses is said first.
    assert.deepEqual(await of.state.startOver({ ...moved, page: "http://new.example.com" }), no(given ? "address" : "not_now"), change);
    of.hasStore = true;
    assert.deepEqual(await of.state.startOver(given), ok, change);
  }
});

test("after a revoke over damaged numbers and starting over, trying again is done", async t => {
  for (const mode of ["off", "revoked"] as const) {
    const of = await ready(t);
    edit(of, "epoch='x'");
    await of.restart();
    // Over damage nothing is ever told as saved.
    assert.equal((mode === "off" ? of.state.turnOff() : of.state.revoke()).database, false, mode);
    await of.idle();
    assert.deepEqual([await of.state.deleteOld(), of.state.unsaved], [no("damaged"), true], mode);
    // One that is not written has settled nothing.
    of.failing.add("database");
    assert.deepEqual(await of.state.startOver(), no("database"), mode);
    await of.idle();
    assert.deepEqual([await of.state.deleteOld(), of.state.unsaved], [no("damaged"), true], mode);
    of.failing.clear();
    assert.deepEqual(await of.state.startOver(), ok, mode);
    await of.idle();
    assert.deepEqual([await of.state.deleteOld(), of.state.unsaved, of.state.undeleted], [ok, false, []], mode);
  }
});

test("starting over from damaged numbers with a clock that is wrong or was set back gives no old name again", async t => {
  const of = await ready(t);
  edit(of, "revision='x'");
  await of.restart();
  const before = of.dump(), { now } = of.clock;
  for (const wrong of [NaN, 0, -1, 1.5, Infinity, 2 ** 47]) {
    of.clock.now = wrong;
    assert.deepEqual(await of.state.startOver(), no("not_now"), String(wrong));
    assert.equal(of.dump(), before);
  }
  of.clock.now = now;
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  const first = of.entries();
  of.clock.now = now - 40 * 24 * 60 * minute;
  edit(of, "revision='x'");
  await of.restart();
  assert.deepEqual(await of.state.startOver(), ok);
  await of.idle();
  assert.equal(of.entries().length, 3);
  assert.deepEqual(of.entries().filter(name => first.includes(name)), []);
  assert.ok(Number(of.self().lastEpoch) > now + 1);
});

test("starting over from damaged numbers fails as a whole or not at all, and a crash leaves no way in", async t => {
  for (const place of ["database", "store", "folder"] as Place[]) {
    const of = await ready(t);
    edit(of, "lastEpoch=0");
    await of.restart();
    const before = of.dump();
    of.failing.add(place);
    assert.deepEqual(await of.state.startOver(), no(place === "store" ? "store_locked" : "database"), place);
    closed(of);
    if (place === "database") assert.equal(of.dump(), before);
    assert.equal(of.hasPermit(), false);
    of.failing.clear();
    assert.deepEqual(await of.state.startOver(), ok, place);
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size, of.entries("remote").length], [false, 0, 3], place);
  }
  const whole = await ready(t);
  edit(whole, "lastEpoch=0");
  await whole.restart();
  whole.steps.count = 0;
  await whole.state.startOver();
  await whole.idle();
  const { count } = whole.steps;
  assert.ok(count > 10);
  for (let crashAt = 1; crashAt <= count; crashAt++) {
    const of = await ready(t);
    edit(of, "lastEpoch=0");
    await of.restart();
    Object.assign(of.steps, { count: 0, crashAt });
    await of.state.startOver();
    await of.idle();
    await of.restart();
    closed(of, `step ${crashAt}`);
    if (of.state.mode !== "off" || of.self().keySet === 0 || of.rows()[id(1)] !== "removed") assert.deepEqual(await of.state.startOver(), ok, `step ${crashAt}`);
    await of.idle();
    assert.deepEqual(await of.state.turnOn(), ok, `step ${crashAt}`);
    await of.idle();
    assert.deepEqual([of.inside(), of.entries().length, of.self().leftovers], [[], 3, ""], `step ${crashAt}`);
    of.db.close();
  }
});

test("starting over is not told as done when its second write is not sure to last", async t => {
  const of = await ready(t);
  let syncs = 0;
  const real = Permit.prototype.syncCommit;
  t.mock.method(Permit.prototype, "syncCommit", function (this: Permit) { return ++syncs !== 2 && real.call(this); });
  of.failing.add("store");
  assert.deepEqual(await of.state.startOver(), no("database"));
  assert.equal(of.state.unsaved, true);
  assert.equal(of.self().keySet, 0);
  // Not at the second try either while the folder still cannot be synced.
  of.failing.add("folder");
  assert.deepEqual(await of.state.startOver(), no("database"));
  of.failing.clear();
  assert.deepEqual(await of.state.startOver(), ok);
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.timers.size, of.rows()], [false, 0, { [id(1)]: "removed", [id(2)]: "removed" }]);
});

test("a time that is none keeps no removal and no end from being read again", async t => {
  for (const wrong of [NaN, 1.5, -1, Infinity, 2 ** 48 + 1]) {
    const of = await ready(t);
    const { now } = of.clock;
    of.clock.now = wrong;
    assert.equal((await of.state.remove(id(1)) as Removed).database, true, String(wrong));
    assert.equal(of.state.revoke().database, true, String(wrong));
    of.clock.now = now;
    assert.deepEqual(await of.restart(), ok, String(wrong));
    const { removedAt } = of.state.browser(id(1))!;
    assert.ok(Number.isSafeInteger(removedAt) && removedAt! > 0);
    assert.ok(of.state.log().every(({ at }) => Number.isSafeInteger(at) && at > 0));
    assert.deepEqual(await of.state.letBackIn([id(2)]), ok);
  }
});

test("a changed page address takes the permit and every browser, and the service keeps its keys", async t => {
  for (const mode of ["on", "off", "revoked"] as const) {
    const of = await ready(t, 2, true, { password: right });
    await inMode(of, mode);
    const old = fs.readFileSync(file(of)), epoch = of.state.epoch + 1, keys = of.entries("remote.key").concat(of.entries("remote.room"));
    of.lost.length = 0;
    assert.deepEqual(of.state.changeAddresses(moved), ok, mode);
    // In this turn.
    closed(of, mode);
    assert.deepEqual([of.hasPermit(), of.rows()], [false, { [id(1)]: "removed", [id(2)]: "removed" }], mode);
    assert.deepEqual(of.lost.sort(), mode === "on" ? both : [], mode);
    const row = of.self();
    assert.deepEqual([row.mode, row.epoch, row.page, row.relayAddress, row.way], ["revoked", epoch, moved.page, moved.relayAddress, moved.way], mode);
    await of.idle();
    assert.deepEqual(of.entries("remote.access"), [], mode);
    assert.deepEqual([of.entries("browser"), of.entries("remote.key").concat(of.entries("remote.room")), of.state.hasPassword], [[], keys, true], mode);
    assert.equal(of.state.party?.id, "new.example.com");
    // Access is opened by the same act as before, for nobody.
    assert.deepEqual(await of.state.turnOn(), no("not_now"));
    assert.deepEqual(await openAll(of), ok, mode);
    assert.deepEqual([of.state.open, of.inside()], [true, []], mode);
    assert.deepEqual(await of.restart(), ok);
    // The old database brings nobody back, and does not open access at the old address.
    await powerCut(of, old);
    assert.deepEqual([of.state.open, of.self().page], [false, addresses.page], mode);
    if (mode === "off") assert.deepEqual(await of.state.turnOn(), no("revoked"));
    closed(of, mode);
    of.db.close();
  }
});

test("a row from before a changed page address is not let in, also with its pin", async t => {
  const of = await ready(t, 1);
  const rows = of.db.prepare("SELECT * FROM dash_remote_browsers").all()[0]!, pin = of.vault.get(names.pin(id(1)))!;
  const back = () => {
    of.db.exec("DELETE FROM dash_remote_browsers");
    of.db.prepare(`INSERT INTO dash_remote_browsers VALUES(${Object.keys(rows).map(() => "?").join(",")})`).run(...Object.values(rows));
    of.vault.set(names.pin(id(1)), pin);
  };
  assert.deepEqual(of.state.changeAddresses(moved), ok);
  await of.idle();
  back();
  await of.restart();
  assert.deepEqual(await of.state.letBackIn([]), ok);
  assert.deepEqual([of.inside(), of.rows()], [[], { [id(1)]: "suspended" }]);
  // Both ways back look at the second seal themselves.
  assert.deepEqual(await of.state.letBackOne(id(1)), no("altered", id(1)));
  await of.state.revoke().store;
  assert.deepEqual(await of.state.letBackIn([id(1)]), no("altered", id(1)));
  closed(of);
});

test("an address that no passkey can belong to is refused at both places, and nothing changes", async t => {
  const wrong = ["http://agents.example.com", "https://agents.example.com/", "https://agents.example.com/path", "https://agents.example.com?q", "https://agents.example.com#f",
    "https://user@agents.example.com", "https://192.0.2.7", "https://[2001:db8::1]", "https://localhost", "http://localhost:4180", "agents.example.com", ""];
  const of = await ready(t), before = of.dump();
  const none = world(t);
  none.open();
  for (const page of wrong) {
    assert.deepEqual(of.state.changeAddresses({ ...addresses, page }), no("address"), page);
    assert.deepEqual(await none.state.setUp({ ...addresses, page }), no("address"), page);
  }
  assert.deepEqual([of.dump(), of.inside(), none.vault.size], [before, both, 0]);
  // A port is no other form, and the same address again ends nothing.
  const ticket = of.state.guard.ticket();
  assert.deepEqual(of.state.changeAddresses({ ...addresses }), ok);
  assert.deepEqual([of.dump(), of.inside(), ticket.holds()], [before, both, true]);
  assert.deepEqual(of.state.changeAddresses({ ...addresses, page: "https://agents.example.com:8443" }), ok);
  assert.deepEqual(none.state.changeAddresses(moved), no("not_set_up"));
  // Another way to the relay is another address too.
  const relay = await ready(t);
  assert.deepEqual(relay.state.changeAddresses({ ...addresses, relayAddress: "wss://relay.example.com" }), ok);
  assert.deepEqual(relay.inside(), []);
  assert.deepEqual(await relay.state.setUp(moved), no("not_now"), "not by the first set-up");
});

test("a changed address that is not stored has done nothing but revoke", async t => {
  for (const [at, place] of [[1, "database"], [2, "database"], [1, "folder"], [2, "folder"]] as const) {
    const of = await ready(t), label = `${place} ${at}`;
    of.failing.add("store");
    let count = 0;
    const real = Permit.prototype.syncCommit;
    if (place === "folder") t.mock.method(Permit.prototype, "syncCommit", function (this: Permit) { return ++count !== at && real.call(this); });
    else {
      const exec = of.db.exec.bind(of.db), proto = Object.getPrototypeOf(of.db) as { exec: typeof exec }, plain = proto.exec;
      t.mock.method(proto, "exec", function (this: typeof of.db, sql: string) {
        if (sql.startsWith("BEGIN") && ++count === at) throw Error("Simulated failure");
        plain.call(this, sql);
      });
    }
    assert.deepEqual(of.state.changeAddresses(moved), no("database"), label);
    t.mock.restoreAll();
    closed(of, label);
    assert.equal(of.hasPermit(), false, label);
    const changed = place === "folder" && at === 2;
    assert.equal(of.self().page, changed ? moved.page : addresses.page, label);
    assert.deepEqual(of.rows(), changed ? { [id(1)]: "removed", [id(2)]: "removed" } : { [id(1)]: "suspended", [id(2)]: "suspended" }, label);
    // The browsers of a change that may be undone are shown as not saved.
    if (changed) {
      assert.equal(of.state.unsaved, true);
      of.failing.add("folder");
      assert.deepEqual(of.state.changeAddresses(moved), no("database"), "nor is the same address told as done");
    }
    of.failing.clear();
    assert.deepEqual(of.state.changeAddresses(moved), ok, label);
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size, of.self().page], [false, 0, moved.page], label);
  }
  const damaged_ = await ready(t);
  damaged_.db.exec(`UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  await damaged_.restart();
  assert.deepEqual(damaged_.state.changeAddresses(moved), no("damaged"));
  await damaged_.state.stop();
  assert.deepEqual(damaged_.state.changeAddresses(moved), no("stopped"));
});

test("place 5: a changed page address wins over everything that was under way", async t => {
  type Under = [string, Mode, "store" | "hash", (state: RemoteState) => Promise<unknown>];
  const wanted = { name: "New phone", key: "ab".repeat(32), provenAt: 1, replaces: null,
    passkey: { id: "other", user: "u", key: "k", algorithm: -7, counter: 0, eligible: true, backedUp: false } };
  const under: Under[] = [
    ["on", "off", "store", state => state.turnOn()], ["a return", "revoked", "store", state => state.letBackIn(both)],
    ["a new browser", "on", "store", state => state.enrol(state.newBrowser(), wanted, () => true)],
    ["one that takes a place", "on", "store", state => state.enrol(state.newBrowser(), { ...wanted, replaces: id(1) }, () => true)],
    ["a new password", "on", "hash", state => state.setPassword(right + " again")], ["its entry", "on", "store", state => state.setPassword(right + " again")],
    ["a password", "on", "hash", state => state.provePassword(id(2), right, () => true)], ["new keys", "on", "store", state => state.startOver()]
  ];
  let waits = 0;
  for (const [name, mode, kind, run] of under) for (let at = 1; at <= 6; at++) {
    const of = await ready(t, 2, true, { password: right, tries: 0 });
    await inMode(of, mode);
    const wait = kind === "store" ? of.hold(at) : of.holdHash(at), label = `${name}, wait ${at}`;
    let over = false;
    const result = run(of.state).finally(() => { over = true; });
    await Promise.race([wait.arrived, result]);
    // A deletion after the last write is no wait of it any more.
    for (let i = 0; i < 3; i++) await new Promise(go => setImmediate(go));
    if (over) { wait.release(); of.db.close(); break; }
    const settled = of.state.changeAddresses(moved);
    // While new keys are being made nothing is set up, so there is no address to change.
    if (name === "new keys" && !settled.ok) { wait.release(); await result; of.db.close(); continue; }
    assert.deepEqual(settled, ok, label);
    wait.release();
    assert.equal((await result as { ok: boolean }).ok, false, label);
    waits++;
    await of.idle();
    closed(of, label);
    assert.deepEqual([of.self().page, of.self().mode, of.entries("browser")], [moved.page, "revoked", []], label);
    assert.ok(Object.values(of.rows()).every(state => state === "removed"), label);
    assert.equal(of.entries("remote.access").length, 0, label);
    assert.deepEqual([of.entries("remote.pass").length, of.self().leftovers], [1, ""], label);
    of.db.close();
  }
  assert.ok(waits >= 16, String(waits));
});

test("an address that is missing beside the keys can be given again", async t => {
  const of = await ready(t);
  edit(of, "page=NULL");
  await of.restart();
  assert.deepEqual(of.state.changeAddresses(moved), ok);
  assert.deepEqual(await openAll(of), ok);
  assert.deepEqual([of.state.open, of.inside()], [true, []]);
});

// The four that the security review found, each with a store that does not answer.
const rowsOf = (of: World) => of.db.prepare("SELECT * FROM dash_remote_browsers").all();
function putBack(of: World, rows: ReturnType<typeof rowsOf>) {
  of.db.exec("DELETE FROM dash_remote_browsers");
  for (const row of rows) of.db.prepare(`INSERT INTO dash_remote_browsers VALUES(${Object.keys(row).map(() => "?").join(",")})`).run(...Object.values(row));
}

test("a first revoke reads what is stored too, and says saved only of that", async t => {
  for (const mode of ["off", "revoked"] as const) for (const database of [true, false]) {
    const of = await ready(t), label = `edited to ${mode}, ${database ? "" : "no "}database`;
    of.failing.add("store");
    if (!database) of.failing.add("database");
    edit(of, `mode='${mode}'`);
    const ended = of.state.revoke();
    closed(of, label);
    // A destroyed permit tells the next start nothing when the mode is not "on".
    assert.deepEqual([ended.permit, ended.database, await ended.store], [false, database, false], label);
    assert.equal(of.state.unsaved, !ended.database, label);
    if (!database) { of.failing.delete("database"); await of.pass(); }
    assert.deepEqual([of.self().mode, of.rows()], ["revoked", { [id(1)]: "suspended", [id(2)]: "suspended" }], label);
    await of.restart();
    assert.deepEqual(await of.state.turnOn(), no("not_now"), label);
    closed(of, label);
    // An end that somebody wrote is one for memory too, and the return works from it.
    assert.deepEqual(await of.state.letBackIn(both), ok, label);
    of.db.close();
  }
});

test("a first revoke over an end that somebody wrote deletes the secret of the running epoch, and says so", async t => {
  const of = await ready(t);
  edit(of, "mode='revoked'");
  assert.equal(await of.state.revoke().store, true);
  assert.deepEqual(of.entries("remote.access"), []);
});

test("a revoke over an older database deletes the secret of both epochs", async t => {
  const of = await ready(t);
  const old = of.dump();
  await of.state.revoke().store;
  assert.deepEqual(await of.state.letBackIn(both), ok);
  const own = names.access(of.state.epoch);
  edit(of, "mode='off', epoch=1, lastEpoch=1, revision=2");
  of.vault.set(names.access(1), "ab".repeat(32));
  assert.notEqual(of.dump(), old);
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, await ended.store], [false, true, true]);
  await of.idle();
  assert.deepEqual([of.entries("remote.access"), of.self().leftovers, of.vault.has(own)], [[], "", false]);
  assert.ok(Number(of.self().epoch) > 3);
});

test("a revoke when the stored mode cannot be read counts what was known", async t => {
  const of = await ready(t);
  t.mock.method(RemoteRecords.prototype, "look", () => null);
  of.failing.add("database").add("store");
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, of.state.unsaved], [true, false, false]);
  t.mock.restoreAll();
  assert.deepEqual(await of.restart(), no("revoked"));
  // An end that was stored and cannot be read again: nobody knows which secret a restart would
  // read. The one that is known goes, and it does not count.
  const other = await ready(t);
  other.failing.add("permit").add("folder").add("store");
  await other.state.revoke().store;
  t.mock.method(RemoteRecords.prototype, "look", () => null);
  other.failing.add("database").delete("store");
  const second = other.state.revoke();
  assert.deepEqual([second.permit, second.database, await second.store, other.state.unsaved], [false, false, false, true]);
  await other.idle();
  assert.deepEqual(other.entries("remote.access"), []);
  t.mock.restoreAll();
});

test("a revoke while the address or the key set is missing ends access all the same", async t => {
  for (const change of ["page=NULL", "keySet=0"]) for (const from of ["off", "on"] as const) {
    const of = await ready(t, 2, from === "on"), label = `${change}, ${from}`;
    edit(of, change);
    assert.deepEqual(await of.restart(), no("not_set_up"), label);
    of.failing.add("store");
    const ended = of.state.revoke();
    assert.deepEqual([ended.database, of.self().mode, of.self().epoch], [true, "revoked", 2], label);
    await of.idle();
    assert.equal(of.self().leftovers, names.access(1), label);
    edit(of, `page='${addresses.page}', keySet=1`);
    await of.restart();
    assert.deepEqual(await of.state.turnOn(), no("not_now"), label);
    closed(of, label);
    assert.deepEqual(of.entries("remote.access"), [], label);
    of.db.close();
  }
  // Nothing was ever set up, so there is nothing to end, and nothing is written.
  const none = world(t);
  none.open();
  const before = none.dump();
  assert.deepEqual([none.state.revoke().database, none.dump() === before], [true, true]);
});

test("a removed browser whose secret is still there is not let in with its old row", async t => {
  const of = await ready(t), rows = rowsOf(of);
  of.failing.add("store");
  const gone = await of.state.remove(id(1)) as Removed;
  assert.deepEqual([gone.saved, gone.store], [true, false]);
  // At a start, which reads before it deletes.
  putBack(of, rows);
  of.abandon();
  of.failing.clear();
  of.open();
  assert.deepEqual(await of.state.start(), ok);
  assert.deepEqual([of.inside(), of.rows()[id(1)]], [[id(2)], "suspended"]);
  await of.idle();
  assert.deepEqual([of.inside(), of.vault.has(names.pin(id(1)))], [[id(2)], false]);
  // By the two returns, when the store answers only after the start.
  for (const way of ["letBackIn", "letBackOne"] as const) {
    const next = await ready(t), old = rowsOf(next);
    next.failing.add("store");
    await next.state.remove(id(1));
    if (way === "letBackIn") await next.state.revoke().store;
    putBack(next, old);
    next.db.exec("UPDATE dash_remote_browsers SET state='suspended'" + (way === "letBackOne" ? ` WHERE id='${id(1)}'` : ""));
    next.abandon();
    // The start leaves the note, because the first deletion fails.
    next.failing.clear();
    if (way === "letBackIn") next.failing.add("store");
    next.open();
    await next.state.start();
    if (way === "letBackIn") await next.idle();
    next.failing.clear();
    assert.ok(next.vault.has(names.pin(id(1))), way);
    assert.deepEqual(await (way === "letBackIn" ? next.state.letBackIn([id(1)]) : next.state.letBackOne(id(1))), no("no_pin", id(1)), way);
    assert.deepEqual(next.inside(), way === "letBackIn" ? [] : [id(2)], way);
  }
  // The same after the address was changed and changed back.
  const moving = await ready(t), old = rowsOf(moving);
  moving.failing.add("store");
  assert.deepEqual([moving.state.changeAddresses(moved), moving.state.changeAddresses({ ...addresses })], [ok, ok]);
  await moving.idle();
  putBack(moving, old);
  moving.db.exec("UPDATE dash_remote_browsers SET state='suspended'");
  moving.abandon();
  moving.open();
  await moving.state.start();
  moving.failing.clear();
  assert.deepEqual(await moving.state.letBackIn(both), no("no_pin", id(1)));
  closed(moving);
});

test("an access secret and an old password that are noted for deletion count as gone too", async t => {
  const of = await ready(t, 2, true, { password: right });
  of.failing.add("store");
  await of.state.revoke().store;
  // Everything but the note is as before the revoke.
  edit(of, "mode='off', epoch=1");
  of.abandon();
  of.failing.clear();
  of.open();
  assert.ok(of.vault.has(names.access(1)));
  assert.deepEqual(await of.state.turnOn(), no("revoked"));
  closed(of);
  const other = await ready(t, 2, true, { password: right }), row = other.self();
  const wait = other.hold(2), setting = other.state.setPassword(right + " again");
  await wait.arrived;
  wait.release(true);
  assert.deepEqual(await setting, ok);
  await other.idle();
  assert.ok(other.vault.has(names.pass(1)));
  other.db.prepare("UPDATE dash_remote_self SET passwordNumber=?, passwordSalt=?, passwordCheck=?").run(row.passwordNumber as number, row.passwordSalt as string, row.passwordCheck as string);
  other.abandon();
  other.open();
  assert.deepEqual(await other.state.start(), ok);
  assert.equal(other.state.passwordWorks, false);
});

test("a second end keeps the secret that is not deleted yet, and tries it at once", async t => {
  const of = await ready(t), before = fs.readFileSync(file(of));
  of.failing.add("permit").add("folder").add("store");
  const failed = of.state.revoke();
  assert.deepEqual([failed.permit, failed.database, await failed.store, of.state.unsaved], [false, false, false, true]);
  of.failing.delete("store");
  const ended = of.state.revoke();
  assert.deepEqual([await ended.store, of.state.unsaved, of.entries("remote.access")], [true, false, []]);
  // A third one does not forget that it is gone.
  of.failing.add("store");
  assert.deepEqual([await of.state.revoke().store, of.state.unsaved], [true, false]);
  // The power cut brings back "on" and the permit is still there.
  assert.equal(of.hasPermit(), true);
  assert.deepEqual(await powerCut(of, before), no("revoked"));
  closed(of);
  // And each minute, when the second one could not either.
  const later = await ready(t);
  later.failing.add("permit").add("folder").add("store");
  await later.state.revoke().store;
  await later.state.revoke().store;
  later.failing.delete("store");
  await later.pass();
  assert.deepEqual([later.state.unsaved, later.entries("remote.access")], [false, []]);
});

test("a sign-out and a password whose folder was not synced are told and repeated", async t => {
  const acts: [string, (state: RemoteState) => unknown][] = [["sign-out", state => state.signOut(id(1))],
    ["a new password", state => state.setPassword(right + " again")], ["no password", state => state.removePassword()]];
  for (const [label, act] of acts) {
    const of = await ready(t, 2, true, { password: right });
    of.failing.add("folder");
    await act(of.state);
    await of.idle();
    assert.deepEqual([of.state.unsaved, of.timers.size, of.hasPermit()], [true, 1, true], label);
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size], [true, 1], label);
    of.failing.clear();
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size, of.hasPermit(), of.state.open], [false, 0, true, true], label);
    // A stop leaves no timer that would run after it.
    of.failing.add("folder");
    await act(of.state);
    if (label === "no password") continue;
    const stopping = of.state.stop();
    await of.pass(3_000);
    await stopping;
    assert.equal(of.timers.size, 0, label);
  }
});

test("a program that starts again does not call an end stored that a power cut could undo", async t => {
  const of = await ready(t, 2, false), before = fs.readFileSync(file(of));
  of.failing.add("folder").add("store");
  const first = of.state.revoke();
  assert.deepEqual([first.database, await first.store, of.state.unsaved], [false, false, true]);
  of.abandon();
  of.open();
  await of.state.start();
  assert.equal(of.state.unsaved, true);
  assert.deepEqual([of.state.revoke().database, of.state.unsaved, of.timers.size], [false, true, 1]);
  of.failing.delete("folder");
  assert.deepEqual([of.state.revoke().database, of.state.unsaved, of.timers.size], [true, false, 0]);
  // This is what the answer was about.
  await powerCut(of, before);
  assert.equal(of.state.mode, "off");
  // Over damaged rows the repeat writes nothing.
  const damaged_ = await ready(t);
  damaged_.db.exec(`UPDATE dash_remote_browsers SET tries=-1 WHERE id='${id(1)}'`);
  damaged_.abandon();
  damaged_.failing.add("folder");
  damaged_.open();
  const dump = damaged_.dump();
  await damaged_.pass();
  damaged_.failing.clear();
  await damaged_.pass();
  assert.deepEqual([damaged_.state.unsaved, damaged_.dump() === dump, damaged_.timers.size], [false, true, 0]);
  assert.deepEqual(await damaged_.state.start(), no("damaged"));
  // A first start of a computer without remote access has nothing that could be lost.
  const none = world(t);
  none.failing.add("folder");
  none.open();
  assert.deepEqual([none.state.unsaved, none.timers.size, none.trace], [false, 0, []]);
});

test("a return suspends every browser that was not chosen, also one whose row was edited to active", async t => {
  const of = await ready(t, 3);
  await of.state.revoke().store;
  of.db.exec(`UPDATE dash_remote_browsers SET state='active' WHERE id='${id(2)}'`);
  await of.restart();
  assert.deepEqual(await of.state.letBackIn([id(1)]), ok);
  assert.deepEqual([of.inside(), of.rows()], [[id(1)], { [id(1)]: "active", [id(2)]: "suspended", [id(3)]: "suspended" }]);
  assert.deepEqual([of.state.browser(id(2))!.seal, of.state.browser(id(2))!.provenAt], ["", 0]);
  assert.deepEqual(await of.state.letBackOne(id(2)), ok);
});

test("a second end over an edited one can be written, and so can the return after it", async t => {
  for (const epoch of [2, 7]) {
    const of = await ready(t), label = `epoch ${epoch}`;
    await of.state.revoke().store;
    edit(of, `mode='revoked', epoch=${epoch}, lastEpoch=${epoch}`);
    assert.equal(of.state.revoke().database, true, label);
    closed(of, label);
    assert.deepEqual(await of.state.letBackIn(both), ok, label);
    assert.deepEqual([of.inside(), await of.restart()], [both, ok], label);
  }
});

// What the check of the first fixes found.
test("an epoch of 0 beside anything that was set up is damaged, and a revoke there is never told as saved", async t => {
  // Each one alone is enough. The last two leave only a password and only the browsers.
  const only = ["", ", page=NULL, passwordNumber=NULL", ", keySet=0, passwordNumber=NULL", ", page=NULL, keySet=0", ", page=NULL, keySet=0, passwordNumber=NULL"];
  for (const [index, rest] of only.entries()) for (const works of [true, false]) {
    const of = await ready(t, 2, true, { password: right }), row = of.self(), label = `${rest || "all"}, ${works ? "" : "no "}store`;
    of.state.turnOff();
    if (index > 0 && index < 4) of.db.exec("DELETE FROM dash_remote_browsers");
    edit(of, "mode='off', epoch=0" + rest);
    assert.deepEqual(await of.restart(), no("damaged"), label);
    if (!works) of.failing.add("store");
    const dump = of.dump(), ended = of.state.revoke();
    closed(of, label);
    assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true], label);
    await of.idle();
    // The highest epoch still names the real secret. It goes, although nothing can be stored.
    assert.deepEqual([of.entries("remote.access"), of.dump() === dump], [works ? [] : [names.access(1)], true], label);
    if (!works) {
      of.failing.clear();
      await of.pass();
      assert.deepEqual([of.entries("remote.access"), of.state.unsaved], [[], true], label);
    }
    // The number and the rest are put back.
    of.db.prepare("UPDATE dash_remote_self SET epoch=1, page=?, keySet=1, passwordNumber=?").run(row.page as string, row.passwordNumber as number);
    await of.restart();
    assert.deepEqual(await of.state.turnOn(), no("revoked"), label);
    closed(of, label);
    of.db.close();
  }
});

test("a revoke over damaged numbers that say there was an end already is not told as saved", async t => {
  const of = await ready(t);
  edit(of, "mode='revoked', epoch=0");
  assert.deepEqual(await of.restart(), no("damaged"));
  // A second one makes no more names than the first.
  for (const _ of [1, 2]) {
    const ended = of.state.revoke();
    assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true]);
  }
  await of.idle();
  assert.deepEqual([of.entries("remote.access"), of.calls.filter(call => call.includes("access"))], [[], ["delete " + names.access(1)]]);
  // "Start over" is the way out.
  assert.deepEqual(await of.state.startOver(), ok);
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.timers.size, of.self().leftovers, await of.state.turnOn()], [false, 0, "", ok]);
});

test("an epoch of 0 under a running program ends in full and is told as it is", async t => {
  for (const works of [true, false]) {
    const of = await ready(t);
    edit(of, "mode='off', epoch=0");
    of.failing.add("permit");
    if (!works) of.failing.add("store");
    const ended = of.state.revoke();
    closed(of);
    // The numbers of before say nothing about what stands there now.
    assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true]);
    of.failing.clear();
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.hasPermit(), of.entries("remote.access")], [true, false, []]);
    // The number is put back, with "off", so that the missing permit says nothing.
    edit(of, "epoch=1");
    await of.restart();
    assert.deepEqual(await of.state.turnOn(), no("revoked"));
    closed(of);
  }
});

test("a revoke over damaged numbers with the mode on is not told as saved by its permit", async t => {
  for (const change of ["epoch=0", "revision='x'", "lastEpoch=0"]) for (const works of [true, false]) {
    const of = await ready(t), label = `${change}, ${works ? "" : "no "}store`;
    edit(of, change);
    assert.deepEqual(await of.restart(), no("damaged"), label);
    assert.deepEqual([of.self().mode, of.hasPermit()], ["on", true], label);
    if (!works) of.failing.add("store");
    const ended = of.state.revoke();
    closed(of, label);
    // The permit is gone, and that holds. It is only not told as if anything were sure here.
    assert.deepEqual([of.hasPermit(), ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, false, true], label);
    await of.pass();
    assert.equal(of.state.unsaved, true, label);
    of.db.close();
  }
});

test("the store is not asked each minute while the permit holds the end", async t => {
  const of = await ready(t);
  of.failing.add("database").add("store");
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [true, false, false, false]);
  const once = ["delete " + names.access(1)];
  assert.deepEqual(of.calls, once);
  for (let minutes = 0; minutes < 3; minutes++) await of.pass();
  assert.deepEqual([of.calls, of.timers.size], [once, 1], "only the database is tried again");
  of.failing.delete("database");
  await of.pass();
  assert.deepEqual([of.calls, of.timers.size, of.self().leftovers], [once, 0, names.access(1)], "the next start finds the note");
});

test("a first set-up that failed leaves an epoch of 0, and that is sound", async t => {
  const of = world(t);
  of.failing.add("store");
  assert.deepEqual(await of.open().setUp(addresses), no("store_locked"));
  assert.deepEqual([of.self().epoch, of.self().lastEpoch], [0, 1]);
  assert.deepEqual(await of.restart(), no("not_set_up"));
  assert.equal(of.state.revoke().database, true);
  assert.deepEqual(await of.state.setUp(addresses), ok);
});

test("access that opens does not forget a removal that the database refused", async t => {
  for (const again of [true, false]) {
    const of = await ready(t);
    of.abandon();
    of.failing.add("folder").add("store");
    of.open();
    assert.deepEqual(await of.state.start(), no("store_locked"));
    of.failing.add("database").add("permit");
    const gone = await of.state.remove(id(1)) as Removed;
    assert.deepEqual([gone.saved, gone.database, gone.store, gone.permit, of.state.unsaved], [false, false, false, "failed", true]);
    of.failing.clear();
    if (!again) of.failing.add("database");
    // "Try again" opens access.
    assert.deepEqual(await of.state.start(), ok);
    assert.deepEqual(of.inside(), [id(2)]);
    if (again) {
      // In this turn, before any repeat and before the store has deleted anything.
      assert.deepEqual([of.state.unsaved, of.timers.size, of.db.prepare("SELECT state FROM dash_remote_browsers WHERE id=?").get(id(1))!.state], [false, 0, "removed"]);
    } else {
      assert.equal(of.timers.size, 1, "it is still owed");
      of.failing.clear();
      await of.pass();
    }
    await of.restart();
    assert.ok(!of.inside().includes(id(1)));
    assert.equal(of.rows()[id(1)], "removed");
  }
});

test("an end over an older database owes both secrets until the store has confirmed each", async t => {
  for (const fails of [1, 2]) {
    const of = await ready(t);
    await of.state.revoke().store;
    assert.deepEqual(await of.state.letBackIn(both), ok);
    // The secret of the first epoch is there again.
    await of.idle();
    of.vault.set(names.access(1), "ab".repeat(32));
    const own = of.state.epoch, today = of.self(), rows = rowsOf(of);
    edit(of, "mode='off', epoch=1, lastEpoch=1, revision=2");
    of.failing.add("permit").add("database");
    // One of the two deletions fails.
    const wait = of.hold(fails), ended = of.state.revoke();
    await wait.arrived;
    wait.release(true);
    assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true], String(fails));
    await of.idle();
    assert.equal(of.entries("remote.access").length, 1);
    // Only the one that is left is tried again.
    const left = of.entries("remote.access")[0]!;
    of.calls.length = 0;
    await of.pass();
    assert.deepEqual([of.calls, of.entries("remote.access"), of.state.unsaved], [["delete " + left], [], false], String(fails));
    of.calls.length = 0;
    await of.pass();
    assert.deepEqual(of.calls, [], "nothing is owed any more");
    // Today's file is put back.
    of.db.prepare("UPDATE dash_remote_self SET mode='on', epoch=?, lastEpoch=?, revision=?").run(own, today.lastEpoch as number, today.revision as number);
    putBack(of, rows);
    assert.deepEqual(await of.restart(), no("revoked"));
    closed(of);
    of.db.close();
  }
});

test("a second end that cannot read the database keeps what the first one owes, and tries it each minute", async t => {
  const of = await ready(t), before = fs.readFileSync(file(of));
  of.failing.add("permit").add("folder").add("store");
  await of.state.revoke().store;
  t.mock.method(RemoteRecords.prototype, "look", () => null);
  of.failing.add("database");
  const ended = of.state.revoke();
  assert.deepEqual([ended.permit, ended.database, await ended.store, of.state.unsaved], [false, false, false, true]);
  of.failing.delete("store");
  of.calls.length = 0;
  await of.pass();
  assert.deepEqual([of.calls, of.entries("remote.access")], [["delete " + names.access(1)], []]);
  // It is gone, but nobody knows whether a restart would read another one.
  assert.equal(of.state.unsaved, true);
  await of.pass();
  assert.equal(of.calls.length, 1);
  t.mock.restoreAll();
  assert.deepEqual(await powerCut(of, before), no("revoked"));
  closed(of);
});

test("a key of the service that is noted for deletion counts as gone, at a start and at a return", async t => {
  for (const kind of ["key", "room"] as const) {
    const of = await ready(t);
    edit(of, `leftovers='${names[kind](1)}'`);
    of.abandon();
    of.open();
    assert.deepEqual(await of.state.start(), no("damaged"), kind);
    closed(of, kind);
    assert.ok(!of.calls.includes("get " + names[kind](1)), "it is not even read");
    // The revoke deletes only its own secret, so the entry and its note are still there.
    await of.state.revoke().store;
    assert.ok(of.vault.has(names[kind](1)));
    assert.deepEqual(await of.state.letBackIn(both), no("damaged"), kind);
    closed(of, kind);
  }
});

test("a text or a blob in a number that may be missing makes the row a damaged one", async t => {
  for (const field of ["connectedAt", "usedAt", "removedAt"]) for (const value of ["''", "'0x1'", "x'31'"]) {
    const of = await ready(t), label = `${field}=${value}`;
    of.db.exec(`UPDATE dash_remote_browsers SET ${field}=${value} WHERE id='${id(1)}'`);
    assert.deepEqual(await of.restart(), no("damaged"), label);
    assert.deepEqual([of.state.browser(id(1)), of.inside()], [null, []], label);
    of.db.close();
  }
});
