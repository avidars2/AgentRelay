// The choice when the operator approves a computer again whose approval was lost: the
// stricter of what he set for its chats before and what held last, or what held last.
// One honest service with stand-ins for the clock and the credential store, which the
// fixture loads, and a scripted peer. No child process, no client, no model.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import { paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { scripted, until } from "./ar4-devices-kit.js";
import { call, json } from "./ar4-host-support.js";
import { liar } from "./ar12-machines-kit.js";
import { mark, ownOf } from "./ar12-own-kit.js";
import { grant, marked, open } from "./ar12-own-liar-kit.js";
import type { Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const id = (at: number) => `a${at}`.repeat(16);
// The chats by what he set for them. Both, Lower, Paused and Over were set back since,
// Same was not, Away has no session when the approval is lost, and that of Over has ended.
const names = ["Both", "Lower", "Paused", "Over", "Same", "Away"];
const all = { grants: names.map((name, at) => grant(id(at), { name, tier: "C", left: 8 * hour })) };

function sql<T>(f: Service, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try { return run(db); } finally { db.close(); }
}
const aside = (f: Service) => sql(f, db => db.prepare("SELECT key, lowered, held FROM dash_own_aside ORDER BY key").all().map(row => ({ ...row })));
function loses(f: Service, machine: string) {
  const [name, ...more] = [...f.vault.kept.keys()].filter(key => key.startsWith("peer.") && key.endsWith(machine));
  assert.equal(more.length, 0);
  assert.ok(f.vault.kept.delete(name!));
}
type Other = Awaited<ReturnType<typeof liar>>;
const again = (f: Service, other: Pick<Other, "id">, fingerprint: string | null, extra: object = {}): Promise<Outcome> =>
  f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint, ...extra });
const current = { currentSettings: true };

// Up to the lost approval.
async function lost(t: TestContext) {
  const { f, other, line } = await marked(t);
  const set = async (name: string, tier: string, paused: boolean) => {
    if (f.agent(name).tier !== tier) confirmed(await f.submit({ kind: "tier", agentId: f.agent(name).id, tier, confirmed: true }));
    if (paused) confirmed(await f.submit({ kind: "pause", agentId: f.agent(name).id, paused }));
  };
  await line.does(all);
  for (const [name, tier, paused] of [["Both", "A", true], ["Lower", "A", false], ["Paused", "B", true], ["Over", "A", true], ["Away", "A", false]] as const) await set(name, tier, paused);
  await line.does({ grants: [] });
  // One at a time, so that each is known by its place in the list.
  for (const [at, name] of names.slice(0, 5).entries()) {
    line.list(names.slice(0, at + 1).map((_, place) => id(place)));
    await until(() => f.view().clients.length === 1, "the chat");
    await f.start(f.view().clients[0]!, name, "builder", { durationMs: name === "Over" ? 2 * hour : 8 * hour });
  }
  await set("Lower", "B", true);
  await set("Paused", "C", false);
  await set("Same", "A", false);
  assert.equal(ownOf(f, other.id).differing, undefined);
  await f.restart(() => { loses(f, other.id); f.time.advance(2 * hour + minute); });
  assert.equal(f.machine(other.id)!.trust, "changed");
  const comesBack = async (from?: Parameters<Other["open"]>[0]) => {
    const next = await open(f, other, from);
    await next.agree(async () => { confirmed(await mark(f, other.id)); });
    await next.inTime(all);
    return next;
  };
  const now = () => Object.fromEntries(names.map(name => [name, [f.agent(name).tier, f.agent(name).session!.paused]]));
  return { f, other, comesBack, now };
}
const stricter = { Both: ["A", true], Lower: ["A", true], Paused: ["B", true], Over: ["A", true], Same: ["A", false], Away: ["A", false] };
const chosen = { ...stricter, Both: ["B", false], Lower: ["B", true], Paused: ["B", false] };
const differing = [
  { name: "Both", before: { tierA: true, paused: true }, now: { tier: "B", paused: false } },
  { name: "Lower", before: { tierA: true, paused: false }, now: { tier: "B", paused: true } },
  { name: "Paused", before: { tierA: false, paused: true }, now: { tier: "C", paused: false } }
];
const said = " You chose the current settings, and the stricter ones from before were dropped, for " +
  "Both (tier B at most, not paused), Lower (tier B at most, paused), Paused (tier B at most, not paused).";

test("without the choice, as from an older page, the stricter settings hold and nothing is said", slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  assert.deepEqual(ownOf(f, other.id).differing, differing);
  const before = aside(f);
  const done = confirmed(await again(f, other, await other.shows()));
  assert.doesNotMatch(done.summary, /current settings/);
  assert.equal(ownOf(f, other.id).differing, undefined);
  assert.deepEqual(aside(f), before);
  await comesBack();
  assert.deepEqual(now(), stricter);
});

test("with the choice the current settings hold for the chats that differ, never more than those and never tier C", slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  const key = await other.shows();
  const done = confirmed(await again(f, other, key, { ...current, operationId: "chosen" }));
  assert.ok(done.summary.endsWith(said), done.summary);
  const { entries } = await f.history();
  assert.equal(entries.filter(entry => entry.summary.includes(said)).length, 1);
  // A repeat after a lost answer says the same, and is no other approval.
  const repeated = confirmed(await again(f, other, key, { ...current, operationId: "chosen" }));
  assert.deepEqual([repeated.duplicate, repeated.summary], [true, done.summary]);
  refused(await again(f, other, key, { operationId: "chosen" }), "op_conflict");
  assert.equal(ownOf(f, other.id).differing, undefined);
  // Lower keeps its pause, Paused loses its tier C, and the others keep what was stored.
  await comesBack();
  assert.deepEqual(now(), chosen);
});

test("the choice needs the same proof as the approval, and a refused one changes nothing", slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f);
  const nothing = () => {
    assert.deepEqual(aside(f), before);
    assert.deepEqual(ownOf(f, other.id).differing, differing);
    assert.equal(f.machine(other.id)!.trust, "changed");
  };
  // It shows no key yet.
  refused(await again(f, other, f.machine(other.id)!.fingerprint, current), "unavailable");
  const key = await other.shows();
  refused(await again(f, other, null, current), "confirmation_required");
  refused(await again(f, other, "0000-0000-0000-0000-0000", current), "conflict");
  nothing();
  // Without the proof of the sign-in the whole action is refused.
  const { app, session } = f;
  const body = json({ operationId: "stranger", expectedVersion: f.view().version, kind: "device", machineId: other.id, action: "accept_change", fingerprint: key, ...current }, session.write);
  const { [proofHeader]: _, ...unsigned } = body.headers as Record<string, string>;
  assert.equal((await call(app, paths.intents, { ...body, headers: unsigned })).status, 401);
  nothing();
  // Only an approval can carry it, and it is only the word that he chose. Above all it ends no session.
  for (const action of ["trust", "revoke", "forget", "own", "disown"]) {
    refused(await f.submit({ kind: "device", machineId: other.id, action, fingerprint: key, ...current }), "invalid");
  }
  for (const currentSettings of [false, "true", ["Both"], { chats: ["Both"] }]) refused(await again(f, other, key, { currentSettings }), "invalid");
  nothing();
  // The approval and the choice are stored together or not at all.
  sql(f, db => db.exec("CREATE TRIGGER broken BEFORE INSERT ON dash_device_receipts BEGIN SELECT RAISE(ABORT, 'broken'); END"));
  refused(await again(f, other, key, current), "failed");
  sql(f, db => db.exec("DROP TRIGGER broken"));
  nothing();
  // Without --lan nothing is approved, with or without it.
  const { pairing } = f.setup;
  await f.restart(() => { delete f.setup.pairing; });
  refused(await again(f, other, key, current), "unavailable");
  assert.deepEqual(aside(f), before);
  await f.restart(() => { f.setup.pairing = pairing!; });
  nothing();
});

for (const first of [{}, current]) test(`a choice counts for one approval, after one ${"currentSettings" in first ? "with" : "without"} it`, slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  confirmed(await again(f, other, await other.shows(), first));
  const before = aside(f);
  // Lost once more, before a chat had a session here. Nothing is known about now.
  await f.restart(() => loses(f, other.id));
  assert.equal(ownOf(f, other.id).differing, undefined);
  const done = confirmed(await again(f, other, await other.shows(), current));
  assert.doesNotMatch(done.summary, /current settings/);
  assert.deepEqual(aside(f), before);
  await comesBack();
  assert.deepEqual(now(), "currentSettings" in first ? chosen : stricter);
});

test("the choice for one computer leaves what is set for the chats of another one", slow, async t => {
  const { f, other } = await lost(t);
  const third = await liar(f, "d".repeat(32));
  // The same facts under another computer, whose approval is lost as well.
  sql(f, db => {
    db.exec(`INSERT INTO dash_own_aside VALUES ('third', '${third.id}', 1, 1)`);
    db.exec(`INSERT INTO dash_own_differs VALUES ('third', '${third.id}', 'Third', 'B', 0, 1, 1)`);
  });
  await f.restart(() => loses(f, third.id));
  const theirs = ownOf(f, third.id).differing;
  assert.equal(theirs!.length, 1);
  assert.ok(confirmed(await again(f, other, await other.shows(), current)).summary.endsWith(said));
  assert.deepEqual(ownOf(f, third.id).differing, theirs);
  assert.deepEqual(aside(f).filter(row => row.key === "third"), [{ key: "third", lowered: 1, held: 1 }]);
});

test("another key gets nothing from the choice, and keeping the recorded one is no approval", slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f);
  const another = await scripted(f.app.devices.port()!, { machine: other.id });
  await other.shows(another);
  const { firstAt } = f.machine(other.id)!.identityWarning!;
  const warning = { fingerprint: another.fingerprint, firstAt };
  confirmed(await again(f, other, f.machine(other.id)!.fingerprint, { warning, ...current }));
  assert.deepEqual([aside(f), ownOf(f, other.id).differing, f.machine(other.id)!.trust], [before, differing, "changed"]);
  await other.shows(another);
  const next = f.machine(other.id)!.identityWarning!;
  const done = confirmed(await again(f, other, another.fingerprint, { warning: { fingerprint: next.fingerprint, firstAt: next.firstAt }, ...current }));
  assert.doesNotMatch(done.summary, /current settings/);
  assert.deepEqual([aside(f), ownOf(f, other.id).differing], [before, undefined]);
});

test("when nothing differs the choice is not offered and changes nothing", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(id(0), { name: "Same", left: 8 * hour })] });
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Same").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Same").id, paused: true }));
  await f.restart(() => loses(f, other.id));
  assert.equal(ownOf(f, other.id).differing, undefined);
  const before = aside(f);
  assert.equal(before.length, 1);
  assert.doesNotMatch(confirmed(await again(f, other, await other.shows(), current)).summary, /current settings/);
  assert.deepEqual(aside(f), before);
});

test("a chat that he revoked is not part of the choice and stays out", slow, async t => {
  const { f, other, line } = await marked(t);
  const only = { grants: [grant(id(0), { left: 8 * hour })] };
  await line.does(only);
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  await line.does({ grants: [] });
  line.list([id(0)]);
  for (const name of ["First", "Second"]) {
    await until(() => f.view().clients.length === 1, "the chat");
    await f.start(f.view().clients[0]!, name, "builder");
    if (name === "First") confirmed(await f.submit({ kind: "revoke", agentId: f.agent(name).id }));
  }
  await f.restart(() => loses(f, other.id));
  assert.equal(ownOf(f, other.id).differing, undefined);
  confirmed(await again(f, other, await other.shows(), current));
  const next = await open(f, other);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.inTime(only);
  assert.deepEqual(f.view().agents.map(item => item.name), ["Iris"]);
});

test("nothing of the choice outlasts the pairing or a change by an earlier build", slow, async t => {
  const { f, other } = await lost(t);
  const left = () => sql(f, db => db.prepare("SELECT COUNT(*) AS total FROM dash_own_differs").get()!.total);
  assert.equal(left(), 3);
  // An earlier build writes only what is set aside. What belonged to it goes with it.
  sql(f, db => {
    const { key } = db.prepare("SELECT key FROM dash_own_differs WHERE name = 'Both'").get()!;
    db.prepare("DELETE FROM dash_own_aside WHERE key = ?").run(key!);
    db.prepare("INSERT OR REPLACE INTO dash_own_aside VALUES (?, ?, 1, 1)").run(key!, other.id);
  });
  assert.equal(left(), 2);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
  assert.deepEqual([left(), aside(f)], [0, []]);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "forget", fingerprint: null }));
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "trust", fingerprint: await other.shows() }));
  assert.equal(ownOf(f, other.id).differing, undefined);
});

test("what an approval by an earlier build left is dropped at the next start", slow, async t => {
  const { f, other } = await lost(t);
  const rows = sql(f, db => db.prepare("SELECT * FROM dash_own_differs").all()) as Record<string, string | number>[];
  confirmed(await again(f, other, await other.shows()));
  await f.restart(() => sql(f, db => {
    for (const row of rows) db.prepare("INSERT INTO dash_own_differs VALUES (?, ?, ?, ?, ?, ?, ?)").run(...Object.values(row));
  }));
  await f.restart(() => loses(f, other.id));
  assert.equal(ownOf(f, other.id).differing, undefined);
});
