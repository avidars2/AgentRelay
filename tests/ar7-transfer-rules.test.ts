// The rules behind a transfer at each of its moments (AR7, slice 5c), on two assembled services. Every change is an
// action of the operator on one of the two computers, as he would make it on the page.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { chatName } from "../src/dashboard/text/chat-frames.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { cut, freeze, joins, openRoutes } from "./ar12-machines-kit.js";
import { unmark } from "./ar12-own-kit.js";
import { route } from "./ar12-text-kit.js";
import { between, over, type Between } from "./ar7-assembled-kit.js";

const long = { timeout: 180_000 };
type Change = (f: Between) => Promise<unknown>;
const pause = (side: "host" | "away", who: (f: Between) => string, paused = true): Change => async f => confirmed(await f[side].submit({ kind: "pause", agentId: who(f), paused }));
const revoke = (side: "host" | "away", who: (f: Between) => string): Change => async f => confirmed(await f[side].submit({ kind: "revoke", agentId: who(f) }));
const none = (side: "host" | "away"): Change => async f => { for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]] as const) await route(f[side], from, to, null); };
const sable = (f: Between) => f.sable.id, iris = (f: Between) => f.iris.id, sableThere = (f: Between) => f.sableThere, irisThere = (f: Between) => f.irisThere;

test("a folder goes from a chat on one computer to a chat on the other, and each computer counts it once", long, async t => {
  const f = await between(t);
  await f.receive(true);
  const id = await f.send(await f.folder(3));
  await f.ends(id);
  assert.deepEqual([f.said(id), f.arrived().length, f.counts()], [["arrived null", "arrived null"], 1, [1, 1]]);
  assert.equal(f.line(f.away, id)!.name, "art");
});

// The wish of a chat --------------------------------------------------------------------------------------

test("the wish of a chat: marks, both chats, limit and role limit are asked before the disk", long, async t => {
  const f = await between(t), { host } = f;
  // Nothing lies there, so a wish that came as far as the disk is refused for that.
  const nothing = "/there/is/nothing", code = async () => { const said = await f.wish(nothing, "file"); return said.ok ? said.state : said.code; };
  const disk = await code();
  assert.ok(!["held", "receiver", "route", "transfer_limit", "session"].includes(disk), disk);
  for (const [what, change, said, back] of [
    ["the sender paused", pause("host", sable), "held", pause("host", sable, false)],
    ["the receiver paused", pause("host", irisThere), "held", pause("host", irisThere, false)],
    ["a freeze here", () => freeze(host, true), "held", () => freeze(host, false)],
    ["no role limit", none("host"), "route", () => openRoutes(host)],
    ["the limit", async () => { host.app.tasks.batch(() => f.fill(host)); }, "transfer_limit", async () => { confirmed(await host.submit({ kind: "chain_resume" })); }]
  ] as [string, Change, string, Change][]) {
    await change(f);
    assert.equal(await code(), said, what);
    await back(f);
    assert.equal(await code(), disk, `after ${what}`);
  }
  // The switch and the limit of the other computer are told by it later. Tier A asks him, and stops nothing.
  await f.tier(host, f.sable.id, "A");
  assert.equal(await code(), disk);
  confirmed(await unmark(host, f.awayId));
  assert.equal(await code(), "receiver");
  await revoke("host", sable)(f);
  assert.equal(await code(), "session");
});

// The receiving computer ----------------------------------------------------------------------------------

test("the receiving computer: what each thing alone answers for a new transfer and for one that goes on", long, async t => {
  const f = await between(t), { host, away, hostId } = f;
  await f.receive(true);
  const { rules, names } = f.sides.away.rules, offered = { id: crypto.randomUUID(), from: "x", to: "y", kind: "folder" as const, first: "art", files: 1, bytes: 1, rows: 1, digest: "", left: 0, asked: false };
  const chats = { from: f.sableThere, to: f.iris.id };
  // Whether the computer counts, a new one, one that goes on, the two chats without a question and with his yes.
  const says = () => [rules.counts(hostId), rules.takes(hostId, false), rules.takes(hostId, true), rules.may(hostId, offered, chats), rules.may(hostId, { ...offered, asked: true }, chats)];
  const usual = [true, null, null, null, null];
  assert.deepEqual(says(), usual);
  const homeSays = (tier: string) => f.until(() => away.agent("Sable").home?.tier === tier, `tier ${tier} at home`);
  const raised = async () => {
    await f.tier(host, f.sable.id, "B");
    await homeSays("B");
    assert.equal(rules.may(hostId, { ...offered, asked: true }, chats), "route", "only he takes his choice back");
    await f.tier(away, f.sableThere, "B");
  };
  const table: [string, Change, unknown[], Change][] = [
    ["switched off", () => f.receive(false), [true, "off", "off", null, null], () => f.receive(true)],
    ["everything here frozen", () => freeze(away, true), [true, "held", "held", "held", "held"], () => freeze(away, false)],
    ["the other computer frozen", () => freeze(host, true), [true, null, null, "held", "held"], () => freeze(host, false)],
    // The limit is only for new ones.
    ["the limit", async () => { away.app.tasks.batch(() => f.fill(away)); }, [true, "limit", null, null, null], async () => { confirmed(await away.submit({ kind: "chain_resume" })); }],
    ["the reader paused", pause("away", iris), [true, null, null, "held", "held"], pause("away", iris, false)],
    ["the writer paused here", pause("away", sableThere), [true, null, null, "held", "held"], pause("away", sableThere, false)],
    ["the writer paused at home", pause("host", sable), [true, null, null, "held", "held"], pause("host", sable, false)],
    ["no role limit", none("host"), [true, null, null, "route", "route"], () => openRoutes(host)],
    // Nobody is asked here, and the other computer does not know of it.
    ["the writer lowered only here", () => f.tier(away, f.sableThere, "A"), [true, null, null, "route", "route"], () => f.tier(away, f.sableThere, "B")],
    // His choice here stands also when the other computer says tier A too, whichever came first.
    ["the writer lowered here and then at home", async () => { await f.tier(away, f.sableThere, "A"); await f.tier(host, f.sable.id, "A"); await homeSays("A"); }, [true, null, null, "route", "route"], raised],
    ["the writer lowered at home and then here", async () => { await f.tier(host, f.sable.id, "A"); await homeSays("A"); await f.tier(away, f.sableThere, "A"); }, [true, null, null, "route", "route"], raised],
    // Both computers know of these, so the other one asked him. Without his yes it waits, and never goes.
    ["the reader lowered at home", () => f.tier(away, f.iris.id, "A"), [true, null, null, "held", null], () => f.tier(away, f.iris.id, "B")],
    ["the writer lowered at home", () => f.tier(host, f.sable.id, "A"), [true, null, null, "held", null], () => f.tier(host, f.sable.id, "B")],
    ["the role limit lowered", () => openRoutes(host, "A"), [true, null, null, "held", null], () => openRoutes(host)]
  ];
  for (const [what, change, said, back] of table) {
    await change(f);
    await f.until(() => JSON.stringify(says()) === JSON.stringify(said), `${what}: ${JSON.stringify(said)}`).catch(error => { throw new Error(`${(error as Error).message}, but ${JSON.stringify(says())}`); });
    await back(f);
    await f.until(() => JSON.stringify(says()) === JSON.stringify(usual), `the usual after ${what}`);
  }
  // Another computer, a chat of this one as the writer, and the same chat twice.
  assert.deepEqual([rules.counts("nobody"), rules.takes("nobody", false), rules.may("nobody", offered, chats)], [false, "off", "route"]);
  assert.deepEqual([[f.iris.id, f.sableThere], [f.iris.id, f.iris.id], [f.sableThere, f.sableThere], ["nobody", f.iris.id]].map(([from, to]) => rules.may(hostId, offered, { from: from!, to: to! })), Array(4).fill("route"));

  // The names. Both computers use the same one for a chat, and each lookup knows its own side only.
  const there = f.sides.host.rules.names, writer = there.there(f.sable.id, f.awayId)!, reader = there.there(f.irisThere, f.awayId)!;
  assert.ok(writer && reader && writer !== reader);
  assert.deepEqual([names.theirs(writer, hostId), names.mine(reader, hostId)], [f.sableThere, f.iris.id]);
  assert.deepEqual([names.theirs(reader, hostId), names.mine(writer, hostId), names.mine(reader, "nobody"), names.theirs(writer, "nobody"), names.theirs("", hostId), names.mine("", hostId)], Array(6).fill(null));
  assert.deepEqual([there.there(f.irisThere, "nobody"), there.there("nobody", f.awayId)], [null, null]);

  // A chat that he keeps on this computer has no name for the other one, and nothing comes for it.
  const wren = await joins(away, "Wren", "reviewer", { keepHere: true });
  assert.deepEqual([away.agent("Wren").keptHere, names.there(wren.id, hostId), names.mine(chatName(wren.id, hostId), hostId)], [true, null, null]);
  assert.equal(rules.may(hostId, { ...offered, asked: true }, { from: f.sableThere, to: wren.id }), "route");
  // Nor has one whose working session is over.
  const late = await joins(away, "Late", "reviewer");
  assert.equal(names.mine(chatName(late.id, hostId), hostId), late.id);
  confirmed(await away.submit({ kind: "revoke", agentId: late.id }));
  assert.equal(names.mine(chatName(late.id, hostId), hostId), null);

  // The marks. Taken back on either side it counts at once, and nothing is only held.
  confirmed(await unmark(host, f.awayId));
  await f.until(() => !rules.counts(hostId), "the end of the mark");
  assert.deepEqual(says(), [false, "off", "off", "route", "route"]);
  await f.markAgain();
  assert.deepEqual([rules.counts(hostId), rules.takes(hostId, true)], [true, "off"], "a new mark switches nothing on");
});

test("the question about the size: marks, the switch, a freeze and the limit answer it, and he sees only which computer asked", long, async t => {
  const f = await between(t), { host, away } = f;
  await f.receive(true);
  const size = { files: 1, bytes: 10 }, asks = () => f.sides.host.running.port.offer({ session: f.irisThere, machine: f.awayId, key: "" }, size, f.sable.id);
  assert.equal(await asks(), true);
  await f.receive(false);
  assert.equal(await asks(), false);
  await f.receive(true);
  await freeze(away, true);
  assert.equal(await asks(), false);
  await freeze(away, false);
  // Tier A there is not known before the yes.
  await f.tier(away, f.sableThere, "A");
  assert.equal(await asks(), true);
  away.app.tasks.batch(() => f.fill(away));
  assert.equal(await asks(), "limit");
  assert.deepEqual(away.view().transferLimit!.stopped.map(({ where, machine, from, to, kind }) => [where, machine, from, to, kind]), [["here", f.hostId, null, null, null]]);
  // A chat hears that it is the limit there, and he sees it on this page too.
  const said = await f.wish(f.sides.host.made.put("users/me/work/one/note.txt"), "file");
  assert.equal(said.ok ? said.state : said.code, "transfer_limit_there");
  assert.deepEqual(host.view().transferLimit!.stopped.map(({ where, from, to }) => [where, from, to]), [["there", f.sable.id, f.irisThere]]);
  // He lets the chats go on there, and this computer hears of it.
  confirmed(await away.submit({ kind: "chain_resume" }));
  await f.until(() => !host.view().transferLimit!.stopped.length, "room there");
  assert.equal(await asks(), true);
  confirmed(await unmark(away, f.hostId));
  assert.equal(await asks(), false);
});

// His yes and the start -----------------------------------------------------------------------------------

test("his yes and the start: what ended meanwhile starts nothing, and what is only held starts by itself", long, async t => {
  const f = await between(t), { host } = f, path = await f.folder(2), states: string[] = [];
  await f.receive(true);
  const state = (id: string) => String(f.line(host, id)?.state);
  const yes = async (asked: boolean) => {
    f.sides.host.control.ready = false;
    if (asked) await f.tier(host, f.sable.id, "A");
    const id = await f.send(path);
    if (asked) { await f.allow(id); await f.tier(host, f.sable.id, "B"); }
    return id;
  };
  const go = () => { f.sides.host.control.ready = true; host.app.files.goOn(); };
  for (const [what, change, back] of [
    ["the limit", async () => { host.app.tasks.batch(() => f.fill(host)); }, async () => { confirmed(await host.submit({ kind: "chain_resume" })); }],
    ["a freeze here", () => freeze(host, true), () => freeze(host, false)]
  ] as [string, Change, Change][]) {
    const id = await yes(true);
    await change(f);
    go();
    await new Promise(done => setTimeout(done, 300));
    assert.deepEqual([state(id), f.row(host, id)], ["allowed", null], what);
    await back(f);
    await f.ends(id);
    assert.deepEqual(f.said(id), ["arrived null", "arrived null"], what);
  }
  for (const [what, change, back] of [
    ["the sender paused", pause("host", sable), pause("host", sable, false)], ["the receiver paused", pause("host", irisThere), pause("host", irisThere, false)],
    ["no role limit", none("host"), () => openRoutes(host)],
    ["the folder", async () => { confirmed(await host.submit({ kind: "folder_remove", folderId: host.view().approvedFolders![0]!.id })); }, () => f.folder(2)],
    ["the mark", async () => { confirmed(await unmark(host, f.awayId)); }, () => f.markAgain()]
  ] as [string, Change, Change][]) {
    const id = await yes(what !== "the folder");
    await change(f);
    await back(f);
    go();
    await new Promise(done => setTimeout(done, 100));
    states.push(`${what}: ${state(id)} ${f.row(host, id) === null}`);
  }
  assert.deepEqual(states, ["the sender paused", "the receiver paused", "no role limit", "the folder", "the mark"].map(what => `${what}: cancelled true`));
});

test("tier A before the start makes a question of a wish that needed none, and his yes sends it", long, async t => {
  const f = await between(t), { host, away } = f;
  await f.receive(true);
  f.sides.host.control.ready = false;
  const id = await f.send(await f.folder(2));
  assert.equal(host.view().transferQuestions!.length, 0);
  await f.tier(away, f.iris.id, "A");
  await f.until(() => host.view().transferQuestions!.length === 1, "the question");
  f.sides.host.control.ready = true;
  host.app.files.goOn();
  assert.equal(f.row(host, id), null);
  await f.allow(id);
  await f.ends(id);
  assert.deepEqual(f.said(id), ["arrived null", "arrived null"]);
});

// The offer, and again before the transfer is taken -------------------------------------------------------

// The other computer learns of none of these before it offers.
const onlyThere: [string, Change, string, Change][] = [
  ["switched off", f => f.receive(false), "failed there_off", f => f.receive(true)],
  ["the writer lowered only there", f => f.tier(f.away, f.sableThere, "A"), "failed route", f => f.tier(f.away, f.sableThere, "B")],
  ["the limit there", async f => { f.away.app.tasks.batch(() => f.fill(f.away)); }, "failed limit", async f => { confirmed(await f.away.submit({ kind: "chain_resume" })); }]
];
test("an offer: the receiving computer asks its switch, both chats, the tier and its limit before it lists anything", long, async t => {
  const f = await between(t), { host, away } = f, path = await f.folder(2);
  await f.receive(true);
  for (const [what, change, said, back] of onlyThere) {
    f.sides.host.control.ready = false;
    const id = await f.send(path);
    await change(f);
    f.sides.host.control.ready = true;
    host.app.files.goOn();
    await f.until(() => String(f.row(host, id)?.state) === "failed", what, id);
    assert.deepEqual([f.said(id), away.app.transferParts.received.parts()], [[said, null], []], what);
    // With the limit he sees who wanted to send. The offer names both chats. When that computer was only asked to make the connection, which
    // depends on who made the link, it knows no more than which computer it was.
    if (what === "the limit there") {
      const stopped = away.view().transferLimit!.stopped.map(({ machine, from, to, kind }) => JSON.stringify([machine, from, to, kind]));
      assert.ok(stopped.length === 1 && [[f.hostId, f.sableThere, f.iris.id, "folder"], [f.hostId, null, null, null]].some(row => JSON.stringify(row) === stopped[0]), JSON.stringify(stopped));
    }
    await back(f);
  }
});
test("again before it is taken: what changed while the folders were made ends it, and nothing stays there", long, async t => {
  const f = await between(t), { host, away } = f, { made } = f.sides.away;
  // The other computer makes a folder in the sent one, and that is where it is held up.
  f.sides.host.made.put("users/me/work/art/deep/f2");
  const path = await f.folder(2);
  await f.receive(true);
  for (const [what, change, said, back] of onlyThere) {
    const hang = made.put("hang-folders"), id = await f.send(path);
    await f.until(() => away.app.transferParts.received.parts().length === 1, "the folders that are being made", id);
    await change(f);
    rmSync(hang);
    await f.until(() => String(f.row(host, id)?.state) === "failed", what, id);
    await f.until(() => !away.app.transferParts.received.parts().length, "the end of the part");
    assert.deepEqual(f.said(id), [said, null], what);
    await back(f);
  }
  // A freeze only holds it. It is offered again by itself.
  const hang = made.put("hang-folders"), id = await f.send(path);
  await f.until(() => away.app.transferParts.received.parts().length === 1, "the folders that are being made", id);
  await freeze(away, true);
  rmSync(hang);
  await f.until(() => String(f.row(host, id)?.reason) === "held", "held", id);
  assert.equal(f.row(away, id), null);
  await freeze(away, false);
  await f.ends(id);
  // The ones that failed before they ran took a place where they came from, and nothing was stored of them there.
  assert.deepEqual([f.said(id), f.counts()], [["arrived null", "arrived null"], [onlyThere.length + 1, 1]]);
});

// Each piece ----------------------------------------------------------------------------------------------

test("each piece: what ends a transfer that runs ends it on both sides, and nothing of it stays there", long, async t => {
  const said: Record<string, unknown> = {};
  for (const [what, change] of [
    ["switched off there", f => f.receive(false)],
    ["the mark taken back here", async f => confirmed(await unmark(f.host, f.awayId))],
    ["the mark taken back there", async f => confirmed(await unmark(f.away, f.hostId))],
    ["the writer over at home", revoke("host", sable)], ["the reader over at home", revoke("away", iris)],
    ["the writer over there", revoke("away", sableThere)], ["the reader over here", revoke("host", irisThere)],
    ["no role limit", none("host")], ["the writer lowered only there", f => f.tier(f.away, f.sableThere, "A")],
    ["the folder off the list", async f => confirmed(await f.host.submit({ kind: "folder_remove", folderId: f.host.view().approvedFolders![0]!.id }))]
  ] as [string, Change][]) await t.test(what, async t => {
    const f = await between(t);
    await f.receive(true);
    const path = await f.folder(3);
    let changed = false;
    f.before(1, async () => { changed = true; await change(f); });
    const id = await f.send(path);
    await f.ends(id);
    await f.until(() => !f.away.app.transferParts.received.parts().length, "the end of the part", id);
    assert.deepEqual([changed, f.arrived()], [true, []]);
    // Both hear of a role limit, and either word can come first there.
    said[what] = what === "no role limit" ? [f.said(id)[0], f.row(f.away, id)!.state] : f.said(id);
  });
  // Sender and receiver. One of them says why, and the other one that its computer did not end it.
  assert.deepEqual(said, {
    "switched off there": ["cancelled null", "cancelled here_off"],
    "the mark taken back here": ["cancelled over", "cancelled here_off"], "the mark taken back there": ["cancelled over", "cancelled here_off"],
    "the writer over at home": ["cancelled over", "cancelled rules"], "the reader over at home": ["cancelled over", "cancelled rules"],
    "the writer over there": ["cancelled null", "cancelled rules"], "the reader over here": ["cancelled over", "cancelled null"],
    "no role limit": ["cancelled rules", "cancelled"], "the writer lowered only there": ["cancelled null", "cancelled rules"],
    "the folder off the list": ["cancelled rules", "cancelled null"]
  });
});

const arrives = ["arrived null", "arrived null"];
test("each piece: a freeze, a pause and tier A hold a transfer that runs, and the limit does not", long, async t => {
  const f = await between(t), { host, away } = f, path = await f.folder(3);
  await f.receive(true);
  let sent = 0;
  // Whether something went while it was held.
  const quiet = async () => { const was = sent; await new Promise(done => setTimeout(done, 250)); return sent === was; };
  const runs = async (change: Change) => {
    let changed = false;
    f.sides.host.control.before = async (_, at) => { sent++; if (at === 1 && !changed) { changed = true; await change(f); } };
    const id = await f.send(path);
    await f.until(() => changed && f.row(host, id)?.state !== "running", "the change", id);
    return id;
  };
  for (const [what, change, back] of [
    ["a freeze here", () => freeze(host, true), () => freeze(host, false)], ["a freeze there", () => freeze(away, true), () => freeze(away, false)],
    ["the writer paused at home", pause("host", sable), pause("host", sable, false)], ["the reader paused at home", pause("away", iris), pause("away", iris, false)],
    ["the writer paused there", pause("away", sableThere), pause("away", sableThere, false)], ["the reader paused here", pause("host", irisThere), pause("host", irisThere, false)]
  ] as [string, Change, Change][]) {
    const id = await runs(change);
    await f.becomes(host, id, "paused");
    await f.becomes(away, id, "paused");
    // Also after the time of some new tries.
    for (const one of f.both) one.time.advance(60_000);
    assert.deepEqual([await quiet(), away.app.transferParts.received.parts().filter(part => part.state === "open").length, f.arrived().length], [true, 1, 0], what);
    await back(f);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.arrived().length], [arrives, 1], what);
    f.clear();
  }
  // Tier A that both computers know of becomes a question to him, and his yes goes on with the same files.
  for (const [what, change, back] of [
    ["the writer", f => f.tier(host, f.sable.id, "A"), f => f.tier(host, f.sable.id, "B")], ["the reader", f => f.tier(away, f.iris.id, "A"), f => f.tier(away, f.iris.id, "B")],
    ["the role limit", () => openRoutes(host, "A"), () => openRoutes(host)]
  ] as [string, Change, Change][]) {
    const id = await runs(change);
    await f.becomes(host, id, "asked");
    assert.equal(await quiet(), true);
    await f.allow(id);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.arrived().length], [arrives, 1], what);
    f.clear();
    await back(f);
    await f.until(() => away.app.transferParts.rules.grantOf(f.sableThere)?.tier === "B" && host.app.transferParts.rules.grantOf(f.irisThere)?.tier === "B" && away.view().own!.routes.every(route => route.tier === "B"), "tier B on both");
  }
  const id = await (async () => {
    f.sides.host.control.before = () => {};
    f.before(1, () => { for (const one of f.both) one.app.tasks.batch(() => f.fill(one)); });
    return f.send(path);
  })();
  await f.ends(id);
  assert.deepEqual([f.said(id), f.both.map(one => one.app.transferParts.limit.isFull())], [arrives, [true, true]]);
});

test("tier A that he set here refuses a chat also when its computer says tier A too, and over a new start and a new mark", long, async t => {
  const f = await between(t), { host, away } = f, path = await f.folder(2);
  await f.receive(true);
  // At home first, so that nothing changes here when he sets it. The other computer asks him, and says that he was asked.
  await f.tier(host, f.sable.id, "A");
  await f.until(() => away.agent("Sable").tier === "A", "tier A from home");
  await f.tier(away, f.sableThere, "A");
  const sends = async () => { const id = await f.send(path); await f.allow(id); await f.until(() => over.includes(String(f.row(host, id)?.state)), "the end", id); return f.said(id); };
  assert.deepEqual(await sends(), ["failed route", null]);
  await f.restart(away);
  await f.linked();
  assert.deepEqual([await sends(), f.arrived()], [["failed route", null], []]);
  // A new mark brings a new working session, and his choice goes with it.
  confirmed(await unmark(away, f.hostId));
  await f.markAgain();
  await f.until(() => away.agent("Sable")?.tier === "A", "the chat again");
  await f.tier(host, f.sable.id, "B");
  await f.until(() => away.agent("Sable").home?.tier === "B", "tier B at home");
  assert.equal(away.agent("Sable").tier, "A");
});

// What ends one is not hidden by what only holds it, and does not come back.
const off: Change = async f => { await f.receive(false); await f.linked(); await f.receive(true); };
const outage = (f: Between) => {
  const { devices } = f.away.app, { capability } = devices;
  devices.capability = () => ({ available: false, reason: "The credential store did not answer." });
  f.away.app.files.review();
  return () => { devices.capability = capability; f.away.app.files.review(); };
};
test("a freeze or a pairing that does not work hides no lasting end, and what is taken back before it is over brings nothing back", long, async t => {
  for (const [held, hold] of [["a freeze", async f => { await freeze(f.away, true); return () => freeze(f.away, false); }], ["pairing", async f => outage(f)]] as [string, (f: Between) => Promise<() => unknown>][]) {
    for (const [what, change, back] of [
      ["the chat lowered", f => f.tier(f.away, f.sableThere, "A"), f => f.tier(f.away, f.sableThere, "B")],
      ["no role limit", none("host"), f => openRoutes(f.host)]
    ] as [string, Change, Change][]) await t.test(`${held}: ${what}`, async t => {
      const f = await between(t), { away, host } = f;
      await f.receive(true);
      const path = await f.folder(3);
      let go: (() => unknown) | undefined;
      f.before(1, async () => { go = await hold(f); });
      const id = await f.send(path);
      await f.becomes(away, id, "paused");
      await f.becomes(host, id, "paused");
      // Nothing but the hold, so it waits.
      for (const one of f.both) one.time.advance(60_000);
      await new Promise(done => setTimeout(done, 200));
      assert.deepEqual(f.both.map(one => f.row(one, id)!.state), ["paused", "paused"]);
      await change(f);
      await f.becomes(away, id, "cancelled");
      await back(f);
      await go!();
      await f.ends(id);
      assert.deepEqual([f.row(away, id)!.reason, String(f.row(host, id)!.state), f.arrived()], ["rules", "cancelled", []]);
    });
  }
  // A new offer hears the end too, and does not wait.
  const f = await between(t), { host, away } = f;
  await f.receive(true);
  f.sides.host.control.ready = false;
  const id = await f.send(await f.folder(2));
  await f.tier(away, f.sableThere, "A");
  const go = outage(f);
  f.sides.host.control.ready = true;
  host.app.files.goOn();
  await f.until(() => over.includes(String(f.row(host, id)?.state)) || f.row(host, id)?.reason === "held", "the answer", id);
  // Asked only for the connection, the other computer knows no chats yet and says held.
  if (f.row(host, id)!.reason === "held") { go(); await f.until(() => over.includes(String(f.row(host, id)?.state)), "the end", id); }
  assert.deepEqual(f.said(id), ["failed route", null]);
});

let last = "";
// All files came, and the received folder does not give the name. finish: what the disk says to that.
async function whole(t: Parameters<typeof between>[0], finish: (real: () => Promise<unknown>) => Promise<unknown>, first = (_: Between["sides"]["away"]["made"]) => {}) {
  const f = await between(t), { received } = f.away.app.transferParts, real = received.finish;
  await f.receive(true);
  first(f.sides.away.made);
  received.finish = ((...what: Parameters<typeof real>) => finish(() => real(...what))) as typeof real;
  const id = await f.send(await f.folder(2));
  await f.until(() => f.row(f.away, id)?.state === "checking", "all files", id);
  // What lies in the received folder, with the parts that the page does not show.
  const place = f.away.view().received!.path!;
  return { ...f, id, usual() { received.finish = real; }, hidden: () => readdirSync(place) };
}
test("all files came and it has no name yet: what ends it ends it at once, and switching on or allowing again brings nothing back", long, async t => {
  const busy = async () => receivedRefusal("busy");
  for (const [what, change, reason] of [
    ["switched off and on", off, "here_off"], ["the role limit gone and back", async f => { await none("host")(f); await until(() => f.row(f.away, last)?.state === "cancelled", "the end without a clock"); await openRoutes(f.host); }, "rules"],
    ["the chat lowered and raised", async f => { await f.tier(f.away, f.sableThere, "A"); await f.tier(f.away, f.sableThere, "B"); }, "rules"],
    // A new link makes everything due too, so here there is none until it ended.
    ["switched off while the other computer is away", async f => {
      await cut(f.host, f.away, f.awayId);
      await f.receive(false);
      await until(() => f.row(f.away, last)?.state === "cancelled", "the end without a clock");
      assert.equal(f.away.app.devices.filesRoute(f.hostId), null, "still away");
      await f.linked();
      await f.receive(true);
    }, "here_off"]
  ] as [string, Change, string][]) await t.test(what, async t => {
    const f = await whole(t, busy);
    last = f.id;
    await f.until(() => f.row(f.away, f.id)?.reason === "here_busy", "the refusal", f.id);
    f.usual();
    // At once: neither computer has a try of its own for hours.
    for (const one of f.both) f.store(one).prepare("UPDATE dash_transfer_running SET next_try=? WHERE id=?").run(one.time.clock() + 10 * 3_600_000, f.id);
    await change(f);
    await until(() => f.row(f.away, f.id)!.state === "cancelled", "the end without a clock");
    await f.ends(f.id);
    await f.until(() => !f.away.app.transferParts.received.parts().length, "the end of the part");
    assert.deepEqual([f.row(f.away, f.id)!.state, f.row(f.away, f.id)!.reason, f.row(f.host, f.id)!.state, f.arrived()], ["cancelled", reason, "cancelled", []]);
  });
  for (const lost of [false, true]) await t.test(lost ? "while the disk is at work, and its answer is lost" : "while the disk is at work", async t => {
    let answer = (_: unknown) => {}, tries = 0;
    const said = new Promise<unknown>(done => { answer = done; });
    const f = await whole(t, real => tries++ ? real() : said);
    await until(() => tries === 1, "the disk at work");
    await off(f);
    assert.equal(f.row(f.away, f.id)!.state, "checking", "nobody knows yet whether it has its name");
    // Without an answer nobody knows whether it has its name, and the first look at the disk gets none either. The next try asks once more.
    let looks = 0;
    const { received } = f.away.app.transferParts, { clean } = received;
    if (lost) received.clean = async () => looks++ ? clean() : receivedRefusal("slow");
    if (lost) f.store(f.away).exec("UPDATE dash_received_parts SET state='placing', folder='7 art'");
    answer(lost ? receivedRefusal("slow") : await busy());
    if (!lost) await until(() => f.row(f.away, f.id)!.state === "cancelled", "the end without a clock");
    await f.ends(f.id);
    assert.deepEqual([f.row(f.away, f.id)!.state, f.row(f.away, f.id)!.reason, f.arrived()], ["cancelled", "here_off", []]);
    assert.equal(looks > 1, lost);
  });
});
const unmarked: Change = async f => confirmed(await unmark(f.away, f.hostId));
// Until the last step nothing has a name yet, so the work stops, and what comes after the change changes nothing.
for (const [what, change, reason, back] of [
  ["receiving is switched off", f => f.receive(false), "here_off", f => f.receive(true)],
  ["the role limit goes", none("host"), "rules", f => openRoutes(f.host)],
  ["the mark goes", unmarked, "here_off", f => f.markAgain()]
] as [string, Change, string, Change][]) test(`${what} while the final name is prepared: it ends there, and gets no name`, long, async t => {
  for (const moment of ["before the first step", "while the files are compared", "just before the change of the name"]) for (const again of [false, true]) await t.test(`${moment}${again ? ", and it is allowed again" : ""}`, async t => {
    let begun = 0, go = () => {};
    const gate = new Promise<void>(done => { go = done; }), root = (name: string) => f.sides.away.made.at(name);
    const f: Awaited<ReturnType<typeof whole>> = await whole(t, async real => {
      begun++;
      if (moment === "before the first step") await gate;
      // This file holds every child of the received folder, so it is there only when the first step begins.
      if (moment === "while the files are compared") f.sides.away.made.put("wait");
      return real();
    }, made => { if (moment.startsWith("just")) made.put("hang-name"); });
    t.after(() => { for (const name of ["wait", "hang-name"]) rmSync(root(name), { force: true }); });
    await until(() => begun === 1 && (!moment.startsWith("just") || f.away.app.transferParts.received.parts()[0]?.state === "placing"), "the work on the name");
    await new Promise(done => setTimeout(done, 300));
    if (moment !== "before the first step") assert.deepEqual(f.hidden().filter(name => !name.startsWith(".")), [], "the hold");
    await change(f);
    // The stand-in does not hear the signal. The real steps do, so there it ends while the step is still held.
    if (moment === "before the first step") { if (again) await back(f); go(); }
    await until(() => f.row(f.away, f.id)!.state === "cancelled", "the end without a clock").catch(error => { throw new Error(`${String(error)} ${JSON.stringify([f.said(f.id), f.away.app.transferParts.received.parts()])}`); });
    for (const name of ["wait", "hang-name"]) rmSync(root(name), { force: true });
    if (again && moment !== "before the first step") await back(f);
    // Without the mark the two say nothing to each other any more, so the sender does not hear of the end.
    if (again || change !== unmarked) await f.ends(f.id);
    // The record of the part goes first, and then a child removes it from the disk.
    await f.until(() => !f.away.app.transferParts.received.parts().length && !f.hidden().length, "the end of the part");
    for (const one of f.both) one.time.advance(60_000);
    await new Promise(done => setTimeout(done, 200));
    assert.deepEqual([f.row(f.away, f.id)!.state, f.row(f.away, f.id)!.reason, f.line(f.away, f.id)!.state, f.line(f.away, f.id)!.path, f.hidden(), begun], ["cancelled", reason, "cancelled", null, [], 1]);
    assert.notEqual(f.row(f.host, f.id)!.state, "arrived");
  });
});
test("the disk gave the name just before he switched off, and its answer is lost: it has arrived, and the record says so", long, async t => {
  let begun = false, go = () => {};
  const gate = new Promise<void>(done => { go = done; });
  const f: Awaited<ReturnType<typeof whole>> = await whole(t, async real => {
    await real();
    f.store(f.away).exec("UPDATE dash_received_parts SET state='placing'");
    begun = true;
    await gate;
    return receivedRefusal("stopped");
  });
  await until(() => begun, "the name");
  await f.receive(false);
  go();
  await until(() => f.row(f.away, f.id)!.state === "arrived", "the end without a clock");
  assert.deepEqual([f.arrived().length, f.line(f.away, f.id)!.state, f.line(f.away, f.id)!.path], [1, "arrived", join(f.away.view().received!.path!, f.arrived()[0]!)]);
});
test("switched off while the sender goes on with one that is here already: it ends at once too", long, async t => {
  const f = await whole(t, async () => receivedRefusal("busy")), { rules } = f.sides.away.rules, { state } = f.away.app, { invalidate } = state;
  await f.until(() => f.row(f.away, f.id)?.reason === "here_busy", "the refusal", f.id);
  let off = false;
  // The reason goes when the connection of the sender takes it up again, and the first look follows at once.
  state.invalidate = (...what) => {
    invalidate.apply(state, what);
    if (off || f.row(f.away, f.id)?.reason !== null) return;
    off = true;
    rules.takes = () => "off";
    f.sides.away.running.review();
  };
  await f.until(() => { if (!off) f.store(f.away).prepare("UPDATE dash_transfer_running SET next_try=? WHERE id=?").run(f.away.time.clock() + 36_000_000, f.id); return off; }, "the sender again", f.id);
  await until(() => f.row(f.away, f.id)!.state === "cancelled", "the end without a clock");
  assert.deepEqual([f.row(f.away, f.id)!.reason, f.arrived()], ["here_off", []]);
});
test("all files came and a tier falls to A: nobody can be asked any more, so it ends on both, and the chat can ask again", long, async t => {
  for (const [what, change] of [
    ["the writer", f => f.tier(f.host, f.sable.id, "A")], ["the reader", f => f.tier(f.away, f.iris.id, "A")], ["the role limit", f => openRoutes(f.host, "A")]
  ] as [string, Change][]) await t.test(what, async t => {
    const f = await whole(t, async () => receivedRefusal("busy"));
    await f.until(() => f.row(f.away, f.id)?.reason === "here_busy", "the refusal", f.id);
    await change(f);
    await f.ends(f.id);
    assert.deepEqual([f.row(f.away, f.id)!.state, f.row(f.away, f.id)!.reason, f.row(f.host, f.id)!.state, f.host.view().transferQuestions, f.arrived()], ["cancelled", "rules", "cancelled", [], []]);
    f.usual();
    // The next wish is a question, and his yes sends it.
    const id = await f.send(join(f.sides.host.made.home, "work", "art"));
    await f.allow(id);
    await f.ends(id);
    assert.deepEqual([f.said(id), f.arrived().length, f.line(f.away, id)!.askedThere], [arrives, 1, true]);
  });
});
test("a freeze while the connection is made: the other computer hears nothing of the offer, and it goes after the freeze", long, async t => {
  const f = await between(t), { host, away } = f, heard: string[] = [];
  await f.receive(true);
  const { may } = f.sides.away.rules.rules, path = await f.folder(2);
  f.sides.away.rules.rules.may = (...what) => { heard.push(what[1].first); return may(...what); };
  // Whichever of the two makes the connection, the sender is frozen before it is there.
  let frozen = false;
  for (const { app } of f.both) {
    const { devices } = app, { openFiles } = devices;
    devices.openFiles = async machine => { if (!frozen) { frozen = true; await freeze(host, true); } return openFiles.call(devices, machine); };
  }
  const id = await f.send(path);
  await f.until(() => frozen && f.row(host, id)?.reason === "held", "the freeze", id);
  await new Promise(done => setTimeout(done, 200));
  assert.deepEqual([heard, f.row(away, id)], [[], null]);
  await freeze(host, false);
  await f.ends(id);
  assert.deepEqual([f.said(id), heard.length > 0], [arrives, true]);
});

// Going on after a break ----------------------------------------------------------------------------------

test("after a break: what ended meanwhile ends it, what is held waits, and the limit does not count", long, async t => {
  const said: Record<string, unknown> = {};
  for (const [what, change, back] of [
    ["the limit on both", async f => { for (const one of f.both) one.app.tasks.batch(() => f.fill(one)); }],
    ["switched off there", f => f.receive(false)],
    ["switched off there and on again", async f => { await f.receive(false); await f.linked(); await f.receive(true); }],
    ["the reader over at home", revoke("away", iris)], ["the writer over at home", revoke("host", sable)],
    ["no role limit", none("host")], ["the writer lowered only there", f => f.tier(f.away, f.sableThere, "A")],
    ["a freeze there", f => freeze(f.away, true), f => freeze(f.away, false)], ["a freeze here", f => freeze(f.host, true), f => freeze(f.host, false)],
    ["the reader paused", pause("away", iris), pause("away", iris, false)]
  ] as [string, Change, Change?][]) await t.test(what, async t => {
    const f = await between(t), { host, away } = f;
    await f.receive(true);
    const path = await f.folder(3);
    // The link goes in the middle, and he makes the change while the two do not hear each other.
    f.before(1, () => cut(host, away, f.awayId));
    const id = await f.send(path);
    await until(() => [host, away].every(one => f.row(one, id)?.state === "paused"), "the break");
    await change(f);
    if (back) {
      await f.linked();
      for (const one of f.both) one.time.advance(60_000);
      await new Promise(done => setTimeout(done, 300));
      assert.deepEqual([f.both.map(one => f.row(one, id)?.state), f.arrived()], [["paused", "paused"], []]);
      await back(f);
    }
    await f.ends(id);
    said[what] = f.said(id);
    if (!f.arrived().length) await f.until(() => !away.app.transferParts.received.parts().length, "the end of the part", id);
  });
  assert.deepEqual(said, {
    "the limit on both": arrives, "a freeze there": arrives, "a freeze here": arrives, "the reader paused": arrives,
    "switched off there": ["cancelled null", "cancelled here_off"], "switched off there and on again": ["cancelled null", "cancelled here_off"],
    "the reader over at home": ["cancelled over", "cancelled rules"], "the writer over at home": ["cancelled over", "cancelled rules"],
    "no role limit": ["cancelled rules", "cancelled rules"], "the writer lowered only there": ["cancelled null", "cancelled rules"]
  });
});

// The limit, the counts and the switch, as he meets them --------------------------------------------------

test("the limit at two: the third is stopped by the sender, and then by the receiver, and he lets each go on", long, async t => {
  const f = await between(t), { host, away } = f, path = await f.folder(2);
  await f.receive(true);
  await f.setLimit(host, 2);
  for (const count of [1, 2]) {
    await f.ends(await f.send(path));
    assert.deepEqual(f.counts(), [count, count]);
  }
  const third = await f.wish(path);
  assert.equal(third.ok ? third.state : third.code, "transfer_limit");
  assert.deepEqual([host.view().transferLimit!.stopped.length, away.view().transferLimit!.stopped.length], [1, 0]);
  // Here it goes on, and there it is two as well now.
  confirmed(await host.submit({ kind: "chain_resume" }));
  await f.setLimit(away, 2);
  const again = await f.wish(path);
  assert.equal(again.ok ? again.state : again.code, "transfer_limit_there");
  assert.deepEqual([f.counts(), away.view().transferLimit!.stopped.length, f.arrived().length], [[0, 2], 1, 2]);
  confirmed(await away.submit({ kind: "chain_resume" }));
  await f.until(() => !host.view().transferLimit!.stopped.length, "room there");
  const last = await f.send(path);
  await f.ends(last);
  assert.deepEqual([f.said(last), f.counts()], [arrives, [1, 1]]);
});

test("a yes that the limit of the other computer kept back goes by itself when there is room, and a higher limit is room too", long, async t => {
  const f = await between(t), { host, away } = f, path = await f.folder(2);
  await f.receive(true);
  for (const room of [async () => confirmed(await away.submit({ kind: "chain_resume" })), () => f.setLimit(away, 3)]) {
    // Both computers can do one more. This one is taken there, and then another one uses the place.
    away.app.transferParts.limit.reset();
    await f.setLimit(away, 1);
    const { ways } = away.app.files, { run } = ways;
    let full = false;
    ways.run = (...what) => { if (!full) { full = true; f.fill(away); } return run(...what); };
    const id = await f.send(path);
    await f.until(() => f.row(away, id)?.reason === "limit_here", "the limit there", id);
    ways.run = run;
    await until(() => f.row(host, id)?.reason === "limit", "the word of the limit");
    assert.deepEqual([f.arrived(), away.app.transferParts.limit.view().count], [[], 1]);
    await room();
    // No clock moves, so it is no later try.
    await until(() => f.row(host, id)?.state === "arrived" && f.row(away, id)?.state === "arrived", "the transfer after the room").catch(error => { throw new Error(`${String(error)} ${JSON.stringify(f.said(id))}`); });
    f.clear();
  }
});

test("switched off with one that runs and one that is paused: both end, their parts go, and switching on again brings neither back", long, async t => {
  const f = await between(t), { away } = f;
  await f.receive(true);
  const path = await f.folder(3), other = await f.folder(3, "maps");
  // The first one runs into a break, and the second one is in the middle when he switches.
  f.before(1, () => { for (const channel of f.sides.host.running.talk.channels()) channel.wire.close(); });
  const one = await f.send(path);
  await until(() => f.row(away, one)?.state === "paused", "the break");
  f.before(1, async () => { await f.receive(false); });
  const two = await f.send(other);
  for (const id of [one, two]) await f.ends(id);
  await f.until(() => !away.app.transferParts.received.parts().length, "the end of both parts");
  await f.receive(true);
  for (const service of f.both) service.time.advance(60_000);
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual([one, two].map(id => f.said(id)), Array(2).fill(["cancelled null", "cancelled here_off"]));
  assert.deepEqual([f.arrived(), away.app.transferParts.received.parts()], [[], []]);
});

// Who may reach the parts ---------------------------------------------------------------------------------------

// The assembly alone makes the parts that move files, once each, and gives some of its own parts to the tests. Each of the three has a
// name that nothing else has. Whoever takes one has to write that name, however it got hold of the assembly
// or of the file. So the names are looked for everywhere, also in comments, and not the ways to get there.
const guarded = ["transferParts", "createTransferRules", "createRunning"];
const usesOf = (texts: Iterable<[string, string]>) => [...texts].flatMap(([file, text]) =>
  guarded.flatMap(name => { const { length } = text.split(name); return length > 1 ? [`${file} ${name} ${length - 1}`] : []; })).sort();
const shipped = (): [string, string][] => ["src", "dashboard/src", "scripts"].flatMap(folder => readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && !/\.test\.tsx?$/.test(entry.name)).map((entry): [string, string] => {
    const path = join(entry.parentPath, entry.name);
    return [path.replaceAll("\\", "/"), readFileSync(path, "utf8")];
  }));
test("only the assembly makes the rules and the running part, once each, and nothing that ships reads its parts", () => {
  // The import and the one call.
  const known = ["src/dashboard/assembly.ts createRunning 2", "src/dashboard/assembly.ts createTransferRules 2", "src/dashboard/assembly.ts transferParts 1", "src/dashboard/transfer/rules.ts createTransferRules 1", "src/dashboard/transfer/running.ts createRunning 2"];
  const all = shipped();
  assert.deepEqual(usesOf(all), known);
  // Each way to them that an earlier form of this test did not see.
  for (const [what, text] of [
    ["taken apart", "const { transferParts } = app;"], ["another name", "const { transferParts: some } = app;"], ["handed over", "export const some = (app: any) => app.transferParts;"],
    ["by its name", "app['transferParts']"], ["loaded later", "const { createRunning } = await import('./dashboard/transfer/running.js');"], ["single quotes", "import { createTransferRules as rules } from './rules.js';"],
    ["given on", "export { createRunning as go } from \"./transfer/running.js\";"]
  ] as const) assert.equal(usesOf([...all, ["src/new.ts", text]]).length, known.length + 1, what);
  // The whole of a file under another name gives the function without its name. Nobody takes these files like that. The folder transfer/
  // names its neighbours with "./", and elsewhere other files have these names too.
  const wholes = (texts: [string, string][]) => texts.filter(([file, text]) => [...text.matchAll(/\b(?:import|export)\s*(?:\*[^;"']*|\(\s*)["'`]([^"'`]+)["'`]/g)].some(([, from]) =>
    /\/transfer\/(running|rules)\.js$|\/dashboard\/assembly\.js$/.test(posix.join("/", posix.dirname(file), from!)))).map(([file]) => file);
  assert.deepEqual(wholes(all), []);
  for (const [file, text] of [
    ["src/dashboard/transfer/new.ts", 'import * as some from "./running.js";'], ["src/dashboard/transfer/new.ts", "const some = await import('./rules.js');"], ["src/dashboard/transfer/new.ts", "export * from './running.js';"],
    ["src/dashboard/new.ts", "import * as some from './transfer/running.js';"], ["src/dashboard/new.ts", "export * as some from \"./assembly.js\";"], ["src/new.ts", "import * as some from './dashboard/transfer/rules.js';"]
  ] as [string, string][]) assert.deepEqual(wholes([[file, text]]), [file], text);
});
// The two ways in which a transfer could begin: the wish of a chat, and the port behind it. The call of a chat is the only one that asks:
// the assembly hands ask() to the calls of joined chats, and those use it in one place, with the agent of the connection.
test("only the call of a joined chat starts a transfer: nobody else calls ask() of the desk or takes the port", () => {
  const starts = (texts: Iterable<[string, string]>) => [...texts].flatMap(([file, text]) =>
    (text.replace(/\/\/.*$/gm, "").match(/\b(?:desk|files|app)\s*(?:\?\.|!?\.)\s*(?:files\s*(?:\?\.|!?\.)\s*)?ask\b|\b(?:desk|files)\s*\[\s*["'`]|\{[^{}]*\bask\b[^{}]*\}\s*=\s*(?:desk|\w+\.files|files)\b|\bport\.make\b|\b(?:transfers|running)\.port\b/g) ?? []).map(found => `${file} ${found}`));
  const all = shipped().filter(([file]) => file.startsWith("src/"));
  assert.deepEqual(starts(all).sort(), ["src/dashboard/assembly.ts desk.ask", "src/dashboard/assembly.ts transfers.port", "src/dashboard/text/clients.ts files.ask", "src/dashboard/transfer/desk.ts port.make"]);
  assert.match(all.find(([file]) => file === "src/dashboard/text/clients.ts")![1], /\bfiles\.ask\(self\.session, /);
  for (const text of ["app.files.ask(session, wish)", "desk.ask(session, wish)", "files?.ask(a, b)", "const { ask } = app.files;", "desk['ask'](a, b)", "transfers.port.make(it)"]) assert.equal(starts([["src/new.ts", text]]).length > 0, true, text);
  // What the desk gives to the actions of the page can only answer a question that is there.
  assert.ok(!shipped().some(([file, text]) => file === "src/dashboard/transfer/desk.ts" && /const actions = \{[^]*?\n  \};/.exec(text)![0].match(/\bask\(|asking\(/)));
});
test("the parts are the very objects that the service works with, and nothing in them is a secret", long, async t => {
  const f = await between(t), { app } = f.away, { transferParts: parts } = app;
  assert.deepEqual(Object.keys(parts).sort(), ["chats", "kinds", "limit", "own", "people", "received", "rules", "running", "transferRules"]);
  await f.receive(true);
  // What the operator does on the page is there in the same moment.
  assert.equal(parts.received.setting().path, f.away.view().received!.path);
  await f.setLimit(f.away, 7);
  assert.equal(parts.limit.most(), 7);
  await f.tier(f.away, f.iris.id, "A");
  assert.equal(parts.rules.grantOf(f.iris.id)!.tier, "A");
  confirmed(await f.away.submit({ kind: "pause", agentId: f.iris.id, paused: true }));
  assert.equal(parts.people.held(f.iris.id), "paused");
  // No part has a field for a key, a store of secrets or a link to sign in with.
  const names = Object.values(parts).flatMap(part => Object.keys(part));
  assert.deepEqual(names.filter(name => /secret|token|credential|private|password|vault|launch/i.test(name)), []);
});
