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
import { parseIntent } from "../src/dashboard/actions/schema.js";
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
// Strict got tier A since and lost its pause, Same differs in nothing, Away has no session when the approval is lost, and that of Over has ended.
const names = ["Both", "Lower", "Paused", "Over", "Same", "Strict", "Away"];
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
// As the page does: the version of the list that it shows.
const current = (f: Service, other: Pick<Other, "id">) => ({ currentSettings: ownOf(f, other.id).differing!.version });
const list = (f: Service, other: Pick<Other, "id">) => ownOf(f, other.id).differing?.chats;
const none = "0".repeat(64);
const onlyAgain = "The current settings can be chosen only when the same key is approved again. Nothing changed.";
const otherList = /^The list of chats of .+ whose settings differ is no longer the one that you were shown\. Nothing changed\. Look at the machine and decide again\.$/;

// Up to the lost approval.
async function lost(t: TestContext) {
  const { f, other, line } = await marked(t);
  const set = async (name: string, tier: string, paused: boolean) => {
    if (f.agent(name).tier !== tier) confirmed(await f.submit({ kind: "tier", agentId: f.agent(name).id, tier, confirmed: true }));
    if (paused) confirmed(await f.submit({ kind: "pause", agentId: f.agent(name).id, paused }));
  };
  await line.does(all);
  for (const [name, tier, paused] of [["Both", "A", true], ["Lower", "A", false], ["Paused", "B", true], ["Over", "A", true], ["Strict", "B", true], ["Away", "A", false]] as const) await set(name, tier, paused);
  await line.does({ grants: [] });
  // One at a time, so that each is known by its place in the list.
  for (const [at, name] of names.slice(0, 6).entries()) {
    line.list(names.slice(0, at + 1).map((_, place) => id(place)));
    await until(() => f.view().clients.length === 1, "the chat");
    await f.start(f.view().clients[0]!, name, "builder", { durationMs: name === "Over" ? 2 * hour : 8 * hour });
  }
  await set("Lower", "B", true);
  await set("Paused", "C", false);
  await set("Same", "A", false);
  await set("Strict", "A", false);
  assert.equal(list(f, other), undefined);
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
const stricter = { Both: ["A", true], Lower: ["A", true], Paused: ["B", true], Over: ["A", true], Same: ["A", false], Strict: ["A", true], Away: ["A", false] };
const chosen = { ...stricter, Both: ["B", false], Lower: ["B", true], Paused: ["B", false], Strict: ["A", false] };
const differing = [
  { name: "Both", before: { tierA: true, paused: true }, now: { tier: "B", paused: false } },
  { name: "Lower", before: { tierA: true, paused: false }, now: { tier: "B", paused: true } },
  { name: "Paused", before: { tierA: false, paused: true }, now: { tier: "C", paused: false } },
  { name: "Strict", before: { tierA: false, paused: true }, now: { tier: "A", paused: false } }
];
const said = " You chose the current settings for 4 chats, and the stricter ones from before were dropped: " +
  "Both (tier B at most, not paused), Lower (tier B at most, paused), Paused (tier B at most, not paused), Strict (tier A, not paused).";

test("without the choice, as from an older page, the stricter settings hold and nothing is said", slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  assert.deepEqual(list(f, other), differing);
  const before = aside(f);
  const done = confirmed(await again(f, other, await other.shows()));
  assert.doesNotMatch(done.summary, /current settings/);
  assert.equal(list(f, other), undefined);
  assert.deepEqual(aside(f), before);
  await comesBack();
  assert.deepEqual(now(), stricter);
});

test("with the choice the current settings hold for the chats that differ, never more than those and never tier C", slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  const key = await other.shows(), choice = current(f, other);
  const done = confirmed(await again(f, other, key, { ...choice, operationId: "chosen" }));
  assert.ok(done.summary.endsWith(said), done.summary);
  const { entries } = await f.history();
  assert.equal(entries.filter(entry => entry.summary === done.summary).length, 1);
  // A repeat after a lost answer says the same, and is no other approval.
  const repeated = confirmed(await again(f, other, key, { ...choice, operationId: "chosen" }));
  assert.deepEqual([repeated.duplicate, repeated.summary], [true, done.summary]);
  refused(await again(f, other, key, { operationId: "chosen" }), "op_conflict");
  assert.equal(list(f, other), undefined);
  // Lower keeps its pause, Paused loses its tier C, Strict keeps its tier A, and the others
  // keep what was stored.
  await comesBack();
  assert.deepEqual(now(), chosen);
});

for (const [total, more] of [[1, 0], [32, 0], [40, 8]] as const) test(`the answer, the history and a repeat name the chats and count all ${total}`, slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [] });
  await f.restart(() => loses(f, other.id));
  // More than one computer lists at a time, so they are written as a loss writes them.
  const name = (at: number) => `${String(at).padStart(2, "0")} ${"long name ".repeat(4)}`.slice(0, 40).trim();
  sql(f, db => {
    for (let at = 0; at < total; at++) {
      db.prepare("INSERT INTO dash_own_aside VALUES (?, ?, 1, 1)").run(`chat-${at}`, other.id);
      db.prepare("INSERT INTO dash_own_differs VALUES (?, ?, 'loss', ?, 'B', 0, 1, 1)").run(`chat-${at}`, other.id, name(at));
    }
  });
  await f.restart();
  assert.equal(list(f, other)!.length, total);
  const key = await other.shows(), choice = current(f, other);
  const { summary } = confirmed(await again(f, other, key, { ...choice, operationId: "many" }));
  const named = Array.from({ length: total - more }, (_, at) => `${name(at)} (tier B at most, not paused)`).join(", ");
  assert.ok(summary.endsWith(` You chose the current settings for ${total} ${total === 1 ? "chat" : "chats"}, and the stricter ones from before were dropped: ` +
    `${named}${more ? ` and ${more} more` : ""}.`), summary);
  assert.equal((await f.history()).entries.filter(entry => entry.summary === summary).length, 1);
  assert.equal(confirmed(await again(f, other, key, { ...choice, operationId: "many" })).summary, summary);
  assert.deepEqual(aside(f), []);
});

test("the choice needs the same proof as the approval, and a refused one changes nothing", slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f), choice = current(f, other);
  const nothing = () => {
    assert.deepEqual(aside(f), before);
    assert.deepEqual(list(f, other), differing);
    assert.equal(f.machine(other.id)!.trust, "changed");
  };
  // It shows no key yet.
  refused(await again(f, other, f.machine(other.id)!.fingerprint, choice), "unavailable");
  const key = await other.shows();
  refused(await again(f, other, null, choice), "confirmation_required");
  refused(await again(f, other, "0000-0000-0000-0000-0000", choice), "conflict");
  nothing();
  // Without the proof of the sign-in the whole action is refused.
  const { app, session } = f;
  const body = json({ operationId: "stranger", expectedVersion: f.view().version, kind: "device", machineId: other.id, action: "accept_change", fingerprint: key, ...choice }, session.write);
  const { [proofHeader]: _, ...unsigned } = body.headers as Record<string, string>;
  assert.equal((await call(app, paths.intents, { ...body, headers: unsigned })).status, 401);
  nothing();
  // The approval and the choice are stored together or not at all.
  sql(f, db => db.exec("CREATE TRIGGER broken BEFORE INSERT ON dash_device_receipts BEGIN SELECT RAISE(ABORT, 'broken'); END"));
  refused(await again(f, other, key, choice), "failed");
  sql(f, db => db.exec("DROP TRIGGER broken"));
  nothing();
  // Without --lan nothing is approved, with or without it.
  const { pairing } = f.setup;
  await f.restart(() => { delete f.setup.pairing; });
  refused(await again(f, other, key, choice), "unavailable");
  assert.deepEqual(aside(f), before);
  await f.restart(() => { f.setup.pairing = pairing!; });
  nothing();
});

test("the page names the list that it showed, and never a chat or a value", slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f), key = await other.shows();
  for (const currentSettings of [true, false, "", "true", ["Both"], { chats: ["Both"] }, `${none}0`]) refused(await again(f, other, key, { currentSettings }), "invalid");
  const stale = async (choice: object) => {
    assert.match(refused(await again(f, other, key, choice), "stale").message, otherList);
    assert.equal(f.machine(other.id)!.trust, "changed");
  };
  await stale({ currentSettings: none });
  assert.deepEqual([aside(f), list(f, other)], [before, differing]);
  // Each part of the list counts: a value, a chat less, and the loss it is from.
  for (const change of ["tier = 'A' WHERE name = 'Both'", "paused = 1 WHERE name = 'Both'", "held = 0 WHERE name = 'Both'", "name = 'Other' WHERE name = 'Both'", "loss = 'another'"]) {
    const shown = current(f, other);
    sql(f, db => db.exec(`UPDATE dash_own_differs SET ${change}`));
    await f.restart();
    await other.shows();
    await stale(shown);
    assert.deepEqual(aside(f), before);
  }
  const shown = current(f, other);
  sql(f, db => db.exec("DELETE FROM dash_own_differs WHERE name = 'Lower'"));
  await f.restart();
  await other.shows();
  await stale(shown);
  assert.equal(list(f, other)!.length, 3);
  // With the list of now it goes.
  confirmed(await again(f, other, key, current(f, other)));
});

// Three lines refuse it, and each one does so without the other two.
for (const line of ["schema", "guard", "provider"]) test(`no other action takes the choice, by the ${line} alone, and no working session ends by the attempt`, slow, async t => {
  const { f, other, line: link } = await marked(t);
  await link.does({ grants: [grant(id(0), { left: 8 * hour })] });
  const machine = f.machine(other.id)!, { id: agent } = f.agent("Mallory");
  // A provider that takes everything, so only the guard before it can refuse.
  let reached = 0;
  const { devices } = f.app;
  const guard = f.app.sessions.guardDevices(f.app.tasks, { list: () => devices.list(), capability: () => devices.capability(),
    act: async () => { reached++; return { status: "confirmed", duplicate: false, version: 1, summary: "Done." }; } });
  for (const action of ["trust", "revoke", "forget", "own", "disown"] as const) {
    const intent = { kind: "device", machineId: other.id, action, fingerprint: machine.fingerprint, currentSettings: none, operationId: `op-${action}`, expectedVersion: 0 } as const;
    if (line === "schema") assert.deepEqual(parseIntent(intent), { problem: "This action is not valid." });
    refused(line === "schema" ? await f.submit(intent) : line === "guard" ? await guard.act(intent) : await devices.act(intent), "invalid");
    assert.deepEqual([f.agent("Mallory").id, f.agent("Mallory").session !== null, f.machine(other.id)!.trust, ownOf(f, other.id)], [agent, true, "paired", machine.own]);
  }
  assert.equal(reached, 0);
});

test("an approval that is not lost takes no choice", slow, async t => {
  const { f, other } = await marked(t);
  refused(await again(f, other, f.machine(other.id)!.fingerprint, { currentSettings: none }), "stale");
  assert.equal(ownOf(f, other.id).counts, true);
});

for (const first of ["without", "with"]) test(`a choice counts for one approval, after one ${first} it`, slow, async t => {
  const { f, other, comesBack, now } = await lost(t);
  const choice = current(f, other);
  confirmed(await again(f, other, await other.shows(), first === "with" ? choice : {}));
  const before = aside(f);
  // Lost once more, before a chat had a session here. Nothing is known about now.
  await f.restart(() => loses(f, other.id));
  assert.equal(list(f, other), undefined);
  const key = await other.shows();
  assert.match(refused(await again(f, other, key, choice), "stale").message, otherList);
  assert.equal(f.machine(other.id)!.trust, "changed");
  confirmed(await again(f, other, key));
  assert.deepEqual(aside(f), before);
  await comesBack();
  assert.deepEqual(now(), first === "with" ? chosen : stricter);
});

test("the choice for one computer leaves what is set for the chats of another one", slow, async t => {
  const { f, other } = await lost(t);
  const third = await liar(f, "d".repeat(32));
  // The same facts under another computer, whose approval is lost as well.
  await f.restart(() => loses(f, third.id));
  sql(f, db => {
    db.exec(`INSERT INTO dash_own_aside VALUES ('third', '${third.id}', 1, 1)`);
    db.exec(`INSERT INTO dash_own_differs VALUES ('third', '${third.id}', 'loss', 'Third', 'B', 0, 1, 1)`);
  });
  await f.restart();
  const theirs = ownOf(f, third.id).differing;
  assert.equal(theirs!.chats.length, 1);
  const key = await other.shows();
  refused(await again(f, other, key, current(f, third)), "stale");
  assert.ok(confirmed(await again(f, other, key, current(f, other))).summary.endsWith(said));
  assert.deepEqual(ownOf(f, third.id).differing, theirs);
  assert.deepEqual(aside(f).filter(row => row.key === "third"), [{ key: "third", lowered: 1, held: 1 }]);
});

test("another key and the recorded one that is only kept take no choice, and an accepted one ends it", slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f), choice = current(f, other);
  const another = await scripted(f.app.devices.port()!, { machine: other.id });
  await other.shows(another);
  const recorded = f.machine(other.id)!.fingerprint;
  const warning = () => { const { fingerprint, firstAt } = f.machine(other.id)!.identityWarning!; return { warning: { fingerprint, firstAt } }; };
  for (const fingerprint of [recorded, another.fingerprint]) {
    assert.equal(refused(await again(f, other, fingerprint, { ...warning(), ...choice }), "invalid").message, onlyAgain);
    assert.deepEqual([aside(f), list(f, other), f.machine(other.id)!.trust], [before, differing, "changed"]);
  }
  // Also when the recorded key shows itself again while the warning is open.
  await other.shows();
  assert.equal(refused(await again(f, other, recorded, { ...warning(), ...choice }), "invalid").message, onlyAgain);
  assert.deepEqual([aside(f), list(f, other), f.machine(other.id)!.trust], [before, differing, "changed"]);
  // To keep the recorded key approves nothing, so the choice is still there for the approval.
  confirmed(await again(f, other, recorded, warning()));
  assert.deepEqual([aside(f), list(f, other), f.machine(other.id)!.trust], [before, differing, "changed"]);
  assert.deepEqual(current(f, other), choice);
  await other.shows(another);
  confirmed(await again(f, other, another.fingerprint, warning()));
  assert.deepEqual([aside(f), list(f, other)], [before, undefined]);
});

test("when nothing differs the choice is not offered and is refused", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(id(0), { name: "Same", left: 8 * hour })] });
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Same").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Same").id, paused: true }));
  await f.restart(() => loses(f, other.id));
  assert.equal(list(f, other), undefined);
  const before = aside(f);
  assert.equal(before.length, 1);
  const key = await other.shows();
  assert.match(refused(await again(f, other, key, { currentSettings: none }), "stale").message, otherList);
  assert.equal(f.machine(other.id)!.trust, "changed");
  confirmed(await again(f, other, key));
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
  assert.equal(list(f, other), undefined);
  confirmed(await again(f, other, await other.shows()));
  const next = await open(f, other);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.inTime(only);
  assert.deepEqual(f.view().agents.map(item => item.name), ["Iris"]);
});

test("removing trust ends the choice, and pairing again brings nothing back", slow, async t => {
  const { f, other } = await lost(t);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
  assert.deepEqual([left(f), aside(f)], [0, []]);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "forget", fingerprint: null }));
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "trust", fingerprint: await other.shows() }));
  assert.equal(list(f, other), undefined);
});

// The statements of every build before this one, as git has them: records.ts saves a machine
// with an insert that updates, and own.ts deletes a row by its key before it inserts it.
const left = (f: Service) => sql(f, db => Number(db.prepare("SELECT COUNT(*) AS total FROM dash_own_differs").get()!.total));
function olderSaves(db: DatabaseSync, machine: string, change: Record<string, string | number | null>) {
  const row = { ...db.prepare("SELECT * FROM dash_device_machines WHERE machine = ?").get(machine)!, ...change };
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO dash_device_machines(${columns}) VALUES(${columns.map(() => "?")}) ON CONFLICT(machine) DO UPDATE SET ` +
    columns.slice(1).map(name => `${name}=excluded.${name}`).join(", ")).run(...Object.values(row));
}
const approval = { trust: "paired", seal: "of an earlier build", claimKey: null, claims: 0 };
for (const [what, writes, stays] of [
  ["approves it and loses the approval again", [approval, { trust: "changed", seal: null }], 0],
  ["approves it, and another key claims it before the next start", [approval, { claimKey: "f".repeat(64), claims: 1, claimedFirst: 1, claimedLast: 1 }], 0],
  ["accepts another key and loses that approval", [{ ...approval, fingerprint: "f".repeat(64) }, { trust: "changed", seal: null }], 0],
  ["only notes its last contact and its name", [{ lastContact: 5, name: "Renamed" }], 4]
] as [string, Record<string, string | number | null>[], number][]) test(`a row of one loss when an earlier build ${what}: ${stays ? "stays" : "ends"}`, slow, async t => {
  const { f, other } = await lost(t);
  const before = aside(f), choice = current(f, other);
  await f.restart(() => sql(f, db => { for (const change of writes) olderSaves(db, other.id, change); }));
  assert.equal(left(f), stays);
  assert.equal(list(f, other)?.length ?? 0, stays);
  assert.deepEqual(aside(f), before);
  if (what.startsWith("approves it and")) refused(await again(f, other, await other.shows(), choice), "stale");
});

test("a row ends with each kind of write of what is set aside for its chat, and with the machine", slow, async t => {
  const { f, other } = await lost(t);
  const key = (db: DatabaseSync, name: string) => String(db.prepare("SELECT key FROM dash_own_differs WHERE name = ?").get(name)!.key);
  const names = () => sql(f, db => db.prepare("SELECT name FROM dash_own_differs ORDER BY name").all().map(row => row.name));
  // An earlier build deletes, and may insert after that. The next two are of no known build.
  sql(f, db => db.prepare("DELETE FROM dash_own_aside WHERE key = ?").run(key(db, "Both")));
  assert.deepEqual(names(), ["Lower", "Paused", "Strict"]);
  sql(f, db => db.prepare("INSERT OR REPLACE INTO dash_own_aside VALUES (?, ?, 1, 1)").run(key(db, "Lower"), other.id));
  assert.deepEqual(names(), ["Paused", "Strict"]);
  sql(f, db => db.prepare("UPDATE dash_own_aside SET held = 1 WHERE key = ?").run(key(db, "Paused")));
  assert.deepEqual(names(), ["Strict"]);
  // Nor does a known build change the key and leave the approval lost.
  sql(f, db => db.prepare("UPDATE dash_device_machines SET fingerprint = 'another' WHERE machine = ?").run(other.id));
  assert.deepEqual(names(), []);
  sql(f, db => db.prepare("INSERT INTO dash_own_differs VALUES ('one', ?, 'loss', 'One', 'B', 0, 1, 1)").run(other.id));
  sql(f, db => db.prepare("DELETE FROM dash_device_machines WHERE machine = ?").run(other.id));
  assert.deepEqual(names(), []);
});
