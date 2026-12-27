// Who may have a working session without an end, what the operator confirms for it and
// what ends it, on the assembled service. No client, no model.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import { placeOf } from "../src/dashboard/sessions/no-end.js";
import { model } from "../src/neon.js";
import { oldStore } from "../src/task-authority.js";
import { confirmed, keys, refused, sessionDouble, workspace } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { rawGuest, twoMachines } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { across, admits, joins, listed } from "./ar12-machines-kit.js";
import { mark, markBoth, ownOf, unmark } from "./ar12-own-kit.js";
import { chat, tell, type Service } from "./ar12-text-kit.js";
import { codexHello, desk, wayOf } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000 };
const years = 10 * 365 * 24 * hour;
const start = (f: Service, clientId: string, extra: object = {}) => f.submit({ kind: "grant", clientId, name: "Rowan", role: "builder",
  tier: "B", confirmed: false, durationMs: null, ...extra });
const extend = (f: Service, agentId: string, extra: object = {}) => f.submit({ kind: "session", agentId, confirmed: false, durationMs: null, ...extra });
const tier = (f: Service, agentId: string, extra: object = {}) => f.submit({ kind: "tier", agentId, tier: "C", confirmed: true, ...extra });
const endOf = (view: WorkspaceView, id: string) => view.agents.find(agent => agent.id === id)?.session?.expires;
function sql(f: Service, work: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try { work(db); } finally { db.close(); }
}
// Every session without an end in the store, whether or not the view knows it.
function endless(f: Service) {
  let found: unknown[] = [];
  sql(f, db => { found = db.prepare("SELECT session FROM task_grants WHERE expires IS NULL").all().map(row => row.session); });
  return found;
}

test("a chat of this computer works on without an end until he revokes it or chooses a length", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f), sable = await chat(f);
  assert.deepEqual(f.view().noEnd, { available: true });
  assert.match(confirmed(await start(f, rowan.fingerprint)).summary, /It has no end\.$/);
  const id = f.agent("Rowan").id, other = await f.start(sable, "Sable", "reviewer");
  assert.equal(endOf(f.view(), id), null);
  assert.equal((await rowan.call("hello", { client: "other" })).agent!.expires, null);
  // A freeze and a pause hold it like any other one, and end nothing.
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  assert.equal((await rowan.call("send", { opId: "op.frozen", to: { agent: "operator" }, text: "x" })).error, "frozen");
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: true }));
  assert.equal(f.agent("Rowan").state, "paused");
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: false }));
  f.time.jump(years);
  f.time.advance(0);
  await until(() => f.agent("Sable").state === "expired", "the end of the other one");
  assert.deepEqual([f.agent("Rowan").state, endOf(f.view(), id)], ["waiting", null]);
  // The sign-in of the page has ended meanwhile.
  await f.restart();
  assert.equal(endOf(f.view(), id), null);
  const again = await chat(f, rowan.identity);
  await tell(f, id, "Still there?");
  assert.deepEqual(await again.reads(), ["Still there?"]);
  assert.deepEqual([id, other].map(f.app.sessions.mayTakeWork), [true, false]);
  await again.leave();
  // Back to a time, which then ends it.
  confirmed(await extend(f, id, { durationMs: 30 * minute }));
  assert.equal(endOf(f.view(), id), f.time.clock() + 30 * minute);
  f.time.advance(30 * minute);
  assert.equal(f.agent("Rowan").state, "offline");
  assert.equal(f.app.sessions.mayTakeWork(id), false);
  assert.match(confirmed(await extend(f, id)).summary, /^The working session has no end now\./);
  assert.equal(f.app.sessions.facts([id]).get(id)!.session!.expires, null);
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  assert.deepEqual(endless(f), []);
  assert.equal(f.app.sessions.mayTakeWork(id), false);
});

test("tier C and no end are confirmed on their own each time that they come together", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f), sable = await chat(f), iris = await chat(f);
  const both = { confirmed: true, noEndConfirmed: true };
  for (const extra of [{}, { confirmed: true }, { noEndConfirmed: true }]) {
    refused(await start(f, rowan.fingerprint, { tier: "C", ...extra }), "confirmation_required");
  }
  assert.equal(f.view().agents.length, 0);
  confirmed(await start(f, rowan.fingerprint, { tier: "C", ...both }));
  const id = f.agent("Rowan").id;
  assert.deepEqual([f.agent("Rowan").tier, endOf(f.view(), id)], ["C", null]);
  // Said again for one that has no end already.
  refused(await extend(f, id), "confirmation_required");
  refused(await extend(f, id, { confirmed: true }), "confirmation_required");
  confirmed(await extend(f, id, { noEndConfirmed: true }));

  // Raised to C later: the confirmation of tier C alone is not enough.
  confirmed(await start(f, sable.fingerprint, { name: "Sable" }));
  const second = f.agent("Sable").id;
  refused(await tier(f, second), "confirmation_required");
  refused(await tier(f, second, { confirmed: false, noEndConfirmed: true }), "confirmation_required");
  assert.equal(f.agent("Sable").tier, "B");
  confirmed(await tier(f, second, { noEndConfirmed: true }));
  confirmed(await tier(f, second, { tier: "A" }));

  // The end goes from one at tier C.
  const third = await f.start(iris, "Iris", "reviewer", { tier: "C", confirmed: true });
  refused(await extend(f, third, { confirmed: true }), "confirmation_required");
  assert.notEqual(endOf(f.view(), third), null);
  confirmed(await extend(f, third, { noEndConfirmed: true }));
  // After an end, both again.
  confirmed(await extend(f, third, { durationMs: 30 * minute }));
  f.time.advance(31 * minute);
  refused(await extend(f, third, { noEndConfirmed: true }), "confirmation_required");
  refused(await extend(f, third, { confirmed: true }), "confirmation_required");
  confirmed(await extend(f, third, both));
  // A move to another role lowers the tier. Raising it asks for both again.
  confirmed(await f.submit({ kind: "role", agentId: third, role: "builder", primary: false }));
  assert.deepEqual([f.agent("Iris").tier, endOf(f.view(), third)], ["B", null]);
  refused(await tier(f, third), "confirmation_required");
  // A length needs no second confirmation.
  confirmed(await extend(f, third, { durationMs: hour * 8 }));
  confirmed(await tier(f, third));

  // A page that has not seen that the end is gone cannot raise it.
  const { policyVersion } = f.view();
  confirmed(await extend(f, second));
  refused(await tier(f, second, { noEndConfirmed: true, policyVersion }), "stale");
  // The receipt says what was confirmed.
  const audit = f.app.actions as unknown as { audit(before: null, limit: number): { kind: string; detail: Record<string, unknown> }[] };
  assert.equal(audit.audit(null, 50).filter(item => item.detail.noEndConfirmed === true).length, 5);
});

test("only an explicit null means no end", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f);
  for (const durationMs of [undefined, 0, -1, "null", "", 8 * 24 * hour, [null], false]) {
    refused(await start(f, rowan.fingerprint, { durationMs }), "invalid");
  }
  for (const noEndConfirmed of [false, null, 1, "true"]) {
    refused(await start(f, rowan.fingerprint, { noEndConfirmed }), "invalid");
  }
  assert.equal(f.view().agents.length, 0);
});

test("the terminal can start none, and raises none to tier C", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f), sable = await chat(f);
  const { tasks } = f.app;
  for (const extra of [{ ttlMs: null }, { ttlMs: 0 }, { durationMs: null }, { expires: null }]) {
    assert.throws(() => tasks.operator({ op: "grant", fingerprint: rowan.fingerprint, role: "builder", ...extra }), { message: "invalid" });
  }
  confirmed(await start(f, rowan.fingerprint));
  const session = f.agent("Rowan").id;
  assert.throws(() => tasks.operator({ op: "tier", session, tier: "C" }), { message: "confirm_on_page" });
  assert.throws(() => tasks.operator({ op: "grant", fingerprint: rowan.fingerprint, role: "builder" }), { message: "already_paired" });
  assert.deepEqual([f.agent("Rowan").tier, endOf(f.view(), session)], ["B", null]);
  tasks.operator({ op: "tier", session, tier: "A" });
  // One with an end is raised there as before.
  tasks.operator({ op: "tier", session: await f.start(sable, "Sable", "reviewer"), tier: "C" });
  tasks.operator({ op: "revoke", session });
  assert.deepEqual(endless(f), []);
});

test("the place decides, and an unknown one never counts", () => {
  const own = (machine: string) => machine === "own";
  const all = [["client", "self", "here"], ["client", "own", "other"], ["client", null, "unknown"], ["remote", "own", "own"], ["remote", "paired", "other"],
    ["remote", "self", "other"], ["guest", "self", "other"], ["guest", "own", "other"], [null, "self", "unknown"], [null, "own", "unknown"]] as const;
  for (const [kind, machine, place] of all) assert.equal(placeOf(kind, machine, "self", own), place, `${kind} on ${machine}`);
  assert.equal(placeOf("client", "self", null, own), "unknown");
});

test("a guest here never has one, and a chat that has one never becomes a guest", slow, async t => {
  const f = await assembled(t);
  const silent = await f.peer();
  refused(await start(f, silent.fingerprint), "unavailable");
  const guest = await rawGuest(f);
  guest.say({ kind: "online", model, owner: randomUUID() });
  await until(() => guest.frames.some(frame => frame.state === "registered"), "the guest");
  refused(await start(f, guest.fingerprint), "unavailable");
  const id = await f.start(guest, "Neon", "reviewer");
  assert.equal(f.agent("Neon").kind, "guest");
  refused(await extend(f, id), "forbidden");
  refused(await extend(f, id, { noEndConfirmed: true, confirmed: true }), "forbidden");
  assert.deepEqual(endless(f), []);
  // A chat with access that was given before it said hello.
  const later = await f.start(silent, "Silent", "builder");
  refused(await extend(f, later), "unavailable");
  // One whose kind was lost in a crash cannot come back as a guest either.
  sql(f, db => { db.prepare("UPDATE task_grants SET expires=NULL WHERE session=?").run(later); });
  assert.throws(() => f.app.attachText(later, () => true), /takes text as a client/);
  confirmed(await f.submit({ kind: "revoke", agentId: later }));
  const rowan = await chat(f);
  confirmed(await start(f, rowan.fingerprint));
  assert.throws(() => f.app.attachText(f.agent("Rowan").id, () => true), /takes text as a client/);
});

test("a paired computer that is not marked on both sides gets none, and one that is gets it", slow, async t => {
  const pair = await across(t);
  const { host, away, hostId, awayId, irisThere } = pair;
  const no = async () => {
    refused(await extend(host, irisThere), "forbidden");
    refused(await extend(host, irisThere, { confirmed: true, noEndConfirmed: true }), "forbidden");
    assert.deepEqual(endless(host), []);
  };
  await no();
  const wren = await joins(away, "Wren", "builder");
  await until(() => listed(host, "Wren"), "Wren to be listed");
  refused(await start(host, listed(host, "Wren")!.id), "forbidden");
  // One mark is not enough, whichever side it is on.
  confirmed(await mark(away, hostId));
  await until(() => ownOf(host, awayId).there, "the mark there");
  await no();
  confirmed(await unmark(away, hostId));
  await until(() => ownOf(host, awayId).there === false, "no mark there");
  confirmed(await mark(host, awayId));
  await no();
  confirmed(await mark(away, hostId));
  await until(() => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "both marks");
  assert.equal(host.agent("Iris").home, undefined);
  confirmed(await extend(host, irisThere));
  assert.equal(endOf(host.view(), irisThere), null);
  // A guest that runs there is no chat of that computer.
  const guest = host.remote(awayId);
  refused(await start(host, guest.fingerprint, { name: "Neon" }), "forbidden");
  const neon = await host.start(guest, "Neon", "reviewer");
  refused(await extend(host, neon), host.agent("Neon").kind === undefined ? "unavailable" : "forbidden");
  assert.deepEqual(endless(host), [irisThere]);
  assert.ok(wren.id);
});

// A session that he started here for a chat of his other computer, without an end, and one
// with the same end that no kind is known of, as a crash right after the start leaves it.
async function onOwn(t: TestContext) {
  const pair = await across(t);
  const { host, awayId, irisThere } = pair;
  await markBoth(pair);
  confirmed(await extend(host, irisThere));
  const lost = host.remote(awayId);
  const lostId = await host.start(lost, "Lost", "builder");
  lost.disconnect();
  const alter = (db: DatabaseSync) => db.prepare("UPDATE task_grants SET expires=NULL WHERE session=?").run(lostId);
  sql(host, alter);
  assert.equal(endless(host).length, 2);
  return { ...pair, lostId };
}

test("when he removes the mark they end at once, also one whose chat is not known", slow, async t => {
  const { host, awayId, irisThere, sable } = await onOwn(t);
  confirmed(await extend(host, sable.id));
  assert.match(confirmed(await unmark(host, awayId)).summary, / 2 working sessions ended\.$/);
  assert.deepEqual(endless(host), [sable.id]);
  assert.equal(host.app.sessions.mayTakeWork(irisThere), false);
  assert.equal(host.agent("Iris"), undefined);
});

test("when the other computer takes its mark back they end as well", slow, async t => {
  const { host, away, hostId } = await onOwn(t);
  confirmed(await unmark(away, hostId));
  await until(() => !endless(host).length, "the end here");
});

test("when he removes the trust they end, and pairing again brings none back", slow, async t => {
  const { host, awayId } = await onOwn(t);
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: host.machine(awayId)!.fingerprint }));
  assert.deepEqual(endless(host), []);
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "forget", fingerprint: null }));
  assert.deepEqual(endless(host), []);
});

test("a start ends those on a computer without a mark and keeps the others, also without pairing", slow, async t => {
  const { host, awayId, irisThere, sable, lostId } = await onOwn(t);
  confirmed(await extend(host, sable.id));
  // Without --lan no mark counts, but they are still his computers.
  const { pairing } = host.setup;
  await host.restart(() => { delete host.setup.pairing; });
  assert.deepEqual(endless(host).sort(), [irisThere, sable.id, lostId].sort());
  assert.equal(host.app.sessions.mayTakeWork(irisThere), false);
  refused(await extend(host, irisThere), "unavailable");
  await host.restart(() => sql(host, db => { db.prepare("DELETE FROM dash_device_own WHERE machine=?").run(awayId); }));
  assert.deepEqual(endless(host), [sable.id]);
  host.setup.pairing = pairing!;
  await host.restart();
  assert.deepEqual(endless(host), [sable.id]);
  assert.equal(host.app.sessions.mayTakeWork(sable.id), true);
});

test("one in the store without a computer ends at the start", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f), sable = await chat(f);
  confirmed(await start(f, rowan.fingerprint));
  const id = await f.start(sable, "Sable", "builder");
  await f.restart(() => sql(f, db => {
    db.prepare("UPDATE task_grants SET expires=NULL WHERE session=?").run(id);
    db.prepare("UPDATE dash_sessions SET machine=NULL WHERE session=?").run(id);
  }));
  assert.deepEqual(endless(f), [f.agent("Rowan").id]);
});

test("after an approval that was lost and given again none is left", slow, async t => {
  const { host, away, awayId, linked } = await twoMachines(t);
  const iris = await joins(away, "Iris", "reviewer");
  const there = await admits(host, "Iris", "reviewer");
  const hostId = away.view().machines.find(item => !item.host)!.id;
  await markBoth({ host, away, hostId, awayId });
  confirmed(await extend(host, there));
  await host.restart(() => assert.ok(host.vault.kept.delete([...host.vault.kept.keys()].find(name => name.startsWith("peer.") && name.endsWith(awayId))!)));
  assert.equal(host.machine(awayId)!.trust, "changed");
  assert.deepEqual(endless(host), []);
  assert.ok(iris.id && linked);
});

test("a store that could not be changed says so, offers none, and everything else works", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f);
  const id = await f.start(rowan, "Rowan", "builder");
  await f.restart(() => sql(f, db => {
    // As an older AgentRelay made it, with something in the way of the change.
    db.exec(`CREATE TABLE old (session TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, role TEXT NOT NULL, tier TEXT NOT NULL, expires INTEGER NOT NULL);
      INSERT INTO old SELECT * FROM task_grants; DROP TABLE task_grants; ALTER TABLE old RENAME TO task_grants;
      CREATE TABLE task_grants_new (n)`);
  }));
  assert.deepEqual(f.view().noEnd, { available: false, reason: oldStore });
  assert.equal(refused(await extend(f, id), "unavailable").message, oldStore);
  confirmed(await extend(f, id, { durationMs: 8 * hour }));
  const sable = await chat(f);
  refused(await start(f, sable.fingerprint, { name: "Sable" }), "unavailable");
  assert.equal(f.view().agents.length, 1);
  await f.restart(() => sql(f, db => db.exec("DROP TABLE task_grants_new")));
  assert.deepEqual(f.view().noEnd, { available: true });
  confirmed(await extend(f, id));
});

test("what the sessions made of it is checked both ways", async t => {
  const { sessions, control } = sessionDouble(() => f.db, { laptop: keys.second });
  const f = workspace(t, { sessions });
  const submit = (body: object) => f.submit({ confirmed: false, policyVersion: f.policy(), ...body });
  const begin = { kind: "grant", clientId: "laptop", name: "Laptop", role: "builder", tier: "B" };
  const before = f.stored();
  // This stand-in gives two hours to whoever asks for no end.
  refused(await submit({ ...begin, durationMs: null }), "failed");
  refused(await submit({ kind: "session", agentId: f.builder, durationMs: null }), "failed");
  control.fault = "no end";
  refused(await submit({ ...begin, durationMs: 1_800_000 }), "failed");
  refused(await submit({ kind: "session", agentId: f.builder, durationMs: 604_800_000 }), "failed");
  assert.equal(f.stored(), before);
  confirmed(await submit({ kind: "session", agentId: f.builder, durationMs: null }));
});

test("a waiting listen sets one timer, for its own end, and not one after the other", slow, async t => {
  const f = await assembled(t);
  const rowan = await chat(f);
  confirmed(await start(f, rowan.fingerprint));
  await until(() => f.agent("Rowan").state === "waiting", "the chat");
  // A timer of 0 ms would set itself again for the whole wait. So the test must stop it.
  const { timers } = f.time, { set } = timers;
  const waits: number[] = [];
  timers.set = (run, ms) => {
    if (waits.push(ms) > 20) throw Error("a timer that sets itself again and again");
    return set(run, ms);
  };
  t.after(() => { timers.set = set; });
  for (const handover of [false, true]) {
    const open = rowan.start("wait", { ms: 40_000, handover });
    // The answer to a later call says that this one waits.
    await rowan.call("agents");
    assert.equal(open.done, false);
    assert.equal(waits.filter(ms => ms === 40_000).length, 1);
    assert.equal(waits.filter(ms => ms < 1_000).length, 0, String(waits));
    f.time.advance(39_000);
    assert.equal(waits.filter(ms => ms < 1_000).length, 0, String(waits));
    f.time.advance(1_000);
    assert.equal((await open.answer()).end, "time");
    waits.length = 0;
  }
});

test("after a start Codex waits for a chat without an end for ten minutes, as for any other", { ...slow, skip: process.platform === "win32" }, async t => {
  const { f, codex, join: joined } = await desk(t);
  const sable = await joined("Sable", codexHello("sable"));
  const iris = await joined("Iris", codexHello("iris"), "reviewer", { durationMs: null });
  for (const { who } of [sable, iris]) await who.leave();
  await f.restart();
  await chat(f, sable.who.identity, codexHello("sable"));
  await tell(f, sable.id, "One");
  await codex.ran(0);
  assert.match(wayOf(f, "Sable").reason!, / 10 minutes are left/);
  f.time.advance(10 * minute);
  await codex.ran(1);
});

test("what another computer says about an end asks the same rule as his own choice", slow, async t => {
  const { host, away, hostId, awayId } = await twoMachines(t);
  await joins(away, "Iris", "reviewer");
  const there = await admits(host, "Iris", "reviewer");
  const { mirrored } = host.app.sessions;
  assert.throws(() => mirrored.setEnd(there, null), { code: "forbidden" });
  assert.equal(typeof endOf(host.view(), there), "number");
  await markBoth({ host, away, hostId, awayId });
  mirrored.setEnd(there, null);
  assert.deepEqual(endless(host), [there]);
});
