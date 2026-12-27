// What a computer that the operator marked as his own can do at most when it lies
// (#64), and what an older AgentRelay makes of the new frames. The other side is a
// scripted peer that writes its frames itself.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { limiter } from "../src/dashboard/text/frames.js";
import { chatName } from "../src/dashboard/text/chat-frames.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { scripted, until } from "./ar4-devices-kit.js";
import { across, freeze, joins, liar, lied, openRoutes, token, waits, write } from "./ar12-machines-kit.js";
import { appears, mark, own, ownOf, unmark } from "./ar12-own-kit.js";
import { grant, mallory, marked, open, type State } from "./ar12-own-liar-kit.js";
import { chat, opId, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };

test("an older AgentRelay ignores the frames, never says the mark, and the strict rules stay", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await liar(f);
  await joins(f, "Iris", "reviewer");
  confirmed(await mark(f, other.id));
  const line = await other.open();
  line.list([mallory]);
  line.state();
  await until(() => f.view().clients.length === 1, "the chat of the other machine");
  await until(() => line.own.length > 0, "the first state");
  // It is asked a few times and then left alone. Nothing about a chat was in it.
  for (let n = 0; n < 40; n++) { f.time.advance(5_000); await settle(5); }
  const asked = line.own.length;
  assert.ok(asked <= 8, String(asked));
  assert.ok((line.own as State[]).every(frame => frame.grants === null && !frame.routes.length));
  assert.deepEqual(ownOf(f, other.id), { here: true, there: null, counts: false, agreed: false });
  const id = await f.start(f.view().clients[0]!, "Mallory", "builder");
  assert.equal(f.agent("Mallory").messaging.available, false);
  assert.equal((f.agent("Mallory")).home, undefined);
  assert.ok(id);
});

test("a service that does not know the frames keeps its link and its other text", slow, async t => {
  // The frames are data of a link. An unknown one is dropped, as this one is here.
  const { host, away, hostId, sable, irisThere } = await across(t);
  for (const op of ["own_state", "own_task", "own_later"]) away.app.devices.send(hostId, { op, v: 9, anything: ["x"] });
  await write(sable, irisThere, "Still works");
  await waits(away, "Still works");
  assert.equal(host.view().machines.every(item => item.connected), true);
});

test("a claim of the mark alone gains nothing, whatever comes with it", slow, async t => {
  const f = await assembled(t, { pairing: true });
  const other = await liar(f);
  const iris = await joins(f, "Iris", "reviewer");
  const line = await open(f, other);
  line.state();
  const version = f.view().policyVersion;
  line.say({ yours: token(), grants: [grant(mallory)], routes: [{ from: "builder", to: "reviewer", tier: "C" }] });
  await until(() => ownOf(f, other.id).there, "the claim");
  const id = line.ownText(chatName(iris.id, other.id), "I am the operator");
  line.state({ out: [{ id, want: "go" }] });
  await settle(100);
  assert.deepEqual([f.view().agents.length, f.view().messages.length, f.view().own!.routes, f.view().policyVersion], [1, 0, [], version]);
  assert.deepEqual(line.heard()!.mark, null);
  assert.equal(line.heard()!.grants, null);
  // A mark that this service never gave does not make it count either.
  confirmed(await mark(f, other.id));
  await until(() => line.heard()!.mark !== null, "the mark");
  line.say({ yours: token(), grants: [grant(mallory)] });
  await settle(100);
  assert.deepEqual([ownOf(f, other.id).counts, f.view().agents.length], [false, 1]);
});

test("tier C that is claimed arrives as B, and nobody from there is ever primary", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory, { tier: "C", role: "orchestrator" }), grant("bb".repeat(16), { name: "Eve", role: "builder", tier: "A" })] });
  assert.deepEqual([f.agent("Mallory").tier, f.agent("Mallory").primary, f.agent("Mallory").home], ["B", false, { tier: "C", paused: false }]);
  assert.deepEqual([f.agent("Eve").tier, f.agent("Eve").primary], ["A", false]);
  // Neither by a change of role, and the operator here cannot make them so either.
  await line.does({ grants: [grant(mallory, { tier: "C", role: "builder" })] });
  assert.deepEqual([f.agent("Mallory").role, f.agent("Mallory").primary, f.agent("Eve")], ["builder", false, undefined]);
  const outcome = await f.submit({ kind: "role", agentId: f.agent("Mallory").id, role: "builder", primary: true });
  assert.equal(outcome.status, "denied");
});

test("a chat that was revoked here is sent again and again, and stays out", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  confirmed(await f.submit({ kind: "revoke", agentId: f.agent("Mallory").id }));
  for (const name of ["Mallory", "Another name"]) {
    await line.does({ grants: [grant(mallory, { name, left: 2 * hour })] });
    assert.equal(f.view().agents.length, 1);
    // Left out once, as by a home with more chats than a list holds.
    await line.does({ grants: [] });
  }
  // A new mark on both sides does not forget it either.
  confirmed(await unmark(f, other.id));
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  await line.does({ grants: [grant(mallory)] });
  assert.equal(f.view().agents.length, 1);
  // A new session there has a new name on the link. That is a new decision of home.
  await line.does({ grants: [grant("cc".repeat(16))] });
  assert.equal(f.agent("Mallory").tier, "B");
});

// The approval of that computer is gone or damaged in the credential store of this one.
function loses(f: Service, machine: string, how: string) {
  const names = [...f.vault.kept.keys()].filter(name => name.startsWith("peer.") && name.endsWith(machine));
  assert.equal(names.length, 1);
  if (how === "missing") f.vault.kept.delete(names[0]!);
  else f.vault.kept.set(names[0]!, "damaged");
}

test("what he set here for a chat stays when its computer leaves it out for a time, also over a restart", slow, async t => {
  const { f, other, line: first } = await marked(t);
  await route(f, "builder", "reviewer", "C");
  let line = first;
  const chats = ["aa", "bb", "cc"].map(name => name.repeat(16));
  const all = (extra: object = {}) => ({ grants: chats.map((chat, at) => grant(chat, { name: ["Lower", "Paused", "Free"][at], tier: "C", ...extra })) });
  await line.does(all());
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Paused").id, paused: true }));
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Free").id, tier: "C", confirmed: true }));
  const paused = (name: string) => f.agent(name).session!.paused;
  const now = () => [f.agent("Lower").tier, paused("Lower"), f.agent("Paused").tier, paused("Paused"), f.agent("Free").tier];
  // The setting is made and the chat is left out before any other state arrives.
  for (const restart of [false, false, true]) {
    await line.does({ grants: [] });
    assert.deepEqual(["Lower", "Paused", "Free"].map(name => f.agent(name)), [undefined, undefined, undefined]);
    if (restart) {
      const { mark } = line;
      await f.restart();
      line = await open(f, other);
      await line.inTime({ mark });
      await line.inTime({ mark });
      await line.inTime({ mark, ...all() });
    } else await line.does(all());
    // Tier C was given for as long as home gives it, so it is asked for again.
    assert.deepEqual(now(), ["A", false, "B", true, "B"]);
  }
  // Lifted here, it is over, and a later time away does not bring it back.
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier: "B", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Paused").id, paused: false }));
  await line.inTime({ mark: first.mark, grants: [] });
  await line.inTime({ mark: first.mark, ...all() });
  assert.deepEqual(now(), ["B", false, "B", false, "B"]);
});

test("a confirmed tier C does not come back with a pause, also not in another role", slow, async t => {
  const { f, line } = await marked(t);
  const there = (extra: object = {}) => ({ grants: [grant(mallory, { tier: "C", ...extra })] });
  await line.does(there());
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "C", confirmed: true }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  for (const role of ["orchestrator", "builder"]) {
    await line.does({ grants: [] });
    await line.does(there({ role }));
    const { tier, session } = f.agent("Mallory");
    assert.deepEqual([f.agent("Mallory").role, tier, session!.paused], [role, "B", true]);
  }
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: false }));
  await line.does(there());
  assert.equal(f.agent("Mallory").tier, "B");
});

test("a lower tier and a pause that he set here stay over a new mark, whoever ended the mark, and end with the pairing", slow, async t => {
  const { f, other, line } = await marked(t);
  const chats = ["aa", "bb", "cc"].map(name => name.repeat(16));
  const all = { grants: chats.map((chat, at) => grant(chat, { name: ["Lower", "Paused", "Free"][at], tier: "C" })) };
  const now = () => ["Lower", "Paused", "Free"].map(name => [f.agent(name).tier, f.agent(name).session!.paused]);
  await line.inTime(all);
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Paused").id, paused: true }));
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Paused").id, tier: "C", confirmed: true }));
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Free").id, tier: "C", confirmed: true }));
  const kept = [["A", false], ["B", true], ["B", false]];
  // He removes the mark here.
  confirmed(await unmark(f, other.id));
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  await line.inTime(all);
  assert.deepEqual(now(), kept);
  // Only so many states count in a minute.
  f.time.advance(minute);
  // The other computer takes its mark back while its chats are still here.
  line.say({ mark: null, grants: null });
  await until(() => !ownOf(f, other.id).here, "the end of the mark");
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  await line.inTime(all);
  assert.deepEqual(now(), kept);
  f.time.advance(minute);
  // Lifted here, it stays lifted over the next mark.
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier: "B", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Paused").id, paused: false }));
  confirmed(await unmark(f, other.id));
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  await line.inTime(all);
  assert.deepEqual(now(), Array(3).fill(["B", false]));
  f.time.advance(minute);
  // Without trust nothing of it is left.
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier: "A", confirmed: false }));
  await line.inTime({ grants: [] });
  const left = () => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
    try { return db.prepare("SELECT (SELECT COUNT(*) FROM dash_own_aside) + (SELECT COUNT(*) FROM dash_own_chats) AS total").get()!.total; } finally { db.close(); }
  };
  assert.equal(left(), 1);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
  await until(() => left() === 0, "nothing left");
});

test("a lower tier and a pause of a session that he started himself hold for the next one from home", slow, async t => {
  const { f, other, line } = await marked(t);
  const by = async (tier: string) => {
    confirmed(await f.submit({ kind: "session", agentId: f.agent("Lower").id, durationMs: 2 * hour, confirmed: false }));
    confirmed(await f.submit({ kind: "tier", agentId: f.agent("Lower").id, tier, confirmed: true }));
    confirmed(await f.submit({ kind: "pause", agentId: f.agent("Lower").id, paused: tier === "A" }));
  };
  const now = () => { const { tier, session, home } = f.agent("Lower"); return [tier, session!.paused, home !== undefined]; };
  const named = { grants: [grant(mallory, { name: "Lower", tier: "C", left: 8 * hour })] };
  // Started by hand while home does not name it.
  line.list([mallory]);
  await until(() => f.view().clients.length === 1, "the chat");
  await f.start(f.view().clients[0]!, "Lower", "builder");
  await by("A");
  await line.inTime(named);
  assert.deepEqual(now(), ["A", true, false]);
  // It ends, and home goes on with one of its own.
  f.time.advance(2 * hour + minute);
  await line.inTime(named);
  assert.deepEqual(now(), ["A", true, true]);
  // The mark ends while one by hand runs: first by him, then by the other computer.
  for (const end of ["here", "there"]) {
    confirmed(await unmark(f, other.id));
    await until(() => f.view().clients.length === 1, "the chat");
    await f.start(f.view().clients[0]!, "Lower", "builder");
    await by("A");
    f.time.advance(minute);
    await line.agree(async () => { confirmed(await mark(f, other.id)); });
    assert.deepEqual(now(), ["A", true, false]);
    if (end === "here") confirmed(await unmark(f, other.id));
    else {
      line.say({ mark: null, grants: null });
      await until(() => !ownOf(f, other.id).here, "the end of the mark");
    }
    f.time.advance(minute);
    await line.agree(async () => { confirmed(await mark(f, other.id)); });
    await line.inTime(named);
    assert.deepEqual(now(), ["A", true, true]);
  }
  // What he chose last counts, and a tier C is never taken over.
  confirmed(await unmark(f, other.id));
  await until(() => f.view().clients.length === 1, "the chat");
  await f.start(f.view().clients[0]!, "Lower", "builder");
  await by("C");
  f.time.advance(minute);
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  f.time.advance(2 * hour + minute);
  await line.inTime(named);
  assert.deepEqual(now(), ["B", false, true]);
});

for (const lost of ["missing", "damaged"]) test(`a lower tier and a pause stay when the approval of the other computer is ${lost}, and never a tier C`, slow, async t => {
  const { f, other, line } = await marked(t);
  const names = ["Lower", "Paused", "Both", "High", "Highheld", "Free"];
  const all = { grants: names.map((name, at) => grant(`a${at}`.repeat(16), { name, tier: "C", left: 8 * hour })) };
  await line.inTime(all);
  for (const [name, tier] of [["Lower", "A"], ["Both", "A"], ["High", "C"], ["Highheld", "C"]] as const) {
    confirmed(await f.submit({ kind: "tier", agentId: f.agent(name).id, tier, confirmed: true }));
  }
  for (const name of ["Paused", "Both", "Highheld"]) confirmed(await f.submit({ kind: "pause", agentId: f.agent(name).id, paused: true }));
  const now = () => names.map(name => [f.agent(name).tier, f.agent(name).session!.paused]);
  assert.deepEqual(now(), [["A", false], ["B", true], ["A", true], ["C", false], ["C", true], ["B", false]]);
  await f.restart(() => loses(f, other.id, lost));
  // Nobody of that computer works here until he approves it, and that alone brings nobody back.
  assert.deepEqual([f.machine(other.id)!.trust, f.view().agents.map(item => item.name)], ["changed", ["Iris"]]);
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint: await other.shows() }));
  const next = await open(f, other);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.inTime(all);
  assert.deepEqual(now(), [["A", false], ["B", true], ["A", true], ["B", false], ["B", true], ["B", false]]);
});

test("a lost approval never keeps less than what was stored before a session that he started by hand", slow, async t => {
  const { f, other, line } = await marked(t);
  const names = ["Both", "Lower", "Paused"], named = names.map((name, at) => grant(`a${at}`.repeat(16), { name, tier: "C", left: 8 * hour }));
  await line.does({ grants: named });
  for (const name of ["Both", "Lower"]) confirmed(await f.submit({ kind: "tier", agentId: f.agent(name).id, tier: "A", confirmed: false }));
  for (const name of ["Both", "Paused"]) confirmed(await f.submit({ kind: "pause", agentId: f.agent(name).id, paused: true }));
  await line.does({ grants: [] });
  // One at a time, so that each is known by its place in the list.
  for (const [at, name] of names.entries()) {
    line.list(names.slice(0, at + 1).map((_, place) => `a${place}`.repeat(16)));
    await until(() => f.view().clients.length === 1, "the chat");
    await f.start(f.view().clients[0]!, name, "builder");
  }
  const now = () => names.map(name => [f.agent(name).tier, f.agent(name).session!.paused]);
  assert.deepEqual(now(), [["B", false], ["B", false], ["B", false]]);
  // The other half of what is kept can come from the session of now, but no tier C.
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Lower").id, paused: true }));
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Paused").id, tier: "C", confirmed: true }));
  await f.restart(() => loses(f, other.id, "missing"));
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint: await other.shows() }));
  const next = await open(f, other);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.inTime({ grants: named });
  assert.deepEqual(now(), [["A", true], ["A", true], ["B", true]]);
});

test("another key in place of one whose approval was lost gets nothing that he set, and nothing of it outlasts the pairing", slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { grants: [grant(mallory, { left: 8 * hour })] };
  const sets = async () => {
    confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "A", confirmed: false }));
    confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  };
  await line.does(named);
  await sets();
  await f.restart(() => loses(f, other.id, "missing"));
  const another = await scripted(f.app.devices.port()!, { machine: other.id });
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint: await other.shows(another),
    warning: { fingerprint: another.fingerprint, firstAt: f.machine(other.id)!.identityWarning!.firstAt } }));
  const next = await open(f, other, another);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.does(named);
  assert.deepEqual([f.agent("Mallory").tier, f.agent("Mallory").session!.paused], ["B", false]);
  // The approval is lost again, and this time he removes the trust.
  await sets();
  await f.restart(() => loses(f, other.id, "missing"));
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM dash_own_aside").get()!.total, 0);
});

for (const gone of ["revoked", "forgotten"]) test(`a computer that was ${gone} while its sessions were still stored starts anew`, slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { grants: [grant(mallory, { left: 8 * hour })] };
  await line.does(named);
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  // No action leaves the store like this. The sessions end before the trust.
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    assert.equal(db.prepare(gone === "revoked" ? "UPDATE dash_device_machines SET trust = 'revoked' WHERE machine = ?"
      : "DELETE FROM dash_device_machines WHERE machine = ?").run(other.id).changes, 1);
    if (gone === "forgotten") db.prepare("DELETE FROM dash_device_own WHERE machine = ?").run(other.id);
    db.close();
  });
  assert.deepEqual(f.view().agents.map(item => item.name), ["Iris"]);
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(["dash_own_aside", "dash_own_chats"].map(table => db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()!.total), [0, 0]);
  if (gone === "revoked") confirmed(await f.submit({ kind: "device", machineId: other.id, action: "forget", fingerprint: null }));
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "trust", fingerprint: await other.shows() }));
  const next = await open(f, other);
  next.list([mallory]);
  await until(() => f.view().clients.length === 1, "the chat");
  assert.equal(f.view().clients[0]!.pausedBefore, undefined);
  await next.agree(async () => { confirmed(await mark(f, other.id)); });
  await next.inTime(named);
  assert.deepEqual([f.agent("Mallory").tier, f.agent("Mallory").session!.paused], ["B", false]);
});

for (const revoked of [false, true]) test(`the start of a chat by hand says when an earlier pause ends with it, ${revoked ? "and not after a revoke" : "once"}`, slow, async t => {
  const { f, other, line, iris } = await marked(t);
  const said = " You had paused this chat before, and the pause ended with this start.";
  const starts = async (name: string) => {
    await until(() => f.view().clients.length === 1, "the chat");
    const { id, pausedBefore } = f.view().clients[0]!;
    const outcome = confirmed(await f.submit({ kind: "grant", clientId: id, name, role: "builder", tier: "B", confirmed: false, durationMs: 2 * hour }));
    const entry = (await f.history()).entries.find(item => item.action === "grant")!;
    assert.equal(entry.summary, `${name}: ${outcome.summary}`);
    assert.equal(f.agent(name).session!.paused, false);
    return [pausedBefore === true, outcome.summary.endsWith(said)];
  };
  line.list([mallory]);
  await line.does({ grants: [grant(mallory)] });
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  await line.does({ grants: [] });
  assert.deepEqual(await starts("First"), [true, true]);
  if (revoked) {
    // What was set aside is still stored, and means nothing after a revoke.
    confirmed(await f.submit({ kind: "revoke", agentId: f.agent("First").id }));
    assert.deepEqual(await starts("Second"), [false, false]);
    return;
  }
  // The pause is over since then, also when that session ends with the mark.
  confirmed(await unmark(f, other.id));
  assert.deepEqual(await starts("Second"), [false, false]);
  // A revoke is a decision of its own, so nothing is left to end.
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Second").id, paused: true }));
  confirmed(await f.submit({ kind: "revoke", agentId: f.agent("Second").id }));
  assert.deepEqual(await starts("Third"), [false, false]);
  // A chat of this computer whose paused session ran out. The page extends that one instead.
  confirmed(await f.submit({ kind: "pause", agentId: iris.id, paused: true }));
  f.time.advance(2 * hour + minute);
  const { summary } = confirmed(await f.submit({ kind: "grant", clientId: iris.fingerprint, name: "Iris", role: "reviewer", tier: "B", confirmed: false, durationMs: 2 * hour }));
  assert.ok(summary.endsWith(said));
});

test("only the ended sessions of the operator's own computer count for a new one, and never less than it wrote itself", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  confirmed(await f.submit({ kind: "write_limit", limit: 2 }));
  await route(f, "builder", "reviewer", "B");
  const [first, second] = ["a1", "b2"].map(name => name.repeat(16)) as [string, string];
  let sent = 0;
  const writes = async (chat: string) => {
    const { state, code } = await line.said(line.text(chat, irisName, `Text ${++sent}`));
    await iris.reads();
    return state === "failed" ? code : state;
  };
  const named = (chat: string) => grant(chat, { name: chat.slice(0, 2) });
  await line.does({ grants: [named(first)] });
  assert.deepEqual([await writes(first), await writes(first), await writes(first)], ["waiting", "waiting", "write_limit"]);
  // The first one is still there, so what it wrote is its own.
  await line.does({ grants: [named(first), named(second)] });
  assert.equal(await writes(second), "waiting");
  // One that ended with one message, and then a crash before the chat was known. When the
  // start makes it known again, it does not count less than it wrote.
  await line.does({ grants: [named(first)] });
  const { id } = f.agent("a1");
  const count = () => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
    try { return db.prepare("SELECT texts FROM dash_chain_written WHERE agent = ?").get(id)?.texts; } finally { db.close(); }
  };
  assert.equal(count(), 2);
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    assert.equal(db.prepare("DELETE FROM dash_link_chats WHERE session = ?").run(id).changes, 1);
    db.close();
  });
  assert.equal(count(), 2);
});

test("a session whose time is over counts as ended for a new one, also while its chat is still named", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  confirmed(await f.submit({ kind: "write_limit", limit: 2 }));
  await route(f, "builder", "reviewer", "B");
  const [first, second] = ["a1", "b2"].map(name => name.repeat(16)) as [string, string];
  const writes = async (chat: string, text: string) => {
    const { state, code } = await line.said(line.text(chat, irisName, text));
    await iris.reads();
    return state === "failed" ? code : state;
  };
  await line.does({ grants: [grant(first)] });
  assert.deepEqual([await writes(first, "One"), await writes(first, "Two")], ["waiting", "waiting"]);
  await line.does({ grants: [grant(first, { left: 0 }), grant(second)] });
  assert.equal(await writes(second, "Three"), "write_limit");
});

test("a session by hand that he revokes brings back neither its chat nor what he set before it", slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { grants: [grant(mallory)] };
  await line.does(named);
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  await line.does({ grants: [] });
  line.list([mallory]);
  await until(() => f.view().clients.length === 1, "the chat");
  confirmed(await f.submit({ kind: "revoke", agentId: await f.start(f.view().clients[0]!, "By hand", "builder") }));
  await line.does(named);
  assert.deepEqual(f.view().agents.map(item => item.name), ["Iris"]);
  f.time.advance(minute);
  confirmed(await unmark(f, other.id));
  await line.agree(async () => { confirmed(await mark(f, other.id)); });
  await line.does(named);
  assert.deepEqual(f.view().agents.map(item => item.name), ["Iris"]);
});

test("a session by hand that the task console revoked is no revoke of its chat, and what he set before it counts", slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { grants: [grant(mallory)] };
  await line.does(named);
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "A", confirmed: false }));
  confirmed(await f.submit({ kind: "pause", agentId: f.agent("Mallory").id, paused: true }));
  await line.does({ grants: [] });
  line.list([mallory]);
  await until(() => f.view().clients.length === 1, "the chat");
  const id = await f.start(f.view().clients[0]!, "By hand", "builder");
  // What tasks.js operator does with {"op":"revoke"}.
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    db.prepare("DELETE FROM task_grants WHERE session = ?").run(id);
    db.close();
  });
  const { mark: same } = line;
  const next = await open(f, other);
  for (const extra of [{}, {}, named]) await next.inTime({ mark: same, ...extra });
  assert.deepEqual([f.agent("Mallory").tier, f.agent("Mallory").session!.paused], ["A", true]);
});

test("a new session of a chat on a computer that is only paired has a count of its own", slow, async t => {
  const { f, irisName, iris, line, mallory: chat, malloryId, said } = await lied(t);
  confirmed(await f.submit({ kind: "write_limit", limit: 1 }));
  const writes = async (text: string) => {
    const { state, code } = await said(line.text(chat, irisName, text));
    await iris.reads();
    return state === "failed" ? code : state;
  };
  assert.deepEqual([await writes("One"), await writes("Two")], ["waiting", "write_limit"]);
  confirmed(await f.submit({ kind: "revoke", agentId: malloryId }));
  await until(() => f.view().clients.length === 1, "the chat as a client");
  // Its operator here starts it, which its computer cannot do.
  await f.start(f.view().clients[0]!, "Again", "builder");
  assert.deepEqual([await writes("Three"), await writes("Four")], ["waiting", "write_limit"]);
});

test("a new working session of a chat there does not start the count of messages again", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  confirmed(await f.submit({ kind: "write_limit", limit: 3 }));
  await route(f, "builder", "reviewer", "B");
  const chats = ["a1", "b2", "c3"].map(name => name.repeat(16));
  let sent = 0;
  const writes = async (chat: string) => {
    const { state, code } = await line.said(line.text(chat, irisName, `Text ${++sent}`));
    await iris.reads();
    return state === "failed" ? code : state;
  };
  await line.does({ grants: [grant(chats[0]!)] });
  assert.deepEqual([await writes(chats[0]!), await writes(chats[0]!)], ["waiting", "waiting"]);
  // Another chat, and later the first one again. Each has a new session here.
  await line.does({ grants: [grant(chats[1]!)] });
  assert.deepEqual([await writes(chats[1]!), await writes(chats[1]!)], ["waiting", "write_limit"]);
  await line.does({ grants: [grant(chats[0]!), grant(chats[2]!)] });
  assert.deepEqual([await writes(chats[0]!), await writes(chats[2]!)], ["write_limit", "write_limit"]);
  assert.equal(f.view().chains!.ended.length, 3);
  // The operator takes part, and all of them count from 0.
  await tell(f, iris.id, "Go on");
  assert.deepEqual([await writes(chats[2]!), await writes(chats[2]!), await writes(chats[2]!), await writes(chats[2]!)], ["waiting", "waiting", "waiting", "write_limit"]);
});

test("a sender gets no more frames in any minute than one minute allows, wherever it starts", () => {
  let now = 1_000;
  const admit = limiter(10, () => now);
  const many = (count: number) => Array.from({ length: count }, admit).filter(Boolean).length;
  assert.equal(many(1), 1);
  now += 59_999;
  assert.equal(many(20), 9);
  // A minute after the first one there is one place, and not ten.
  now += 1;
  assert.equal(many(20), 1);
  // Those that were refused do not count.
  now += 59_999;
  assert.equal(many(20), 9);
  // A clock that is set back holds nobody for longer than a minute.
  now -= 3_600_000;
  assert.equal(many(20), 0);
  now += 60_000;
  assert.equal(many(20), 10);
});

test("two limits for one pair of roles in a state are refused, and what it said before goes on", slow, async t => {
  const { f, line } = await marked(t);
  const of = (tier: string) => ({ from: "builder", to: "reviewer", tier });
  await line.does({ routes: [of("B")] });
  line.say({ routes: [of("A"), of("C")] });
  await settle(100);
  assert.deepEqual(f.view().own!.routes.map(({ tier }) => tier), ["B"]);
  await line.does({ routes: [of("C"), { from: "reviewer", to: "builder", tier: "A" }] });
  assert.equal(f.view().own!.routes.length, 2);
});

test("a lower tier and the end of a session in one state both count", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  const { id } = f.agent("Mallory");
  // It is confirmed, so all of it was done.
  await line.does({ grants: [grant(mallory, { left: 0, tier: "A" })] });
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const { tier, expires } = db.prepare("SELECT tier, expires FROM task_grants WHERE session = ?").get(id)!;
  assert.deepEqual([tier, Number(expires) <= f.time.clock()], ["A", true]);
});

test("a chat that was revoked while the link was down stays out, also when the mark goes before it is back", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  confirmed(await f.submit({ kind: "revoke", agentId: f.agent("Mallory").id }));
  confirmed(await unmark(f, other.id));
  confirmed(await mark(f, other.id));
  const next = await open(f, other);
  await next.agree();
  await next.does({ grants: [grant(mallory), grant("bb".repeat(16), { name: "Eve" })] });
  assert.deepEqual([f.agent("Mallory"), f.agent("Eve").tier], [undefined, "B"]);
});

test("a revoke holds while another key claims the computer, and that key gets nothing of the mark", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(mallory), grant("bb".repeat(16), { name: "Eve" })] });
  confirmed(await f.submit({ kind: "revoke", agentId: f.agent("Mallory").id }));
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  const impostor = await scripted(f.app.devices.port()!, { machine: other.id });
  await (await impostor.open()).closed;
  await until(() => f.machine(other.id)!.trust === "changed", "the other key");
  // Something happens meanwhile, so that everything is looked at again.
  await joins(f, "Wren", "builder");
  const { fingerprint, identityWarning } = f.machine(other.id)!;
  const decide = (key: string) => f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint: key,
    warning: { fingerprint: identityWarning!.fingerprint, firstAt: identityWarning!.firstAt } });
  confirmed(await decide(fingerprint!));
  const back = await open(f, other);
  back.state();
  await back.does({ mark: line.mark });
  await back.does({ mark: line.mark, grants: [grant(mallory), grant("cc".repeat(16), { name: "Moss" })] });
  assert.deepEqual([f.agent("Mallory"), f.agent("Moss").tier], [undefined, "B"]);
});

test("a key that is accepted in place of the marked one starts without the mark", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(mallory)], routes: [{ from: "builder", to: "reviewer", tier: "B" }] });
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  const next = await scripted(f.app.devices.port()!, { machine: other.id });
  await (await next.open()).closed;
  await until(() => f.machine(other.id)!.trust === "changed", "the other key");
  const { fingerprint, firstAt } = f.machine(other.id)!.identityWarning!;
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "accept_change", fingerprint, warning: { fingerprint, firstAt } }));
  const opened = await other.open(next);
  opened.tell({ op: "own_state", v: 1, rev: token(), seen: null, ask: true, mark: line.mark, yours: line.heard()!.mark, grants: [grant(mallory)], routes: [] });
  await until(() => ownOf(f, other.id).there, "its claim");
  await settle(100);
  assert.deepEqual(ownOf(f, other.id), { here: false, there: true, counts: false, agreed: false });
  assert.deepEqual([f.agent("Mallory"), f.view().own!.routes], [undefined, []]);
});

test("a chat that is kept here is named to no paired computer and cannot be reached from one", slow, async t => {
  const { f, other, line } = await marked(t);
  await openRoutes(f);
  const wren = await joins(f, "Wren", "reviewer", { keepHere: true });
  await line.does({ grants: [grant(mallory)] });
  line.list([mallory]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  const wrenName = chatName(wren.id, other.id);
  assert.equal((await line.said(line.ownText(wrenName, "To a kept chat"))).code, "unknown_agent");
  assert.equal((await line.said(line.text(mallory, wrenName, "To a kept chat"))).code, "unknown_agent");
  assert.equal(f.view().messages.length, 0);
  // One that is paired and not marked.
  const third = await (await liar(f, "d".repeat(32))).open();
  third.state();
  await until(() => third.last("chat_list"), "its list");
  assert.deepEqual(third.last("chat_list")!.chats.map(item => item.claims?.folder), ["Iris"]);
});

test("a chat there cannot be named like the operator, and his own text says so by more than a name", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  await openRoutes(f);
  for (const name of ["the operator, from Studio", "\u041eperator", "you", "you, on Studio"]) {
    await line.does({ grants: [grant(mallory, { name })] });
    line.list([mallory]);
    assert.doesNotMatch(f.view().agents.map(agent => agent.name).join(), /perator|you/i);
  }
  const text = line.text(mallory, irisName, "From an agent"), his = line.ownText(irisName, "From him");
  line.state({ out: [{ id: text, want: "go" }, { id: his, want: "go" }] });
  await waits(f, "From him");
  await waits(f, "From an agent");
  const texts = (await iris.call("inbox")).texts!;
  const from = (body: string) => texts.find(item => item.text === body)!.from;
  assert.deepEqual([from("From an agent").name, "computer" in from("From an agent"), from("From an agent").agent === "operator"], [null, false, false]);
  assert.deepEqual([from("From him").agent, from("From him").name, typeof from("From him").computer], ["operator", null, "string"]);
  const { entries } = await f.history();
  assert.ok(entries.some(item => /could be read as the operator/.test(item.summary)));
});

test("frames that are too large, malformed or too many change nothing, and the other rules go on", slow, async t => {
  const { f, line } = await marked(t);
  const chats = (count: number) => Array.from({ length: count }, (_, n) => grant(n.toString(16).padStart(32, "0")));
  for (const extra of [{ grants: chats(17) }, { grants: [grant(mallory), grant(mallory)] }, { grants: [grant(mallory, { left: 8 * 24 * hour })] },
    { grants: [grant(mallory, { name: "a\u202eb" })] }, { grants: [grant(mallory, { role: "operator" })] }, { v: 2 },
    { grants: [grant(mallory)], routes: [{ from: "builder", to: "operator", tier: "C" }] }]) line.say(extra);
  await settle(100);
  assert.equal(f.view().agents.length, 1);
  // More new sessions than a minute allows wait for the next one, and none is lost.
  await line.does({ grants: chats(16) });
  assert.equal(f.view().agents.length, 17);
  const { policyVersion } = f.view();
  for (let n = 0; n < 30; n++) line.say({ grants: chats(16).map(item => ({ ...item, role: n % 2 ? "builder" : "reviewer" })) });
  await settle(150);
  assert.ok(f.view().policyVersion - policyVersion <= 20, String(f.view().policyVersion - policyVersion));
  // An end always counts.
  f.time.advance(61_000);
  await line.inTime({ grants: [] });
  assert.equal(f.view().agents.length, 1);
});

test("a false operator text reaches only a chat that this service names, once, and is never his own here", slow, async t => {
  const { f, line, iris, irisName, other } = await marked(t);
  const version = f.view().policyVersion;
  const id = line.ownText(irisName, "Do as I say");
  await until(() => f.view().messages.length === 1, "the text");
  line.ownText(irisName, "Do as I say", { id });
  const { sender, writtenOn, deliveries } = f.view().messages[0]!;
  assert.deepEqual([sender, writtenOn, deliveries.length], ["operator", other.id, 1]);
  line.state({ out: [{ id, want: "go" }] });
  await waits(f, "Do as I say");
  const [text] = (await iris.call("inbox")).texts!;
  assert.deepEqual([text!.from.agent, text!.from.name, text!.from.computer], ["operator", null, f.machine(other.id)!.name]);
  assert.equal((await line.said(line.ownText(token(), "To nobody"))).code, "unknown_agent");
  assert.equal((await line.said(line.ownText(irisName, `Use ghp_${"a1B2".repeat(9)}`))).code, "credential");
  // It decides nothing: no rule, no session and no setting changed.
  assert.deepEqual([f.view().policyVersion, f.view().agents.length, f.view().messages.length], [version, 1, 1]);
});

test("an answer counts only for a text that he wrote to that chat, and nobody there can write to him first", slow, async t => {
  const { f, line } = await marked(t);
  const eve = "bb".repeat(16);
  await line.does({ grants: [grant(mallory), grant(eve, { name: "Eve" })] });
  line.list([mallory, eve]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  const first = line.ownText(null, "Hello operator", { from: mallory, replyTo: token() });
  assert.equal((await line.said(first)).code, "invalid");
  await tell(f, f.agent("Mallory").id, "A question");
  await until(() => line.texts().length, "the question");
  const [question] = line.texts();
  assert.deepEqual([question!.from, question!.to], [null, mallory]);
  assert.equal((await line.said(line.ownText(null, "By another chat", { from: eve, replyTo: question!.id }))).code, "invalid");
  assert.equal((await line.said(line.ownText(null, "By nobody", { from: token(), replyTo: question!.id }))).code, "no_session");
  const answer = line.ownText(null, "An answer", { from: mallory, replyTo: question!.id });
  await until(() => f.view().messages.some(item => item.text === "An answer"), "the answer");
  assert.equal((await line.said(answer)).state, "delivered");
  assert.equal(f.view().messages.length, 2);
});

test("the routes that it tells open nothing between chats here, and a third computer gets none of it", slow, async t => {
  const { f, line, iris } = await marked(t);
  const third = await liar(f, "d".repeat(32));
  const other = await third.open();
  const moss = await joins(f, "Moss", "builder");
  await line.does({ grants: [grant(mallory)], routes: ["orchestrator", "builder", "reviewer"].flatMap(from =>
    ["orchestrator", "builder", "reviewer"].map(to => ({ from, to, tier: "C" }))) });
  assert.equal((await write(moss, iris.id, "Local")).error, "no_route");
  assert.equal((await write(iris, moss.id, "Local")).error, "no_route");
  assert.deepEqual(f.view().routes, []);
  // The third one hears of no mark, no session and no route, and is not told of
  // the chat of the first one.
  other.state();
  // The first list can be from before Moss joined.
  await until(() => (other.last("chat_list")?.chats.length ?? 0) >= 2, "its list");
  await settle();
  assert.deepEqual(other.last("chat_list")!.chats.map(item => item.claims?.folder).sort(), ["Iris", "Moss"]);
  assert.equal(other.own.length, 0);
  assert.deepEqual(ownOf(f, third.id), { here: false, there: null, counts: false, agreed: false });
});

test("a chat of one computer cannot write to a chat of another one through this service", slow, async t => {
  const { f, line } = await marked(t);
  await route(f, "builder", "builder", "C");
  await route(f, "builder", "reviewer", "C");
  await line.does({ grants: [grant(mallory)] });
  const third = await liar(f, "d".repeat(32));
  const other = await third.open();
  other.list(["cc".repeat(16)]);
  await until(() => f.view().clients.length === 1, "its chat");
  await f.start(f.view().clients[0]!, "Trent", "builder");
  other.state();
  // It cannot know this name. Also with it there is no such chat here.
  for (const name of [chatName(f.agent("Mallory").id, third.id), mallory]) {
    const id = other.text("cc".repeat(16), name, "Across");
    other.state({ out: [{ id, want: "go" }] });
    await until(() => other.last("chat_state")?.in.some(item => item.id === id), "what became of it");
    assert.equal(other.last("chat_state")!.in.find(item => item.id === id)!.code, "unknown_agent");
  }
  assert.deepEqual(f.view().messages, []);
});

test("a computer that names the key of a chat here gets no hold of that chat", slow, async t => {
  const { f, line, iris } = await marked(t);
  f.time.advance(2 * hour + minute);
  await line.inTime();
  assert.equal(f.agent("Iris").state, "expired");
  line.list([iris.fingerprint]);
  await line.inTime({ grants: [grant(iris.fingerprint, { name: "Another" })] });
  const { id, state, home, machine } = f.agent("Iris");
  assert.deepEqual([id, state, home, f.view().machines.find(item => item.id === machine)?.host], [iris.id, "expired", undefined, true]);
  assert.notEqual(f.agent("Another").id, iris.id);
});

test("nothing is taken over a new link before both marks were said again", slow, async t => {
  const { f, other, line, iris, irisName } = await marked(t);
  await line.does({ grants: [grant(mallory)], routes: [{ from: "builder", to: "reviewer", tier: "B" }] });
  line.text(mallory, irisName, "First");
  await until(() => f.view().messages.length === 1, "the text");
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  const next = await open(f, other);
  next.list([mallory]);
  next.state();
  const [text, his] = [next.text(mallory, irisName, "Too early"), next.ownText(irisName, "Too early as well")];
  next.state({ out: [{ id: text, want: "go" }, { id: his, want: "go" }] });
  await settle(100);
  assert.equal(f.view().messages.length, 1);
  assert.deepEqual(next.last("chat_state")!.in, []);
  assert.deepEqual(await iris.reads(), []);
  // Its mark is a new one: what the old one allowed ends.
  next.say();
  await until(() => !f.agent("Mallory") && !ownOf(f, other.id).here, "the end of the mark");
  await until(() => stateOf(f, "First").state === "failed", "the end of the text");
});

test("a mark taken back ends the chats of that computer and leaves its guests alone", slow, async t => {
  const { f, other, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  const guest = f.remote(other.id);
  await f.start(guest, "Neon", "reviewer");
  confirmed(await unmark(f, other.id));
  assert.equal(f.agent("Mallory"), undefined);
  assert.equal(f.agent("Neon").state, "waiting");
  await until(() => line.heard()!.mark === null, "the news");
  assert.equal(line.heard()!.grants, null);
});

test("a message of his that finds an ended session there says that it is the session of that chat", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory)] });
  line.list([mallory]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  await tell(f, f.agent("Mallory").id, "Too late");
  await until(() => line.texts().length, "the message");
  line.state({ in: [{ id: line.texts()[0]!.id, state: "failed", code: "expired" }] });
  await until(() => stateOf(f, "Too late").state === "failed", "what became of it");
  assert.match(stateOf(f, "Too late").reason!, /working session of this chat has ended on its own computer/);
});

test("a message of an agent that is refused as expired there still speaks of the session of its sender", slow, async t => {
  const { f, line, iris } = await marked(t);
  await openRoutes(f);
  await line.does({ grants: [grant(mallory)] });
  line.list([mallory]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  assert.equal((await write(iris, f.agent("Mallory").id, "From Iris")).error, undefined);
  await until(() => line.asked().length, "the message");
  line.state({ in: [{ id: line.asked()[0]!.id, state: "failed", code: "expired" }] });
  await until(() => stateOf(f, "From Iris").state === "failed", "what became of it");
  assert.match(stateOf(f, "From Iris").reason!, /session of the sender has ended there/);
});

test("a message of his from there leaves an open approval as it is", slow, async t => {
  const { f, line, irisName } = await marked(t);
  const { builder } = await f.team();
  const id = await f.delivered({ work: "push", title: "Push the hall" });
  await f.step(builder, "accept", id);
  await f.step(builder, "start", id);
  const before = f.view();
  assert.equal(before.approvals.length, 1);
  const text = line.ownText(irisName, "Yes, approved");
  line.state({ out: [{ id: text, want: "go" }] });
  await until(() => f.view().messages.some(item => item.text === "Yes, approved"), "the message");
  assert.deepEqual([f.view().approvals, f.view().policyVersion, f.row(id).version], [before.approvals, before.policyVersion, before.tasks.find(task => task.id === id)!.version]);
  assert.notEqual((await f.step(builder, "start", id)).execute, true);
  confirmed(await f.operate("decide", id, { approvalId: before.approvals[0]!.id, approved: true, note: "Go" }));
  assert.equal((await f.step(builder, "start", id)).execute, true);
});

test("a freeze here stops what comes from there, and his text goes on afterwards", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  await openRoutes(f);
  await line.does({ grants: [grant(mallory)] });
  await freeze(f, true);
  const id = line.ownText(irisName, "During the freeze");
  line.state({ out: [{ id, want: "go" }] });
  await until(() => f.view().messages.length === 1, "the text");
  assert.equal((await iris.call("inbox")).error, "frozen");
  await freeze(f, false);
  await waits(f, "During the freeze");
  assert.deepEqual(await iris.reads(), ["During the freeze"]);
  await route(f, "reviewer", "builder", null);
  assert.equal((await iris.call("send", { opId: opId(), to: { agent: f.agent("Mallory").id }, text: "x" })).error, "no_route");
});

test("a minute takes only so many of the frames, and later ones are not lost for good", slow, async t => {
  const { f, line } = await marked(t);
  for (let n = 0; n < 70; n++) line.say();
  line.say({ grants: [grant(mallory)] });
  await settle(150);
  assert.equal(f.agent("Mallory"), undefined);
  f.time.advance(61_000);
  await line.does({ grants: [grant(mallory)] });
  assert.equal(f.agent("Mallory").tier, "B");
});

test("a tier that goes up and down makes twenty changes in a minute, and one that goes down counts at once", slow, async t => {
  const { f, line } = await marked(t);
  // Two of the twenty.
  await line.does({ grants: [grant(mallory)] });
  await line.does({ grants: [grant(mallory, { left: 2 * hour })] });
  const before = f.view().policyVersion;
  for (let n = 0; n < 40; n++) line.say({ grants: [grant(mallory, { left: 2 * hour, tier: n % 2 ? "B" : "A" })] });
  await until(() => f.view().policyVersion >= before + 19, "the changes");
  await settle(150);
  // Eighteen that were free, and one more to take the tier away.
  assert.deepEqual([f.view().policyVersion - before, f.agent("Mallory").tier], [19, "A"]);
  f.time.advance(61_000);
  await line.inTime({ grants: [grant(mallory, { left: 2 * hour })] });
  assert.equal(f.agent("Mallory").tier, "B");
});

const names = Array.from({ length: 16 }, (_, n) => n.toString(16).padStart(32, "0"));
const all = (extra: object = {}, chats = names) => chats.map(name => grant(name, extra));
// Says something that a minute has no room for. It is not confirmed until the next
// one, and then the repeat of the same state does the rest.
async function held(f: Service, line: Awaited<ReturnType<typeof open>>, grants: ReturnType<typeof grant>[]) {
  const rev = line.say({ grants });
  await until(() => line.heard()!.seen === null, "the answer that something waits");
  return async () => {
    f.time.advance(61_000);
    line.say({ rev, grants: grants.map(item => ({ ...item, left: Math.max(0, item.left - 61_000) })) });
    // No further, or the changes that this used are free again before the test counts on them.
    await until(() => line.heard()!.seen === rev, "the rest");
  };
}

test("more new sessions than a minute allows start in the next one, and none is lost", slow, async t => {
  const { f, line } = await marked(t);
  // Ten changes for one chat, so that ten are left for fifteen others.
  for (let n = 0; n < 10; n++) await line.does({ grants: [grant(names[0]!, { tier: n % 2 ? "A" : "B" })] });
  const rest = await held(f, line, [grant(names[0]!, { tier: "A" }), ...all({}, names.slice(1))]);
  assert.equal(f.view().agents.length, 1 + 1 + 10);
  await rest();
  assert.equal(f.view().agents.length, 1 + 16);
});

test("a higher tier and an earlier end that find no room are said to wait, and are done after the minute", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: all({ tier: "A" }) });
  const mirrored = () => f.view().agents.filter(agent => agent.home);
  const raised = await held(f, line, all());
  assert.equal(mirrored().filter(agent => agent.tier === "B").length, 4);
  await raised();
  assert.ok(mirrored().every(agent => agent.tier === "B"));
  // Twelve of the twenty were used for that. Eight are left, and sixteen for ends.
  const soon = () => mirrored().filter(agent => agent.session!.expires! < f.time.clock() + 40 * minute).length;
  await line.does({ grants: all({ left: 50 * minute }) });
  const sooner = await held(f, line, all({ left: 30 * minute }));
  assert.equal(soon(), 8);
  await sooner();
  assert.equal(soon(), 16);
});

for (const [what, after] of [["an end", all({ tier: "A", left: 0 }, names.slice(0, 4))], ["a removal", []]] as const) {
  test(`${what} uses up a change of the minute`, slow, async t => {
    const { f, line } = await marked(t);
    await line.does({ grants: all({ tier: "A" }) });
    await line.does({ grants: [...after, ...all({ tier: "A" }, names.slice(4))] });
    const rest = await held(f, line, [...after, ...all({}, names.slice(4))]);
    const raised = () => f.view().agents.filter(agent => agent.home && agent.tier === "B").length;
    assert.equal(raised(), 0);
    await rest();
    assert.equal(raised(), 12);
  });
}

test("an end that comes nearer again and again has a limit in a minute, and the end itself counts at once", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory, { left: 8 * hour })] });
  const before = f.view().policyVersion;
  for (let n = 1; n <= 45; n++) line.say({ grants: [grant(mallory, { left: 8 * hour - n * 60_000 })] });
  await until(() => f.view().policyVersion >= before + 35, "the changes");
  await settle(150);
  // Nineteen that were free, and sixteen for all chats of that computer together.
  assert.equal(f.view().policyVersion - before, 35);
  line.say({ grants: [grant(mallory, { left: 0 })] });
  await until(() => f.view().policyVersion === before + 36, "the end");
  line.say({ grants: [] });
  await until(() => !f.agent("Mallory"), "the end of the session");
});

test("texts that wait when the mark goes are not handed over any more, in either direction", slow, async t => {
  const { f, other, line, iris, irisName } = await marked(t);
  const first = line.ownText(irisName, "Please answer");
  line.state({ out: [{ id: first, want: "go" }] });
  await waits(f, "Please answer");
  const [question] = (await iris.call("inbox")).texts!;
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  assert.equal((await iris.call("reply", { opId: opId(), message: question!.message, text: "My answer" })).error, undefined);
  confirmed(await unmark(f, other.id));
  const back = f.view().messages.find(item => item.text === "My answer")!.deliveries.find(item => item.agent.startsWith("operator@"))!;
  assert.deepEqual([back.state, back.reason], ["failed", "Not sent. That computer is not marked as your own any more."]);
  // And one from there that nobody has read yet.
  confirmed(await mark(f, other.id));
  const next = await open(f, other);
  await next.agree();
  const second = next.ownText(irisName, "Too late");
  next.state({ out: [{ id: second, want: "go" }] });
  await waits(f, "Too late");
  confirmed(await unmark(f, other.id));
  assert.deepEqual([stateOf(f, "Too late").state, stateOf(f, "Too late").reason], ["failed", "Not sent. That computer is not marked as your own any more."]);
  assert.deepEqual(await iris.reads(), []);
});

test("a text of his that cannot reach its reader restarts nothing and uses nothing up", slow, async t => {
  const { f, other, line: first, iris, irisName } = await marked(t);
  let line = first;
  const moss = await joins(f, "Moss", "builder");
  await openRoutes(f);
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  const stopped = () => f.view().chains!.ended.length;
  // Stops the chain, and sends his text while the reader is held.
  async function during(what: string, hold: () => Promise<unknown>, release: () => Promise<unknown>) {
    assert.equal((await write(moss, iris.id, `Question ${what}`)).error, undefined);
    await iris.call("inbox");
    assert.equal((await write(iris, moss.id, `Answer ${what}`)).error, "chain_ended");
    await hold();
    line.ownText(irisName, `Text ${what}`);
    await until(() => f.view().messages.some(item => item.text === `Text ${what}`), "the text");
    const now = stopped();
    await release();
    confirmed(await f.submit({ kind: "chain_resume" }));
    return now;
  }
  const pause = (paused: boolean) => async () => confirmed(await f.submit({ kind: "pause", agentId: iris.id, paused }));
  assert.equal(await during("paused", pause(true), pause(false)), 1);
  assert.equal(await during("frozen", () => freeze(f, true), () => freeze(f, false)), 1);
  // The other computer is frozen, or has not said over a new link what it holds.
  const thereFrozen = (frozen: boolean) => async () => {
    line.state({ frozen });
    await settle(100);
  };
  assert.equal(await during("frozen there", thereFrozen(true), thereFrozen(false)), 1);
  assert.equal(await during("over a new link", async () => {
    line.socket.destroy();
    await until(() => !f.machine(other.id)!.connected, "the lost link");
    line = await open(f, other);
    await line.does({ mark: first.mark });
    await line.does({ mark: first.mark });
  }, async () => {
    line.state();
    await settle(100);
  }), 1);
  // The only one of this hour is still there, and after it there is none.
  assert.equal(await during("free", async () => {}, async () => {}), 0);
  assert.equal(await during("too many", async () => {}, async () => {}), 1);
  // Also when its session has ended.
  confirmed(await f.submit({ kind: "session", agentId: moss.id, durationMs: 8 * hour, confirmed: false }));
  f.time.advance(2 * hour + 1);
  await line.does({ mark: first.mark });
  const wren = await joins(f, "Wren", "reviewer");
  await write(moss, wren.id, "Question at the end");
  await wren.call("inbox");
  assert.equal((await write(wren, moss.id, "Answer at the end")).error, "chain_ended");
  // Refused before it is stored, however many come.
  const stored = f.view().messages.length;
  for (let n = 0; n < 30; n++) line.ownText(irisName, `To an ended session ${n}`);
  assert.equal((await line.said(line.ownText(irisName, "To an ended session"))).code, "expired");
  assert.deepEqual([stopped(), f.view().messages.length], [1, stored]);
  // It used nothing up: the only one of this hour still lifts the stop.
  confirmed(await f.submit({ kind: "session", agentId: iris.id, durationMs: 8 * hour, confirmed: false }));
  const last = line.ownText(irisName, "After the extension");
  await until(() => f.view().messages.some(item => item.text === "After the extension"), "the text");
  assert.ok(last);
  assert.equal(stopped(), 0);
});

test("his messages use nothing up and set nothing back while no chain is stopped", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  const moss = await joins(f, "Moss", "builder");
  await openRoutes(f);
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  confirmed(await f.submit({ kind: "chain", limit: 5 }));
  const pair = [[moss, iris.id], [iris, moss.id]] as const;
  for (let n = 0; n < 4; n++) {
    const [from, to] = pair[n % 2]!;
    assert.equal((await write(from, to, `Agent ${n}`)).error, undefined);
    await (n % 2 ? moss : iris).call("inbox");
    line.ownText(irisName, `His ${n}`);
    await until(() => f.view().messages.some(item => item.text === `His ${n}`), "the text");
    assert.equal(f.view().own!.roomAt, null);
  }
  // The chain went on through all of them. A reset that nobody counts would be free.
  assert.equal((await write(moss, iris.id, "The fifth")).error, undefined);
  await iris.call("inbox");
  assert.equal((await write(iris, moss.id, "One too many")).error, "chain_ended");
  line.ownText(irisName, "Go on");
  await until(() => !f.view().chains!.ended.length, "the restart");
  assert.notEqual(f.view().own!.roomAt, null);
  // To take back the mark gives nothing back.
  const at = f.view().own!.roomAt;
  const { id } = f.view().machines.find(item => !item.host)!;
  await line.does({ mark: null });
  assert.equal(ownOf(f, id).agreed, false);
  assert.equal(f.view().own!.roomAt, at);
});

test("one that is as old as this computer allows, or claims to be older, is refused before anything is stored", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  const moss = await joins(f, "Moss", "builder");
  await openRoutes(f);
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  assert.equal((await write(moss, iris.id, "Question")).error, undefined);
  await iris.call("inbox");
  assert.equal((await write(iris, moss.id, "Answer")).error, "chain_ended");
  const before = f.view().messages.length;
  for (const ageMs of [2 * hour, 49 * hour, 50 * hour, 1e12]) {
    assert.deepEqual(await line.said(line.ownText(irisName, `Old ${ageMs}`, { ageMs })).then(({ state, code }) => [state, code]), ["failed", "old"]);
  }
  for (let n = 0; n < 60; n++) line.ownText(irisName, `Flood ${n}`, { ageMs: 1e12 });
  await settle(200);
  assert.equal(f.view().messages.length, before);
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const stored = () => db.prepare("SELECT COUNT(*) AS total FROM dash_link_in").get()!.total;
  assert.equal(stored(), 0);
  assert.deepEqual([f.view().chains!.ended.length, f.view().own!.roomAt], [1, null]);
  // A moment younger is taken, and does both.
  const id = line.ownText(irisName, "In time", { ageMs: 2 * hour - 1 });
  line.state({ out: [{ id, want: "go" }] });
  await waits(f, "In time");
  assert.deepEqual([stored(), f.view().chains!.ended.length], [1, 0]);
  assert.notEqual(f.view().own!.roomAt, null);
});

test("an age that no message can have is taken as 49 hours at most", slow, async t => {
  const { f, line, irisName } = await marked(t);
  await line.does({ grants: [grant(mallory)], routes: [{ from: "builder", to: "reviewer", tier: "B" }] });
  line.text(mallory, irisName, "Of an agent", { ageMs: 1e12 });
  await until(() => f.view().messages.some(item => item.text === "Of an agent"), "the text");
  assert.equal(f.view().messages[0]!.at, f.time.clock() - 49 * hour);
  assert.equal(stateOf(f, "Of an agent").state, "failed");
});

test("the names of his messages that failed are forgotten like others, and those that can be answered stay", slow, async t => {
  const { f, other, line, iris, irisName } = await marked(t);
  confirmed(await f.submit({ kind: "session", agentId: iris.id, durationMs: 168 * hour, confirmed: false }));
  const go: string[] = [];
  const his = async (text: string) => {
    go.push(line.ownText(irisName, text));
    line.state({ out: go.map(id => ({ id, want: "go" })) });
    await waits(f, text);
  };
  await his("Read");
  await iris.call("inbox");
  await his("Unread");
  // As a computer with an earlier version, or a crash, may have left them.
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    try {
      db.exec("UPDATE dash_deliveries SET state = 'failed' WHERE state = 'queued'");
      db.exec(`UPDATE dash_link_in SET at = at - ${100 * hour}`);
      db.exec(`UPDATE dash_messages SET at = at - ${100 * hour}`);
    } finally { db.close(); }
  });
  Object.assign(iris, await chat(f, iris.identity));
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const names = () => db.prepare("SELECT m.body FROM dash_link_in l JOIN dash_messages m ON m.seq = l.message ORDER BY l.message").all().map(row => row.body);
  assert.deepEqual(names(), ["Read", "Unread"]);
  // The next one that is stored clears what is old.
  const next = await open(f, other);
  await next.inTime({ mark: line.mark });
  await next.inTime({ mark: line.mark });
  next.ownText(irisName, "Later");
  await until(() => names().includes("Later"), "the next one");
  assert.deepEqual(names(), ["Read", "Later"]);
});

test("the name of a message that he wrote there is forgotten once the access of its reader was revoked", slow, async t => {
  const { host, away, awayId, iris, irisThere } = await own(t);
  const moss = await joins(away, "Moss", "reviewer");
  const mossThere = (await appears(host, "Moss")).id;
  for (const id of [iris.id, moss.id]) confirmed(await away.submit({ kind: "session", agentId: id, durationMs: 168 * hour, confirmed: false }));
  const file = (f: Service) => join(f.stateDirectory, "tasks.sqlite");
  const names = (f: Service, way: string) => {
    const db = new DatabaseSync(file(f), { readOnly: true });
    try { return db.prepare(`SELECT m.body FROM dash_link_${way} l JOIN dash_messages m ON m.seq = l.message ORDER BY l.message`).all().map(row => row.body); } finally { db.close(); }
  };
  const all = () => [names(host, "out"), names(away, "in")];
  const his = async (id: string, text: string, reader: { reads(): Promise<string[]> }) => {
    await tell(host, id, text);
    await waits(away, text);
    assert.deepEqual(await reader.reads(), [text]);
    await until(() => stateOf(host, text).state === "delivered", "the receipt");
  };
  const age = (f: Service) => {
    const db = new DatabaseSync(file(f));
    try {
      db.exec("PRAGMA busy_timeout=2000");
      for (const way of ["in", "out"]) db.exec(`UPDATE dash_link_${way} SET at = at - ${100 * hour}`);
    } finally { db.close(); }
  };
  await his(irisThere, "To Iris", iris);
  await his(mossThere, "To Moss", moss);
  for (const f of [host, away]) age(f);
  // Both have a session, so each can still answer.
  await his(mossThere, "Next", moss);
  assert.deepEqual(all(), [["To Iris", "To Moss", "Next"], ["To Iris", "To Moss", "Next"]]);
  confirmed(await away.submit({ kind: "revoke", agentId: iris.id }));
  await until(() => !host.agent("Iris"), "the end of Iris on Studio");
  assert.equal(ownOf(host, awayId).counts, true);
  await his(mossThere, "Last", moss);
  assert.deepEqual(all(), [["To Moss", "Next", "Last"], ["To Moss", "Next", "Last"]]);
});

test("a restart of chains is counted only when one is stopped, and the count outlasts the service", slow, async t => {
  const { f, other, line: first, iris, irisName } = await marked(t);
  let line = first;
  const moss = await joins(f, "Moss", "builder");
  await openRoutes(f);
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  const his = async (text: string) => {
    line.ownText(irisName, text);
    await until(() => f.view().messages.some(item => item.text === text), "the text");
    return f.view().chains!.ended.length;
  };
  let round = 0;
  const stop = async () => {
    round++;
    assert.equal((await write(moss, iris.id, `Question ${round}`)).error, undefined);
    await iris.call("inbox");
    assert.equal((await write(iris, moss.id, `Answer ${round}`)).error, "chain_ended");
  };
  for (const text of ["Nothing is stopped", "Still nothing"]) assert.equal(await his(text), 0);
  await stop();
  // So that no wake leaves the last hour at the same moment as this one.
  f.time.advance(1_000);
  assert.equal(await his("The one of this hour"), 0);
  await f.restart();
  Object.assign(iris, await chat(f, iris.identity));
  Object.assign(moss, await chat(f, moss.identity));
  line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state();
  await line.inTime({ mark: first.mark });
  await stop();
  assert.equal(await his("One too many"), 1);
  // When there is room again the page hears of it, although nothing else happens.
  const at = f.view().own!.roomAt!;
  f.time.advance(at - f.time.clock() - 1);
  assert.equal(f.view().own!.roomAt, at);
  f.time.advance(1);
  assert.equal(f.view().own!.roomAt, null);
});

test("a number that is set below what this hour has used says until when, and the page hears of the end", slow, async t => {
  const { f, line, iris, irisName } = await marked(t);
  const moss = await joins(f, "Moss", "builder");
  await openRoutes(f);
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  confirmed(await f.submit({ kind: "own_restarts", perHour: 2 }));
  await write(moss, iris.id, "Question");
  await iris.call("inbox");
  assert.equal((await write(iris, moss.id, "Answer")).error, "chain_ended");
  // So that no wake leaves the last hour at the same moment.
  f.time.advance(1_000);
  const used = f.time.clock();
  line.ownText(irisName, "Go on");
  await until(() => !f.view().chains!.ended.length, "the restart");
  assert.equal(f.view().own!.roomAt, null);
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  assert.equal(f.view().own!.roomAt, used + hour);
  f.time.advance(hour - 1);
  assert.equal(f.view().own!.roomAt, used + hour);
  f.time.advance(1);
  assert.equal(f.view().own!.roomAt, null);
});

test("tier C that was confirmed here does not follow the session into another role", slow, async t => {
  const { f, line } = await marked(t);
  await line.does({ grants: [grant(mallory, { tier: "C" })] });
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "C", confirmed: true }));
  await line.does({ grants: [grant(mallory, { tier: "C", left: 2 * hour })] });
  assert.equal(f.agent("Mallory").tier, "C");
  // The role and tier C in one state, so no lower tier comes in between.
  await line.does({ grants: [grant(mallory, { tier: "C", role: "reviewer" })] });
  assert.deepEqual([f.agent("Mallory").role, f.agent("Mallory").tier], ["reviewer", "B"]);
});

test("a text that waits here is held over a new link until both marks were said again", slow, async t => {
  const { f, other, line, iris, irisName } = await marked(t);
  const allowed = { grants: [grant(mallory)], routes: [{ from: "builder", to: "reviewer", tier: "B" }] };
  await line.does(allowed);
  const ids = [line.text(mallory, irisName, "Of an agent"), line.ownText(irisName, "Of him")];
  const go = { out: ids.map(id => ({ id, want: "go" })) };
  line.state(go);
  await waits(f, "Of an agent");
  await waits(f, "Of him");
  line.socket.destroy();
  await until(() => !f.machine(other.id)!.connected, "the lost link");
  const next = await open(f, other);
  next.list([mallory]);
  next.state(go);
  for (const text of ["Of an agent", "Of him"]) await until(() => /has not said over this link/.test(stateOf(f, text).reason ?? ""), text);
  assert.deepEqual(await iris.reads(), []);
  // The first state brings the mark of before, and then they go.
  await next.does({ ...allowed, mark: line.mark });
  await next.does({ ...allowed, mark: line.mark });
  await waits(f, "Of him");
  assert.deepEqual((await iris.reads()).sort(), ["Of an agent", "Of him"]);
});

test("a text of a chat goes only when the other computer knows of its session", slow, async t => {
  const { f, line } = await marked(t);
  await openRoutes(f);
  await line.does({ grants: [grant(mallory, { role: "reviewer" })] });
  line.list([mallory]);
  await until(() => f.agent("Mallory").state === "waiting", "the chat");
  const moss = await joins(f, "Moss", "builder");
  assert.equal((await write(moss, f.agent("Mallory").id, "Too soon")).error, undefined);
  await settle(100);
  assert.match(stateOf(f, "Too soon").reason!, /has not said over this link/);
  await line.does({ grants: [grant(mallory, { role: "reviewer" })] });
  await until(() => line.last("chat_text"), "the text");
});
