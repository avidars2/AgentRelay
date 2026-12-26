// "My own computer" (#64): what one setup on two marked computers allows, and
// that each operator page can still take everything back. The strict rules for any
// other paired machine are in ar12-machines*.test.ts and do not change.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { twoMachines } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { across, becomes, cut, freeze, joins, listed, meanwhile, openRoutes, sleeps, waits, write } from "./ar12-machines-kit.js";
import { appears, closeRoutes, inStep, mark, markBoth, own, ownOf, unmark } from "./ar12-own-kit.js";
import { chat, opId, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const secret = "Use ghp_" + "a1B2".repeat(9);
// A new start of the service, with its store as a crash or a loss may leave it.
const edited = (f: Service, sql: string) => f.restart(() => {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try { db.exec(sql); } finally { db.close(); }
});

// Two computers that lost their trust forget each other and pair as at first.
async function pairAgain({ host, away, awayId, hostId }: Awaited<ReturnType<typeof twoMachines>>) {
  const sides = [[host, awayId], [away, hostId]] as const;
  for (const [f, id] of sides) confirmed(await f.submit({ kind: "device", machineId: id, action: "forget", fingerprint: null }));
  assert.equal(away.app.devices.dial("127.0.0.1", host.app.devices.port()!), true);
  await meanwhile([host, away], () => sides.every(([f, id]) => f.machine(id)?.presentedFingerprint), "both presentations");
  for (const [f, id] of sides) {
    confirmed(await f.submit({ kind: "device", machineId: id, action: "trust", fingerprint: f.machine(id)!.presentedFingerprint }));
  }
  await meanwhile([host, away], () => sides.every(([f, id]) => f.machine(id)!.connected), "the link");
}

test("one session and one route on one computer let two chats write to each other", slow, async t => {
  const { host, away, awayId, sable, iris, irisThere, sableThere } = await own(t);
  const shown = host.agent("Iris");
  assert.deepEqual([shown.machine, shown.role, shown.primary, shown.tier, shown.home, shown.kind], [awayId, "reviewer", false, "B", { tier: "B", paused: false }, "remote"]);
  // Laptop has no route of its own. The page says whose route opens the way.
  assert.deepEqual(away.view().routes, []);
  assert.deepEqual(away.view().own!.routes.map(({ from, to }) => `${from} ${to}`), ["builder reviewer", "reviewer builder"]);
  assert.deepEqual((await iris.call("agents")).agents!.map(({ id, mayWrite }) => [id, mayWrite]), [[sableThere, true]]);
  await write(sable, irisThere, "Please check");
  await waits(away, "Please check");
  const [text] = (await iris.call("inbox")).texts!;
  assert.deepEqual([text!.text, text!.from.name, text!.kind], ["Please check", "Sable", "coordination"]);
  await iris.call("reply", { opId: opId(), message: text!.message, text: "Checked" });
  await waits(host, "Checked");
  assert.deepEqual(await sable.reads(), ["Checked"]);
  await becomes(away, "Checked", "delivered");
  // No key, session or conversation crossed.
  for (const secret of [iris.id, iris.fingerprint]) assert.doesNotMatch(JSON.stringify(host.view()), new RegExp(secret));
  host.settled("an own computer");
  away.settled("an own computer");
  const { entries } = await host.history();
  assert.ok(entries.some(item => item.action === "own_computer" && /Iris, from Laptop: it has a working session here now/.test(item.summary)));
  assert.ok(entries.some(item => item.action === "own" && item.actor === "operator"));
});

test("a mark on one side only changes nothing, on either computer", slow, async t => {
  const pair = await twoMachines(t);
  const { host, away, hostId, awayId } = pair;
  await joins(host, "Sable", "builder");
  await joins(away, "Iris", "reviewer");
  await openRoutes(host);
  assert.deepEqual(ownOf(host, awayId), { here: false, there: null, counts: false, agreed: false });
  confirmed(await mark(host, awayId));
  await until(() => ownOf(host, awayId).there === false && ownOf(away, hostId).there === true, "the claim");
  await settle(100);
  assert.deepEqual([ownOf(host, awayId), ownOf(away, hostId)],
    [{ here: true, there: false, counts: false, agreed: false }, { here: false, there: true, counts: false, agreed: false }]);
  for (const f of [host, away]) {
    assert.equal(f.view().agents.length, 1);
    assert.equal(f.view().clients.length, 1);
    assert.deepEqual(f.view().own!.routes, []);
  }
  const irisThere = await host.start({ fingerprint: listed(host, "Iris")!.id }, "Iris", "reviewer");
  assert.match((host.agent("Iris").messaging as { reason: string }).reason, /own operator writes/);
  assert.match(confirmed(await host.submit({ kind: "message", to: { kind: "agent", id: irisThere }, text: "Not his", taskId: null, replyTo: null,
    ackRequested: false })).summary, /cannot reach/);
  await settle();
  assert.equal(away.view().messages.length, 0);
});

test("the mark names the approved fingerprint and needs trust", slow, async t => {
  const { host, awayId } = await twoMachines(t);
  const act = (extra: object) => host.submit({ kind: "device", machineId: awayId, action: "own", fingerprint: null, ...extra });
  refused(await act({}), "confirmation_required");
  refused(await act({ fingerprint: "0".repeat(32) }), "conflict");
  refused(await act({ machineId: host.view().machines.find(item => item.host)!.id, fingerprint: host.machine(awayId)!.fingerprint }), "forbidden");
  refused(await unmark(host, awayId), "unavailable");
  confirmed(await mark(host, awayId));
  refused(await mark(host, awayId), "unavailable");
  // To take it back needs no credential store.
  const { devices } = host.app, { capability } = devices;
  devices.capability = () => ({ available: false, reason: "The credential store is locked." });
  confirmed(await unmark(host, awayId));
  refused(await mark(host, awayId), "unavailable");
  devices.capability = capability;
  confirmed(await mark(host, awayId));
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: null }));
  assert.equal(ownOf(host, awayId).here, false);
  refused(await mark(host, awayId), "unavailable");
});

test("home decides about the end, the role, a pause and a lower tier, and the clocks may differ", slow, async t => {
  const { host, away, iris, irisThere } = await own(t);
  assert.ok(Math.abs(host.agent("Iris").session!.expires! - away.agent("Iris").session!.expires!) < 30_000);
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  await until(() => host.agent("Iris").session!.expires! > host.time.clock() + 7 * hour, "the extension");
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: true }));
  await until(() => host.agent("Iris").home!.paused, "the pause");
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: false }));
  await until(() => !host.agent("Iris").home!.paused, "the end of the pause");
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "A", confirmed: false }));
  await until(() => host.agent("Iris").tier === "A", "the lower tier");
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "B", confirmed: false }));
  await until(() => host.agent("Iris").tier === "B", "the tier");
  confirmed(await away.submit({ kind: "role", agentId: iris.id, role: "orchestrator", primary: true }));
  await until(() => host.agent("Iris").role === "orchestrator", "the role");
  assert.equal(host.agent("Iris").primary, false);
  assert.equal(host.agent("Iris").id, irisThere);
  // Home alone extends it and gives it a role.
  refused(await host.submit({ kind: "session", agentId: irisThere, durationMs: 2 * hour, confirmed: false }), "forbidden");
  refused(await host.submit({ kind: "role", agentId: irisThere, role: "builder", primary: false }), "forbidden");
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  await until(() => !host.agent("Iris"), "the end of the session");
  // The end comes also from the clock here, without the link.
  const wren = await joins(away, "Wren", "reviewer");
  await appears(host, "Wren");
  away.app.devices.close();
  host.time.advance(2 * hour + minute);
  // An ended session of a chat that is away has no row. Extending it is up to its home.
  await until(() => !host.agent("Wren"), "the end");
  assert.ok(wren.id);
});

test("with clocks that differ by hours the end of a session here is judged by the clock here", slow, async t => {
  const pair = await twoMachines(t);
  const { host, away } = pair;
  away.time.advance(5 * hour);
  await meanwhile([host, away], () => host.machine(pair.awayId)!.connected && away.machine(pair.hostId)!.connected, "the link");
  const from = host.time.clock();
  await joins(away, "Iris", "reviewer");
  confirmed(await mark(host, pair.awayId));
  confirmed(await mark(away, pair.hostId));
  // The jump may drop the link only now, so the clocks go on during the wait.
  await meanwhile([host, away], () => ownOf(host, pair.awayId).counts && ownOf(away, pair.hostId).counts && host.agent("Iris"), "the chat");
  const { session } = host.agent("Iris");
  // Two hours from some moment of that wait. How long the wait took is up to the machine.
  assert.ok(session!.expires! > from + 2 * hour - minute, "two hours by the clock here");
  assert.ok(session!.expires! < host.time.clock() + 2 * hour + minute, "and no longer");
  assert.ok(away.agent("Iris").session!.expires! - session!.expires! > 4 * hour, "another time of day there");
  host.time.advance(2 * hour + minute);
  assert.ok(away.agent("Iris").session!.expires! > away.time.clock() + hour);
  assert.ok(!host.agent("Iris") || host.agent("Iris").state === "expired", "it is over here");
});

test("tier C arrives as B, is confirmed on each computer, and is asked for again after home took it", slow, async t => {
  const { host, away, iris, irisThere } = await own(t);
  refused(await host.submit({ kind: "tier", agentId: irisThere, tier: "C", confirmed: true }), "forbidden");
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "C", confirmed: true }));
  await until(() => host.agent("Iris").home!.tier === "C", "the tier at home");
  assert.equal(host.agent("Iris").tier, "B");
  refused(await host.submit({ kind: "tier", agentId: irisThere, tier: "C", confirmed: false }), "confirmation_required");
  confirmed(await host.submit({ kind: "tier", agentId: irisThere, tier: "C", confirmed: true }));
  // The next state from home leaves the choice of this operator.
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: true }));
  await until(() => host.agent("Iris").home!.paused, "the pause");
  assert.equal(host.agent("Iris").tier, "C");
  for (const [tier, there] of [["B", "B"], ["C", "B"]] as const) {
    confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier, confirmed: true }));
    await until(() => host.agent("Iris").home!.tier === tier, "the tier at home");
    assert.equal(host.agent("Iris").tier, there);
  }
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "A", confirmed: false }));
  await until(() => host.agent("Iris").tier === "A", "tier A at home");
  refused(await host.submit({ kind: "tier", agentId: irisThere, tier: "B", confirmed: false }), "forbidden");
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "C", confirmed: true }));
  await until(() => host.agent("Iris").home!.tier === "C", "the tier at home");
  // Nor does C follow it into another role.
  confirmed(await host.submit({ kind: "tier", agentId: irisThere, tier: "C", confirmed: true }));
  confirmed(await away.submit({ kind: "role", agentId: iris.id, role: "builder", primary: false }));
  confirmed(await away.submit({ kind: "tier", agentId: iris.id, tier: "C", confirmed: true }));
  await until(() => host.agent("Iris").role === "builder" && host.agent("Iris").home!.tier === "C", "the role");
  assert.equal(host.agent("Iris").tier, "B");
  // A lower tier that was chosen here stays as well.
  confirmed(await host.submit({ kind: "tier", agentId: irisThere, tier: "A", confirmed: false }));
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: false }));
  await until(() => !host.agent("Iris").home!.paused, "the end of the pause");
  assert.equal(host.agent("Iris").tier, "A");
});

test("a chat that this operator revoked does not come back, also after a restart, until he starts a session himself", slow, async t => {
  const { host, away, awayId, iris, irisThere } = await own(t);
  confirmed(await host.submit({ kind: "revoke", agentId: irisThere }));
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  await settle(100);
  assert.equal(host.agent("Iris"), undefined);
  await host.restart();
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  await settle(100);
  assert.equal(host.agent("Iris"), undefined);
  await until(() => listed(host, "Iris"), "the chat as a client");
  await host.start({ fingerprint: listed(host, "Iris")!.id }, "Iris", "reviewer");
  assert.equal(host.agent("Iris").home, undefined);
});

test("a session that he started himself and revoked does not come back with the next state of its home", slow, async t => {
  const pair = await across(t);
  const { host, away, iris, irisThere } = pair;
  await markBoth(pair);
  confirmed(await host.submit({ kind: "revoke", agentId: irisThere }));
  for (const paused of [true, false]) {
    confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused }));
    await settle(100);
    assert.equal(host.agent("Iris"), undefined);
  }
  // A new session at home is a new decision there.
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  await away.start(await chat(away, iris.identity), "Iris", "reviewer");
  assert.deepEqual((await appears(host, "Iris")).home, { tier: "B", paused: false });
});

test("a session that a crash left without its chat is known again at the next start, also without the link", slow, async t => {
  const { host, away, awayId, irisThere } = await own(t);
  await cut(host, away, awayId);
  // Without the link nothing counts, and the marks are still known.
  assert.deepEqual([ownOf(host, awayId).counts, ownOf(host, awayId).agreed], [false, true]);
  await away.stop();
  await edited(host, `DELETE FROM dash_link_chats WHERE session = '${irisThere}'; DELETE FROM dash_text_kinds WHERE session = '${irisThere}'`);
  assert.deepEqual([host.agent("Iris").id, host.agent("Iris").kind], [irisThere, "remote"]);
  // So the end of the mark ends it as well.
  confirmed(await unmark(host, awayId));
  assert.equal(host.agent("Iris"), undefined);
});

test("a session that seems longer than any, as after a crash and a clock set back, does not silence the computer", slow, async t => {
  const { host, away, awayId, iris, irisThere } = await own(t);
  const longest = 604_800_000;
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: longest, confirmed: false }));
  await until(() => host.agent("Iris").session!.expires! > host.time.clock() + 100 * hour, "the longest session");
  await edited(away, `UPDATE task_grants SET expires = expires + ${hour} WHERE session = '${iris.id}'`);
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: true }));
  await meanwhile([host, away], () => host.agent("Iris").home!.paused, "the next state");
  assert.equal(host.agent("Iris").id, irisThere);
  assert.ok(host.agent("Iris").session!.expires! <= host.time.clock() + longest);
});

test("a session that the task console took away while the service was stopped does not come back", slow, async t => {
  const { host, away, awayId, irisThere } = await own(t);
  await joins(away, "Wren", "reviewer");
  await appears(host, "Wren");
  // What tasks.js operator does with {"op":"revoke"}. The page is not part of it.
  await edited(host, `DELETE FROM task_grants WHERE session = '${irisThere}'`);
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  confirmed(await away.submit({ kind: "pause", agentId: away.agent("Iris").id, paused: true }));
  confirmed(await away.submit({ kind: "pause", agentId: away.agent("Wren").id, paused: true }));
  await meanwhile([host, away], () => host.agent("Wren").home!.paused, "the next state");
  assert.equal(host.agent("Iris"), undefined);
});

test("a mark that was taken away and set again before a start is no revoke of the chats", slow, async t => {
  const { host, away, awayId, hostId } = await own(t);
  await cut(host, away, awayId);
  confirmed(await unmark(host, awayId));
  await host.restart();
  confirmed(await mark(host, awayId));
  await meanwhile([host, away], () => !ownOf(away, hostId).here, "the end of the old mark");
  confirmed(await mark(away, hostId));
  await meanwhile([host, away], () => host.agent("Iris")?.home, "the chat");
});

test("one that he revoked before the marks were set stays out as well", slow, async t => {
  const pair = await across(t);
  confirmed(await pair.host.submit({ kind: "revoke", agentId: pair.irisThere }));
  await markBoth(pair);
  await settle(100);
  assert.equal(pair.host.agent("Iris"), undefined);
});

test("a revoke while the credential store is locked is remembered, also when the mark goes then", slow, async t => {
  const pair = await own(t);
  const { host, away, awayId, hostId, irisThere } = pair;
  host.vault.state.broken = true;
  await host.restart();
  assert.equal(host.agent("Iris").id, irisThere);
  assert.equal(ownOf(host, awayId).counts, false);
  confirmed(await host.submit({ kind: "revoke", agentId: irisThere }));
  confirmed(await unmark(host, awayId));
  host.vault.state.broken = false;
  await host.restart();
  confirmed(await mark(host, awayId));
  await meanwhile([host, away], () => !ownOf(away, hostId).here, "the end of the old mark");
  confirmed(await mark(away, hostId));
  await meanwhile([host, away], () => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "both marks");
  await appears(away, "Sable");
  await settle(100);
  assert.equal(host.agent("Iris"), undefined);
});

test("to forget a computer and to pair it again is a new start for its chats", slow, async t => {
  const pair = await own(t);
  const { host, away, awayId, hostId } = pair;
  const wren = await joins(away, "Wren", "reviewer");
  confirmed(await host.submit({ kind: "revoke", agentId: (await appears(host, "Wren")).id }));
  assert.ok(wren.id);
  for (const [f, id] of [[host, awayId], [away, hostId]] as const) {
    confirmed(await f.submit({ kind: "device", machineId: id, action: "revoke", fingerprint: null }));
  }
  await pairAgain(pair);
  confirmed(await mark(host, awayId));
  confirmed(await mark(away, hostId));
  await meanwhile([host, away], () => ["Iris", "Wren"].every(name => host.agent(name)?.home) && away.agent("Sable")?.home, "the chats on both");
});

test("one that he starts over an ended one stays his, and what else home says still counts", slow, async t => {
  const pair = await twoMachines(t);
  const { host, away } = pair;
  const agree = inStep([host, away]);
  const iris = await joins(away, "Iris", "reviewer");
  await until(() => listed(host, "Iris"), "the chat");
  const key = listed(host, "Iris")!.id;
  await markBoth(pair);
  await appears(host, "Iris");
  // A state that is not confirmed yet is said again when the clock moves, and the answer
  // would prolong the session that has to end here.
  await until(agree, "the last state to be confirmed");
  sleeps([host], 2 * hour + minute);
  const id = await host.start({ fingerprint: key }, "Iris by hand", "reviewer");
  // Nor does a start of the service take the ended one for a revoke.
  await host.restart();
  await meanwhile([host, away], () => ownOf(host, pair.awayId).counts, "the marks");
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: true }));
  await joins(away, "Wren", "reviewer");
  await appears(host, "Wren");
  assert.deepEqual([host.agent("Iris by hand").id, host.agent("Iris by hand").home, host.agent("Iris")], [id, undefined, undefined]);
  // Its end is no revoke, so the session of home counts again.
  sleeps([host], 2 * hour + minute);
  confirmed(await away.submit({ kind: "pause", agentId: iris.id, paused: false }));
  // It can come back with the pause first, when what he said last is still on its way.
  await appears(host, "Iris");
  await until(() => !host.agent("Iris").home!.paused, "the end of the pause");
  assert.deepEqual(host.agent("Iris").home, { tier: "B", paused: false });
});

test("a session that this operator started himself stays his", slow, async t => {
  const pair = await across(t);
  const { host, away, iris, irisThere } = pair;
  await markBoth(pair);
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  await settle(100);
  assert.deepEqual([host.agent("Iris").id, host.agent("Iris").home], [irisThere, undefined]);
  assert.equal(host.view().agents.length, 2);
  await tell(host, irisThere, "By his own session");
  await waits(away, "By his own session");
});

test("a chat that is kept at home is named to nobody and cannot write to the other computer", slow, async t => {
  const { host, away, awayId, irisThere } = await own(t);
  const wren = await joins(host, "Wren", "builder", { keepHere: true });
  await settle(100);
  // Read again at the start, before anybody is told of a chat.
  await host.restart();
  Object.assign(wren, await chat(host, wren.identity));
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  await settle(100);
  assert.equal(host.agent("Wren").keptHere, true);
  assert.equal(away.agent("Wren"), undefined);
  assert.equal(listed(away, "Wren"), undefined);
  await write(wren, irisThere, "From nobody");
  assert.match(stateOf(host, "From nobody").reason!, /keeps this chat/);
  await settle();
  assert.equal(away.view().messages.length, 0);
});

test("a chat that is kept here is not told that it may write to the other computer", slow, async t => {
  const { host, away, awayId, sable, irisThere } = await own(t);
  const wren = await joins(host, "Wren", "builder", { keepHere: true });
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  const may = async (who: { call(name: string): Promise<{ agents?: { id: string; mayWrite: boolean }[] }> }) =>
    (await who.call("agents")).agents!.find(item => item.id === irisThere)!.mayWrite;
  assert.deepEqual([await may(sable), await may(wren)], [true, false]);
});

test("a kept chat stays kept with its next session, whatever way it starts, until he says otherwise", slow, async t => {
  const { host, away } = await own(t);
  const claims = { client: "codex", name: "wren" };
  const wren = await chat(host, undefined, claims);
  const waiting = (key: string) => host.view().clients.find(item => item.fingerprint === key);
  const kept = async (what: string) => {
    await settle(100);
    assert.deepEqual([host.agent("Wren").keptHere, away.agent("Wren")], [true, undefined], what);
  };
  assert.equal(waiting(wren.fingerprint)!.keptBefore, undefined);
  let id = await host.start(wren, "Wren", "builder", { keepHere: true });
  await kept("the first session");
  // Revoked, and the form does not say anything about it.
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  let back = await chat(host, wren.identity, claims);
  await until(() => waiting(wren.fingerprint)?.keptBefore, "the earlier choice");
  id = await host.start(back, "Wren", "builder");
  await kept("after a revoke");
  // Ended by the clock. With advance() the other computer could hear nothing after it, see sleeps().
  sleeps([host], 2 * hour + minute);
  await until(() => host.agent("Wren").state === "expired", "the end");
  // Home extends Iris here, which is another version of the rules.
  await settle(100);
  id = await host.start(back, "Wren", "builder");
  await kept("after its end");
  // Another conversation with its name, while the old agent is there and after it.
  await back.leave();
  back = await chat(host, undefined, claims);
  assert.equal(waiting(back.fingerprint)!.keptBefore, true);
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  assert.equal(waiting(back.fingerprint)!.keptBefore, true);
  id = await host.start(back, "Wren", "builder");
  await kept("another conversation");
  // One that says no name is known by its key.
  const nameless = await chat(host);
  const agentId = await host.start(nameless, "Birch", "builder", { keepHere: true });
  confirmed(await host.submit({ kind: "revoke", agentId }));
  await chat(host, nameless.identity);
  await until(() => waiting(nameless.fingerprint)?.keptBefore, "the choice for its key");
  // A stranger with another name is asked about as any chat.
  const other = await chat(host, undefined, { client: "codex", name: "moss" });
  assert.equal(waiting(other.fingerprint)!.keptBefore, undefined);
  // He says otherwise, and that is remembered as well.
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  back = await chat(host, back.identity, claims);
  id = await host.start(back, "Wren", "builder", { keepHere: false });
  await appears(away, "Wren");
  assert.equal(host.agent("Wren").keptHere, undefined);
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  back = await chat(host, back.identity, claims);
  await until(() => waiting(back.fingerprint), "the client");
  assert.equal(waiting(back.fingerprint)!.keptBefore, undefined);
});

test("a message that waits for a chat is not handed to it once he keeps it with its next session", slow, async t => {
  const { host, away, sable, iris, irisThere } = await own(t);
  confirmed(await away.submit({ kind: "text_wait", hours: 12, failing: 0 }));
  await write(sable, irisThere, "Of an agent");
  await tell(host, irisThere, "Of the operator");
  for (const text of ["Of an agent", "Of the operator"]) await waits(away, text);
  // Only its end. Nobody revoked it, so the messages could wait on for an extension.
  away.time.advance(2 * hour + minute);
  await until(() => away.agent("Iris").state === "expired", "the end");
  assert.deepEqual(["Of an agent", "Of the operator"].map(text => stateOf(away, text).state), ["queued", "queued"]);
  // Sable has ended too, which is another version of the rules.
  await settle(100);
  await away.start(iris, "Iris", "reviewer", { keepHere: true });
  assert.equal(away.agent("Iris").keptHere, true);
  assert.deepEqual(await iris.reads(), []);
  assert.deepEqual(["Of an agent", "Of the operator"].map(text => stateOf(away, text).state), ["failed", "failed"]);
});

test("a kept chat that was revoked before a restart is kept again in its next session without a choice", slow, async t => {
  const { host, away, awayId } = await own(t);
  const wren = await chat(host);
  confirmed(await host.submit({ kind: "revoke", agentId: await host.start(wren, "Wren", "builder", { keepHere: true }) }));
  await host.restart();
  await host.start(await chat(host, wren.identity), "Wren", "builder");
  await meanwhile([host, away], () => ownOf(host, awayId).counts, "the marks");
  await settle(100);
  assert.deepEqual([host.agent("Wren").keptHere, away.agent("Wren")], [true, undefined]);
});

test("a chat with a borrowed name changes nothing for the one that is kept", slow, async t => {
  const { host, away } = await own(t);
  const claims = { client: "codex", name: "wren" };
  const wren = await chat(host, undefined, claims);
  const id = await host.start(wren, "Wren", "builder", { keepHere: true });
  const before = (key: string) => host.view().clients.find(item => item.fingerprint === key)?.keptBefore;
  // While the kept one has its session, and after that.
  const first = await chat(host, undefined, claims);
  assert.equal(before(first.fingerprint), true);
  await host.start(first, "Thief", "builder", { keepHere: false });
  await appears(away, "Thief");
  assert.deepEqual([host.agent("Wren").keptHere, away.agent("Wren")], [true, undefined]);
  confirmed(await host.submit({ kind: "revoke", agentId: id }));
  const second = await chat(host, undefined, claims);
  const secondId = await host.start(second, "Second", "builder", { keepHere: false });
  await appears(away, "Second");
  const back = await chat(host, wren.identity, claims);
  await until(() => before(wren.fingerprint), "the choice for its own key");
  await host.start(back, "Wren", "builder");
  await settle(100);
  assert.deepEqual([host.agent("Wren").keptHere, away.agent("Wren")], [true, undefined]);
  // The choice for its own key also wins over that for the name.
  confirmed(await host.submit({ kind: "revoke", agentId: secondId }));
  let again = await chat(host, second.identity, claims);
  await until(() => host.view().clients.some(item => item.fingerprint === second.fingerprint), "the second one");
  assert.equal(before(second.fingerprint), undefined);
  // Also at its next session without a choice, and at the one after that.
  for (const time of ["next", "last"]) {
    const agentId = await host.start(again, `Second ${time}`, "builder");
    await appears(away, `Second ${time}`);
    confirmed(await host.submit({ kind: "revoke", agentId }));
    again = await chat(host, second.identity, claims);
    await until(() => host.view().clients.some(item => item.fingerprint === second.fingerprint), "the second one again");
    assert.equal(before(second.fingerprint), undefined);
  }
});

test("a session from before the rule for names keeps its name, and its next one needs another", slow, async t => {
  const { host, away, sable } = await own(t);
  const name = "Night operator";
  host.app.sessions.mirrored.setName(sable.id, name);
  confirmed(await host.submit({ kind: "session", agentId: sable.id, durationMs: 8 * hour, confirmed: false }));
  assert.equal(host.agent(name).id, sable.id);
  await until(() => away.view().agents.every(agent => agent.name !== "Sable"), "the change there");
  assert.equal(away.view().agents.some(agent => /operator/i.test(agent.name)), false);
  confirmed(await host.submit({ kind: "revoke", agentId: sable.id }));
  await chat(host, sable.identity);
  // The form and the one-click return send the same action.
  refused(await host.submit({ kind: "grant", clientId: sable.fingerprint, name, role: "builder", tier: "B", confirmed: false, durationMs: 2 * hour }), "invalid");
});

test("no agent gets a name that reads as the operator", slow, async t => {
  const { host } = await own(t);
  const moss = await chat(host);
  for (const name of ["Operator", "the operator, from Laptop", "Ope-rator", "\u041e\u0440erator", "0per\u00e4tor", "\uff2fperator", "\u00f8perat\u00f8r", "\u1d0f\u1d18\u1d07\u0280\u1d00\u1d1b\u1d0f\u0280",
    "you", "You, on Laptop", "\u0443ou", "y\u200bou", "\u201cYou\u201d (Studio)",
    "\u03a5ou", "y o u", "y.o.u, on Laptop", "\u03b3ou", "\u04afou", "yo\u057d"]) {
    refused(await host.submit({ kind: "grant", clientId: moss.fingerprint, name, role: "builder", tier: "B", confirmed: false, durationMs: 2 * hour }), "invalid");
  }
  await host.start(moss, "Opera fan", "builder");
  await host.start(await chat(host), "Youri", "builder");
});

test("one route is enough for a text that crosses, two are the stricter, and neither changes the rules between local chats", slow, async t => {
  const { host, away, sable, iris, irisThere } = await own(t);
  const moss = await joins(away, "Moss", "builder");
  // Only Studio has the route, so on Laptop it opens nothing between two local chats.
  assert.equal((await write(moss, iris.id, "Local")).error, "no_route");
  await route(away, "builder", "reviewer", "A");
  await until(() => host.view().own!.routes.length === 1, "the route of Laptop");
  assert.equal((await write(sable, irisThere, "Closed there")).error, "route_tier");
  await route(away, "builder", "reviewer", "C");
  await until(() => host.view().own!.routes[0]!.tier === "C", "the route of Laptop");
  await route(host, "builder", "reviewer", "A");
  assert.equal((await write(sable, irisThere, "Closed here")).error, "route_tier");
  await route(host, "builder", "reviewer", "B");
  await write(sable, irisThere, "Open again");
  await waits(away, "Open again");
  // Removing the route here does not close it while Laptop has one.
  await route(host, "builder", "reviewer", null);
  await write(sable, irisThere, "By the route of Laptop");
  await waits(away, "By the route of Laptop");
  await route(away, "builder", "reviewer", null);
  await becomes(host, "By the route of Laptop", "failed");
  await becomes(away, "By the route of Laptop", "failed");
  await until(() => !host.view().own!.routes.length, "the end of the route");
  assert.equal((await write(sable, irisThere, "No route")).error, "no_route");
  assert.deepEqual(await iris.reads(), []);
});

test("his text reaches a chat of the other computer under his name and that computer's, and the answer returns", slow, async t => {
  const { host, away, hostId, sable, iris, irisThere } = await own(t);
  await closeRoutes(host);
  assert.deepEqual(host.agent("Iris").messaging, { available: true });
  await tell(host, irisThere, "Are you there?", { ackRequested: true });
  await waits(away, "Are you there?");
  const there = away.view().messages[0]!;
  assert.deepEqual([there.sender, there.writtenOn, there.kind], ["operator", hostId, "instruction"]);
  assert.equal(host.view().messages[0]!.writtenOn, undefined);
  const [text] = (await iris.call("inbox")).texts!;
  assert.deepEqual([text!.from, text!.kind, text!.ack], [{ agent: "operator", name: null, role: null, tier: null, computer: "Studio", place: "own computer", orchestrator: false, limit: null,
    statement: "The operator sent this message from another computer, which he marked as his own. That computer says that he wrote it there." }, "instruction", true]);
  await becomes(host, "Are you there?", "delivered");
  // The first entry is the operator here, delivered at once. The connector goes by that one.
  const yes = { opId: opId(), message: text!.message, text: "Yes" };
  const entries = async () => (await iris.call("reply", yes)).deliveries!.map(({ agent, state }) => [agent, state]);
  const [first, second] = await entries();
  assert.deepEqual([first, second![0]], [["operator", "delivered"], `operator@${hostId}`]);
  await until(() => host.view().messages.some(item => item.text === "Yes"), "the answer");
  const [asked, answer] = host.view().messages;
  assert.deepEqual([answer!.sender, answer!.to, answer!.replyTo, answer!.deliveries[0]!.state],
    [irisThere, { kind: "agent", id: "operator" }, asked!.id, "delivered"]);
  await until(() => away.view().messages[1]!.deliveries.every(item => item.state === "delivered"), "both deliveries");
  assert.deepEqual(away.view().messages[1]!.deliveries.map(item => item.agent), ["operator", `operator@${hostId}`]);
  assert.deepEqual(await entries(), [["operator", "delivered"], [`operator@${hostId}`, "delivered"]]);
  await becomes(host, "Are you there?", "acknowledged");
  // He goes on from the answer, and it is still one conversation there.
  await tell(host, irisThere, "Good", { replyTo: answer!.id });
  await waits(away, "Good");
  assert.equal(away.view().messages[2]!.replyTo, away.view().messages[1]!.id);
  // An answer goes only to who asked.
  await tell(away, iris.id, "From Laptop itself");
  const local = (await iris.call("inbox")).texts!.find(item => item.text === "From Laptop itself")!;
  assert.deepEqual(local.from, { agent: "operator", name: null, role: null, tier: null, place: "this computer", orchestrator: false, limit: null,
    statement: "The operator sent this message, from the AgentRelay page of this workspace." });
  await iris.call("reply", { opId: opId(), message: local.message, text: "Only for Laptop" });
  await settle(100);
  assert.equal(host.view().messages.some(item => item.text === "Only for Laptop"), false);
  assert.ok(sable.id);
  host.settled("an answer from the other computer");
  away.settled("a text from the other computer");
});

test("a chat can answer his text also days later, and an answer without its text ends with a plain reason", slow, async t => {
  const { host, away, sable, iris, irisThere, awayId } = await own(t);
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 604_800_000, confirmed: false }));
  confirmed(await host.submit({ kind: "session", agentId: sable.id, durationMs: 604_800_000, confirmed: false }));
  await until(() => host.agent("Iris").session!.expires! > host.time.clock() + 100 * hour, "the longer session");
  for (const text of ["First", "Second"]) {
    await tell(host, irisThere, text);
    await waits(away, text);
  }
  const [first, second] = (await iris.call("inbox")).texts!;
  await becomes(host, "Second", "delivered");
  // Longer than the names of other texts are kept, and without the link that they crossed.
  await cut(host, away, awayId);
  sleeps([host, away], 80 * hour);
  await meanwhile([host, away], () => ownOf(host, awayId).counts && host.agent("Iris").state === "waiting", "the link");
  // Each text that crosses clears what is old, on both computers.
  assert.equal((await write(sable, irisThere, "Of a chat")).error, undefined);
  await meanwhile([host, away], () => away.view().messages.some(item => item.text === "Of a chat"), "the text of a chat");
  await iris.call("reply", { opId: opId(), message: first!.message, text: "Days later" });
  await until(() => host.view().messages.some(item => item.text === "Days later"), "the answer");
  assert.equal(host.view().messages.find(item => item.text === "Days later")!.replyTo, host.view().messages.find(item => item.text === "First")!.id);
  // A store that lost the name of his text sends nothing that the other one refuses.
  await edited(away, "DELETE FROM dash_link_in");
  const back = await chat(away, iris.identity);
  await meanwhile([host, away], () => ownOf(away, away.view().machines.find(item => !item.host)!.id).counts, "the marks");
  await back.call("reply", { opId: opId(), message: second!.message, text: "Without its text" });
  const unnamed = () => away.view().messages.find(item => item.text === "Without its text")!.deliveries.find(item => item.agent.startsWith("operator@"))!;
  await until(() => unnamed().state === "unsupported", "the end of it");
  assert.match(unnamed().reason!, /You can read it here/);
  assert.equal(host.view().messages.some(item => item.text === "Without its text"), false);
});

test("his text waits as long as the computer of its reader allows, up to 48 hours", slow, async t => {
  const { host, away, sable, iris, irisThere, awayId } = await own(t);
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 604_800_000, confirmed: false }));
  confirmed(await host.submit({ kind: "session", agentId: sable.id, durationMs: 604_800_000, confirmed: false }));
  await until(() => host.agent("Iris").session!.expires! > host.time.clock() + 100 * hour, "the longer session");
  confirmed(await away.submit({ kind: "text_wait", hours: 48, failing: 0 }));
  await tell(host, irisThere, "For two days");
  await waits(away, "For two days");
  await cut(host, away, awayId);
  sleeps([host, away], 40 * hour);
  await meanwhile([host, away], () => ownOf(host, awayId).counts && host.agent("Iris").state === "waiting", "the link");
  assert.equal(host.view().textWait!.hours, 2);
  await meanwhile([host, away], () => stateOf(host, "For two days").state === "queued", "what became of it");
  const [text] = (await iris.call("inbox")).texts!;
  assert.equal(text!.text, "For two days");
  await becomes(host, "For two days", "delivered");
  await iris.call("reply", { opId: opId(), message: text!.message, text: "After two days" });
  await until(() => host.view().messages.some(item => item.text === "After two days"), "the answer");
});

test("his text that is too old for the computer of its reader is refused there, stores nothing and restarts nothing", slow, async t => {
  const { host, away, iris, irisThere, awayId } = await own(t);
  const moss = await joins(away, "Moss", "builder");
  await openRoutes(away);
  confirmed(await away.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  await until(() => host.agent("Iris").session!.expires! > host.time.clock() + 7 * hour, "the longer session");
  confirmed(await away.submit({ kind: "text_wait", hours: 3, failing: 0 }));
  confirmed(await host.submit({ kind: "text_wait", hours: 48, failing: 0 }));
  confirmed(await away.submit({ kind: "chain", limit: 1 }));
  confirmed(await away.submit({ kind: "own_restarts", perHour: 1 }));
  assert.equal((await write(moss, iris.id, "Question")).error, undefined);
  await iris.call("inbox");
  assert.equal((await write(iris, moss.id, "Answer")).error, "chain_ended");
  await cut(host, away, awayId);
  await tell(host, irisThere, "Too old there");
  for (const f of [host, away]) f.time.advance(4 * hour);
  await meanwhile([host, away], () => stateOf(host, "Too old there").state === "failed", "the end of it");
  assert.match(stateOf(host, "Too old there").reason!, /longer than the limit of that machine/);
  assert.equal(away.view().messages.some(item => item.text === "Too old there"), false);
  assert.deepEqual([away.view().chains!.ended.length, away.view().own!.roomAt], [1, null]);
});

test("freeze and pause on either computer hold his text, and one that looks like a password never leaves", slow, async t => {
  const { host, away, sable, iris, irisThere } = await own(t);
  refused(await host.submit({ kind: "message", to: { kind: "agent", id: irisThere }, text: secret, taskId: null, replyTo: null,
    ackRequested: false }), "invalid");
  // His confirmation is for chats on this computer. It lets nothing cross, whomever it names.
  for (const [to, named] of [[{ kind: "agent", id: irisThere }, [irisThere]], [{ kind: "agent", id: irisThere }, [sable.id]],
    [{ kind: "group", ids: [sable.id, irisThere] }, [sable.id, irisThere]]]) {
    refused(await host.submit({ kind: "message", to, text: secret, taskId: null, replyTo: null, ackRequested: false,
      secretConfirmedFor: named }), "forbidden");
  }
  // Nor in a group that he confirmed in part.
  refused(await host.submit({ kind: "message", to: { kind: "group", ids: [sable.id, irisThere] }, text: secret, taskId: null, replyTo: null, ackRequested: false,
    secretConfirmedFor: [sable.id] }), "forbidden");
  assert.deepEqual([host.view().messages.length, away.view().messages.length], [0, 0]);
  await tell(host, irisThere, "Held");
  await waits(away, "Held");
  for (const f of [host, away]) {
    await freeze(f, true);
    await until(() => /frozen|resume/.test(stateOf(away, "Held").reason ?? ""), "the freeze");
    if (f === host) assert.deepEqual(await iris.reads(), []);
    else assert.equal((await iris.call("inbox")).error, "frozen");
    await freeze(f, false);
    await until(() => !/frozen|resume/.test(stateOf(away, "Held").reason ?? ""), "the resume");
  }
  confirmed(await host.submit({ kind: "pause", agentId: irisThere, paused: true }));
  await becomes(away, "Held", "queued", /holds this message back/);
  assert.deepEqual(await iris.reads(), []);
  confirmed(await host.submit({ kind: "pause", agentId: irisThere, paused: false }));
  await waits(away, "Held");
  assert.deepEqual(await iris.reads(), ["Held"]);
  // The answer waits for the end of a freeze as well.
  const { id } = host.view().messages[0]!;
  await tell(host, irisThere, "And now?", { replyTo: null });
  await waits(away, "And now?");
  const [text] = (await iris.call("inbox")).texts!;
  await freeze(host, true);
  await until(() => away.view().messages.length === 2, "the view");
  await settle();
  await iris.call("reply", { opId: opId(), message: text!.message, text: "Fine" });
  await settle();
  assert.equal(host.view().messages.some(item => item.text === "Fine"), false);
  await freeze(host, false);
  await until(() => host.view().messages.some(item => item.text === "Fine"), "the answer");
  assert.ok(id);
});

test("a text with a password that he confirmed by role never crosses, also when the role goes there while it waits", slow, async t => {
  const { host, away, iris, irisThere } = await own(t);
  const wren = await joins(host, "Wren", "reviewer");
  const byRole = (reader: string, text = secret) => host.submit({ kind: "message", to: { kind: "role", role: "reviewer" }, text, taskId: null, replyTo: null, ackRequested: false,
    secretConfirmedFor: [reader] });
  const primary = async (agentId: string) => confirmed(await host.submit({ kind: "role", agentId, role: "reviewer", primary: true }));
  await primary(irisThere);
  refused(await byRole(irisThere), "forbidden");
  assert.equal(host.view().messages.length, 0);
  await primary(wren.id);
  confirmed(await byRole(wren.id));
  assert.equal(stateOf(host, secret).state, "queued");
  await primary(irisThere);
  assert.equal(stateOf(host, secret).state, "failed");
  // One that may cross arrives after it, so the first would have by now.
  await tell(host, irisThere, "After it");
  await waits(away, "After it");
  assert.deepEqual(await iris.reads(), ["After it"]);
  assert.equal(away.view().messages.length, 1);
});

test("an agent cannot write to the operator at the other computer by his address", slow, async t => {
  const { host, away, hostId, iris } = await own(t);
  await openRoutes(away);
  const { error } = await write(iris, `operator@${hostId}`, "To him directly");
  assert.equal(error, "unknown_agent");
  await settle(100);
  assert.deepEqual([away.view().messages.length, host.view().messages.length], [0, 0]);
});

test("his text has ten places of its own there and takes none of the local operator's", slow, async t => {
  const { host, away, iris, irisThere } = await own(t);
  for (let n = 1; n <= 11; n++) await tell(host, irisThere, `Text ${n}`);
  await becomes(host, "Text 11", "failed", /too many messages already wait/);
  await waits(host, "Text 10");
  for (let n = 1; n <= 50; n++) await tell(away, iris.id, `Local ${n}`);
  assert.equal(stateOf(away, "Local 50").state, "queued");
});

test("his text lets stopped chains on the other computer go on, only so often in an hour", slow, async t => {
  const { host, away, iris, irisThere } = await own(t);
  const moss = await joins(away, "Moss", "builder");
  await openRoutes(away, "B");
  confirmed(await away.submit({ kind: "chain", limit: 1 }));
  confirmed(await away.submit({ kind: "own_restarts", perHour: 2 }));
  // Ends the chain between two chats of Laptop, and says whether his text lifts it.
  let round = 0;
  async function lifted() {
    round++;
    const first = await write(moss, iris.id, `Question ${round}`);
    if (first.error) return false;
    await iris.call("inbox");
    assert.equal((await write(iris, moss.id, `Answer ${round}`)).error, "chain_ended");
    assert.equal(away.view().chains!.ended.length, 1);
    await tell(host, irisThere, `Go on ${round}`);
    await waits(away, `Go on ${round}`);
    return !away.view().chains!.ended.length;
  }
  assert.deepEqual([await lifted(), await lifted(), await lifted()], [true, true, false]);
  // His own page always may, and so does an hour that has passed.
  confirmed(await away.submit({ kind: "chain_resume" }));
  assert.equal(await lifted(), false);
  away.time.advance(hour + minute);
  confirmed(await away.submit({ kind: "chain_resume" }));
  assert.equal(await lifted(), true);
  confirmed(await away.submit({ kind: "own_restarts", perHour: null }));
  assert.deepEqual([await lifted(), await lifted(), await lifted()], [true, true, true]);
  for (const perHour of [0, -1, 1.5, 121]) refused(await away.submit({ kind: "own_restarts", perHour }), "invalid");
  for (const perHour of [1, 120]) confirmed(await away.submit({ kind: "own_restarts", perHour }));
});

test("his text lets stopped chains on the computer where he writes go on each time, whatever the number is", slow, async t => {
  const { host, away, sable, irisThere } = await own(t);
  const wren = await joins(host, "Wren", "reviewer");
  await appears(away, "Wren");
  confirmed(await host.submit({ kind: "chain", limit: 1 }));
  confirmed(await host.submit({ kind: "own_restarts", perHour: 1 }));
  for (const time of [1, 2, 3]) {
    assert.equal((await write(sable, wren.id, `Here ${time}`)).error, undefined);
    await wren.call("inbox");
    assert.equal((await write(wren, sable.id, `Back ${time}`)).error, "chain_ended");
    assert.equal(host.view().chains!.ended.length, 1);
    await tell(host, irisThere, `Both go on ${time}`);
    assert.equal(host.view().chains!.ended.length, 0);
  }
});

test("a new workspace lets his text from there lift chains fifteen times an hour", slow, async t => {
  const { host } = await own(t);
  assert.deepEqual([host.view().own!.restarts, host.view().own!.mostRestarts], [15, 120]);
});

for (const side of ["host", "away"] as const) {
  test(`the mark taken back on ${side === "host" ? "the sender's" : "the reader's"} side ends it on both, with the link up`, slow, async t => {
    const pair = await own(t);
    const { host, away, hostId, awayId, sable, iris, irisThere, sableThere } = pair;
    await write(sable, irisThere, "Between agents");
    await tell(host, irisThere, "From him");
    await waits(away, "Between agents");
    await waits(away, "From him");
    const [near, other] = side === "host" ? [host, awayId] : [away, hostId];
    assert.match(confirmed(await unmark(near, other)).summary, /1 working session ended/);
    await until(() => !host.agent("Iris") && !away.agent("Sable"), "the end of both sessions");
    await until(() => !ownOf(host, awayId).here && !ownOf(away, hostId).here, "the end of both marks");
    for (const text of ["Between agents", "From him"]) {
      await until(() => !["queued"].includes(stateOf(host, text).state) && stateOf(away, text).state === "failed", text);
    }
    assert.deepEqual(await iris.reads(), []);
    assert.equal((await write(sable, irisThere, "Later")).error, "unknown_agent");
    assert.equal((await write(iris, sableThere, "Later")).error, "unknown_agent");
    assert.deepEqual([host.view().own!.routes, away.view().own!.routes], [[], []]);
    // Both chats are listed again, as those of any paired machine.
    await until(() => listed(host, "Iris") && listed(away, "Sable"), "both clients");
    const far = side === "host" ? away : host;
    assert.ok((await far.history()).entries.some(item => item.action === "own_computer" && /the mark ended here too/.test(item.summary)));
  });

  test(`the mark taken back on ${side === "host" ? "the sender's" : "the reader's"} side while the link is down ends it on the other once it hears`, slow, async t => {
    const pair = await own(t);
    const { host, away, hostId, awayId, sable, iris, irisThere } = pair;
    await tell(host, irisThere, "Waits there");
    await waits(away, "Waits there");
    await cut(host, away, awayId);
    const [near, far, other, back] = side === "host" ? [host, away, awayId, hostId] as const : [away, host, hostId, awayId] as const;
    confirmed(await unmark(near, other));
    // Set again before the other one heard of it: that is another mark.
    confirmed(await mark(near, other));
    assert.equal(ownOf(far, back).here, true);
    assert.equal(ownOf(far, back).counts, false);
    // Nothing crosses meanwhile.
    assert.deepEqual(await iris.reads(), []);
    await meanwhile([host, away], () => !ownOf(far, back).here && !host.agent("Iris") && !away.agent("Sable"), "the end there");
    assert.deepEqual([ownOf(near, other).here, ownOf(near, other).counts], [true, false]);
    await meanwhile([host, away], () => stateOf(away, "Waits there").state === "failed", "the end of the text");
    assert.deepEqual(await iris.reads(), []);
    assert.ok(sable.id);
    // Both marks again, and it works as before.
    confirmed(await mark(far, back));
    await until(() => ownOf(host, awayId).counts && ownOf(away, hostId).counts, "both marks");
    await appears(host, "Iris");
  });
}

test("trust that goes takes the mark along, and pairing again does not bring it back", slow, async t => {
  const pair = await own(t);
  const { host, away, awayId, hostId } = pair;
  confirmed(await host.submit({ kind: "device", machineId: awayId, action: "revoke", fingerprint: null }));
  assert.equal(host.agent("Iris"), undefined);
  assert.deepEqual([ownOf(host, awayId).here, host.view().own!.routes], [false, []]);
  confirmed(await away.submit({ kind: "device", machineId: hostId, action: "revoke", fingerprint: null }));
  await pairAgain(pair);
  await settle(100);
  for (const [f, id] of [[host, awayId], [away, hostId]] as const) {
    assert.deepEqual(ownOf(f, id), { here: false, there: null, counts: false, agreed: false });
    assert.deepEqual([f.view().agents.length, f.view().own!.routes], [1, []]);
  }
});

test("a restart and a lost link keep the sessions, and nothing is handed over before both said it again", slow, async t => {
  const { host, away, awayId, iris, sable, irisThere } = await own(t);
  await write(sable, irisThere, "Agent text");
  await tell(host, irisThere, "His text");
  await waits(away, "Agent text");
  await waits(away, "His text");
  await away.restart();
  const back = await chat(away, iris.identity);
  assert.equal(host.agent("Iris").id, irisThere);
  await meanwhile([host, away], () => ownOf(host, awayId).counts && /waits until/.test(stateOf(away, "His text").reason ?? ""), "the marks");
  assert.deepEqual(await back.reads(), ["Agent text", "His text"]);
  await becomes(host, "His text", "delivered");
  assert.equal(away.view().messages.length, 2);
});
