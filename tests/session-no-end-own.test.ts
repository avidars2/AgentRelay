// A working session without an end between two computers of one operator: what the other
// one makes of it, what a computer that lies gains, and an older AgentRelay on either
// side. No client, no model.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { ownFrame } from "../src/dashboard/text/own-frames.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { joins, liar, meanwhile, token } from "./ar12-machines-kit.js";
import { mark as marks, own, ownOf, unmark } from "./ar12-own-kit.js";
import { grant, mallory, marked, open } from "./ar12-own-liar-kit.js";
import { settle, type Service } from "./ar12-text-kit.js";
import { shortLockWait } from "./quick-store.js";

const slow = { timeout: 90_000 };
const week = 7 * 24 * hour;
const extend = (f: Service, agentId: string, extra: object = {}) => f.submit({ kind: "session", agentId, confirmed: false, durationMs: null, ...extra });
const tier = (f: Service, name: string, extra: object = {}) => f.submit({ kind: "tier", agentId: f.agent(name).id, tier: "C", confirmed: true, ...extra });
const endOf = (f: Service, name: string) => f.agent(name)?.session?.expires;
const forever = (extra: object = {}) => grant(mallory, { left: week, noEnd: true, ...extra });

test("it has none on his other computer either, and home alone gives it an end again", slow, async t => {
  const { host, away, hostId, sable } = await own(t);
  confirmed(await extend(host, sable.id));
  await until(() => endOf(away, "Sable") === null, "no end there");
  assert.equal(away.agent("Sable").tier, "B");
  // The other computer cannot change it, only take it away.
  refused(await extend(away, away.agent("Sable").id, { durationMs: 30 * minute }), "forbidden");
  // Nothing is sent again only because time passes.
  const { devices } = host.app, { send } = devices;
  let said = 0;
  devices.send = (machine, body) => { if ((body as { op: string }).op === "own_state") said++; return send.call(devices, machine, body); };
  await settle(200);
  said = 0;
  for (const f of [host, away]) f.time.advance(4 * hour);
  await settle(200);
  assert.ok(said <= 2, String(said));
  assert.equal(endOf(away, "Sable"), null);
  await meanwhile([host, away], () => away.agent("Sable").state === "waiting" && ownOf(host, away.view().machines.find(item => item.host)!.id).counts, "the link");
  confirmed(await extend(host, sable.id, { durationMs: 30 * minute }));
  await meanwhile([host, away], () => endOf(away, "Sable") !== null, "an end there");
  const left = endOf(away, "Sable")! - away.time.clock();
  assert.ok(left > 25 * minute && left <= 30 * minute, String(left));
  confirmed(await extend(host, sable.id));
  await meanwhile([host, away], () => endOf(away, "Sable") === null, "no end there again");
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  await meanwhile([host, away], () => !away.agent("Sable"), "the end there");
  assert.ok(hostId);
});

test("tier C there is confirmed again when home takes the end away", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory, { tier: "C" })] });
  confirmed(await tier(f, "Mallory"));
  await line.does({ grants: [forever({ tier: "C" })] });
  assert.deepEqual([endOf(f, "Mallory"), f.agent("Mallory").tier], [null, "B"]);
  assert.ok((await f.history()).entries.some(entry => /has no end on .+ now, so tier C has to be confirmed here again/.test(entry.summary)));
  refused(await tier(f, "Mallory"), "confirmation_required");
  confirmed(await tier(f, "Mallory", { noEndConfirmed: true }));
  // The same state again takes nothing away, and neither does another name.
  await line.does({ grants: [forever({ tier: "C" })] });
  await line.does({ grants: [forever({ tier: "C", name: "Eve" })] });
  assert.equal(f.agent("Eve").tier, "C");
  // An end that comes and goes asks again, as does one that he raised just before.
  await line.does({ grants: [grant(mallory, { tier: "C" })] });
  assert.equal(f.agent("Mallory").tier, "C");
  await line.does({ grants: [forever({ tier: "C" })] });
  assert.equal(f.agent("Mallory").tier, "B");
  await line.does({ grants: [grant(mallory, { tier: "C" })] });
  confirmed(await tier(f, "Mallory"));
  await line.does({ grants: [grant(mallory, { tier: "C", left: 0 })] });
  await line.does({ grants: [forever({ tier: "C" })] });
  assert.deepEqual([endOf(f, "Mallory"), f.agent("Mallory").tier], [null, "B"]);
});

test("a computer that is not his on both sides gains nothing with the word", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await liar(f);
  await joins(f, "Iris", "reviewer");
  const line = await open(f, other);
  line.say({ yours: token(), grants: [forever()] });
  await until(() => ownOf(f, other.id).there, "the claim");
  confirmed(await marks(f, other.id));
  await until(() => line.heard()?.mark, "the mark");
  line.say({ yours: token(), grants: [forever()] });
  await settle(100);
  assert.deepEqual([ownOf(f, other.id).counts, f.view().agents.length], [false, 1]);
});

test("a computer that lies gets at most a supporting session of tier B, and removing the mark ends it", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [forever({ tier: "C", role: "orchestrator" })] });
  assert.deepEqual([f.agent("Mallory").tier, f.agent("Mallory").primary, endOf(f, "Mallory")], ["B", false, null]);
  assert.match(confirmed(await unmark(f, other.id)).summary, /1 working session ended/);
  assert.equal(f.agent("Mallory"), undefined);
  // Said with a mark that is over.
  line.say({ grants: [forever()] });
  await settle(100);
  assert.equal(f.agent("Mallory"), undefined);
  // One that he revoked stays out.
  await line.agree(async () => { confirmed(await marks(f, other.id)); });
  await line.does({ grants: [forever()] });
  confirmed(await f.submit({ kind: "revoke", agentId: f.agent("Mallory").id }));
  await line.does({ grants: [forever({ name: "Eve" })] });
  assert.deepEqual([f.agent("Mallory"), f.agent("Eve")], [undefined, undefined]);
});

test("the word counts only beside the mark of this computer that holds now", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  assert.equal(typeof endOf(f, "Mallory"), "number");
  // Its own mark is the right one, and the one of this computer is not.
  for (const yours of [token(), null]) {
    await line.does({ yours, grants: [forever()] });
    assert.equal(typeof endOf(f, "Mallory"), "number");
  }
  await line.does({ grants: [forever()] });
  assert.equal(endOf(f, "Mallory"), null);
});

test("an end from home counts at once, also when no change is free", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [forever()] });
  const before = f.view().policyVersion;
  for (let turn = 0; turn < 24; turn++) line.say({ grants: [forever({ role: turn % 2 ? "builder" : "reviewer" })] });
  await until(() => f.view().policyVersion === before + 19, "every change of the minute");
  line.say({ grants: [grant(mallory, { role: "reviewer" })] });
  await until(() => typeof endOf(f, "Mallory") === "number", "the end");
});

const day = 24 * hour;
// One that has ended is no agent on the page while its computer is away, as before.
const isOver = (f: Service, name: string) => f.agent(name) === undefined;
const lasts = (f: Service, ms: number) => { f.time.jump(ms); f.time.advance(0); };
// The other computer goes without a word, as after he removed the trust there.
async function gone(t: Parameters<typeof marked>[0], extra: object = {}) {
  const found = await marked(t);
  await found.line.does({ grants: [forever(extra)] });
  return { ...found, async leaves() {
    found.line.socket.destroy();
    await until(() => !found.f.machine(found.other.id)!.connected, "the lost link");
  } };
}

test("one from a computer that is silent for 7 days ends here, and comes back by itself", slow, async t => {
  const { f, other, line, iris, leaves } = await gone(t, { tier: "C" });
  confirmed(await extend(f, iris.id));
  confirmed(await tier(f, "Mallory", { noEndConfirmed: true }));
  const { id } = f.agent("Mallory");
  await leaves();
  lasts(f, 7 * day - minute);
  assert.deepEqual([endOf(f, "Mallory"), f.agent("Mallory").state], [null, "offline"]);
  lasts(f, 2 * minute);
  assert.deepEqual([isOver(f, "Mallory"), f.app.sessions.mayTakeWork(id)], [true, false]);
  assert.equal(endOf(f, "Iris"), null, "one of this computer has no other home");
  // Its home speaks again. It is the same agent, and tier C is asked for again.
  await f.restart();
  const again = await open(f, other);
  await until(() => again.heard()?.mark, "its mark");
  for (let turn = 0; turn < 3; turn++) await again.inTime({ mark: line.mark, grants: [forever({ tier: "C" })] });
  assert.deepEqual([f.agent("Mallory").id, endOf(f, "Mallory"), f.agent("Mallory").tier], [id, null, "B"]);
});

test("the silence counts over a restart, and the time without the service as well", slow, async t => {
  const { f, leaves } = await gone(t);
  await leaves();
  lasts(f, 4 * day);
  await f.restart();
  assert.equal(endOf(f, "Mallory"), null);
  lasts(f, 2 * day);
  assert.equal(endOf(f, "Mallory"), null);
  await f.restart(() => f.time.jump(2 * day));
  assert.ok(isOver(f, "Mallory"));
});

test("a link that stays up keeps it, however little is said, and the seven days begin when it is lost", slow, async t => {
  const { f, leaves } = await gone(t);
  for (let turn = 0; turn < 10; turn++) {
    lasts(f, day);
    assert.equal(f.agent("Mallory").session!.expires, null, String(turn));
  }
  await leaves();
  lasts(f, 6 * day);
  assert.equal(endOf(f, "Mallory"), null);
  lasts(f, day + minute);
  assert.ok(isOver(f, "Mallory"));
});

// The time that is stored for the other computer, or undefined.
function heardAt(f: Service) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try { return db.prepare("SELECT at FROM dash_own_heard").get()?.at; } finally { db.close(); }
}

test("a locked store does not get out of the timer, and the look is repeated after a minute", slow, async t => {
  shortLockWait(t);
  const { f, leaves } = await gone(t);
  const locked = (work: () => void) => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    try {
      db.exec("BEGIN IMMEDIATE");
      work();
    } finally { db.close(); }
  };
  const before = heardAt(f);
  // While it is heard, for the time that is stored.
  locked(() => { for (const ms of [hour, minute, minute]) assert.doesNotThrow(() => lasts(f, ms)); });
  assert.equal(heardAt(f), before);
  lasts(f, minute);
  assert.equal(heardAt(f), f.time.clock());
  // While it is silent, for the end.
  await leaves();
  lasts(f, 7 * day - minute);
  locked(() => { for (const ms of [2 * minute, minute]) assert.doesNotThrow(() => lasts(f, ms)); });
  assert.equal(endOf(f, "Mallory"), null);
  lasts(f, minute);
  assert.ok(isOver(f, "Mallory"));
});

test("the time is stored when the link is lost, and goes with the pairing", slow, async t => {
  const { f, other, leaves } = await gone(t);
  lasts(f, 40 * minute);
  await leaves();
  assert.equal(heardAt(f), f.time.clock());
  // Seven days from then, and not from the last full hour.
  lasts(f, 7 * day - minute);
  assert.equal(endOf(f, "Mallory"), null);
  // The sign-in of the page has ended meanwhile.
  await f.restart();
  assert.notEqual(heardAt(f), undefined);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
  assert.equal(heardAt(f), undefined);
});

test("a link on which home never says what holds does not keep it", slow, async t => {
  const { f, other, leaves } = await gone(t);
  await leaves();
  await open(f, other);
  lasts(f, 7 * day + minute);
  assert.ok(isOver(f, "Mallory"));
});

test("when he removes the trust on the other computer, the one here ends after 7 days", slow, async t => {
  const { host, away, hostId, awayId, sable, sableThere } = await own(t);
  confirmed(await extend(host, sable.id));
  await until(() => endOf(away, "Sable") === null, "no end there");
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: null }));
  await until(() => !away.machine(hostId)!.connected, "the lost link");
  assert.equal(away.machine(hostId)!.trust, "paired");
  lasts(away, 6 * day);
  assert.equal(endOf(away, "Sable"), null);
  lasts(away, day + minute);
  assert.deepEqual([isOver(away, "Sable"), away.app.sessions.mayTakeWork(sableThere)], [true, false]);
});

test("an end that comes and goes makes twenty changes in a minute, and the end itself counts at once", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [forever()] });
  const before = f.view().policyVersion;
  for (let turn = 0; turn < 40; turn++) line.say({ grants: [turn % 2 ? forever() : grant(mallory)] });
  await until(() => f.view().policyVersion >= before + 19, "the changes");
  await settle(150);
  // The start used one. The last of the others gave it a time, and none is left to take that away.
  assert.equal(f.view().policyVersion - before, 19);
  assert.equal(typeof endOf(f, "Mallory"), "number");
  line.say({ grants: [] });
  await until(() => !f.agent("Mallory"), "the end of the session");
});

const state = (item: object) => ({ op: "own_state", v: 1, rev: token(), seen: null, ask: true, mark: token(), yours: token(), routes: [], grants: [item] });
test("a frame that says both that it ended and that it has no end is refused, and so is any other word", () => {
  assert.equal(ownFrame.safeParse(state(forever())).success, true);
  assert.equal(ownFrame.safeParse(state(grant(mallory))).success, true);
  for (const wrong of [{ left: 0 }, { left: 500 }, { left: week - 1 }, { left: null }, { left: week + 1 }, { noEnd: false }, { noEnd: null }, { noEnd: "yes" }]) {
    assert.equal(ownFrame.safeParse(state(forever(wrong))).success, false, JSON.stringify(wrong));
  }
});

test("an older AgentRelay there reads the longest time, and one here keeps following a time", slow, async t => {
  const { f, line, iris } = await marked(t);
  confirmed(await extend(f, iris.id));
  await until(() => (line.heard()!.grants![0] as { noEnd?: true }).noEnd, "the word");
  // left alone is a whole session of the longest time, which the old schema takes.
  const [first] = line.heard()!.grants!;
  assert.deepEqual([first!.left, (first as { noEnd?: true }).noEnd], [week, true]);
  confirmed(await extend(f, iris.id, { durationMs: 2 * hour }));
  await until(() => !(line.heard()!.grants![0] as { noEnd?: true }).noEnd, "a time");
  assert.ok(line.heard()!.grants![0]!.left <= 2 * hour);
});

test("a store here that takes none follows for the longest time", slow, async t => {
  const { f, other, line: { mark } } = await marked(t);
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    db.exec(`CREATE TABLE old (session TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, role TEXT NOT NULL, tier TEXT NOT NULL, expires INTEGER NOT NULL);
      INSERT INTO old SELECT * FROM task_grants; DROP TABLE task_grants; ALTER TABLE old RENAME TO task_grants; CREATE TABLE task_grants_new (n)`);
    db.close();
  });
  const line = await open(f, other);
  for (let turn = 0; turn < 3; turn++) await line.inTime({ mark });
  await line.inTime({ mark, grants: [forever()] });
  const left = endOf(f, "Mallory")! - f.time.clock();
  assert.ok(left > week - minute && left <= week, String(left));
  await line.inTime({ mark, grants: [forever({ name: "Eve" })] });
  assert.equal(typeof endOf(f, "Eve"), "number");
});
