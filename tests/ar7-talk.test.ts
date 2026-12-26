// How two computers agree on a transfer (AR7, slice 4a), with real keys and TLS on loopback. The stranger is
// a computer that the operator trusts and that does what it likes.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readdirSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { connect, type TLSSocket } from "node:tls";
import { receivedRefusal, receivedRefusals, receivedTold, stateOfRefusal, type ReceivedRefusalCode, type ReceivedState } from "../dashboard/src/shared/received.js";
import { endWords, isTransferEnd } from "../dashboard/src/shared/progress.js";
import type { TransferRow } from "../dashboard/src/shared/transfer.js";
import { deviceIdentity, newIdentitySecret, protocol } from "../src/dashboard/devices/identity.js";
import { endOf, talkLimits, type FailCode } from "../src/dashboard/transfer/talk.js";
import { noCodes, type Named, type NoCode } from "../src/dashboard/transfer/wire.js";
import { decision, loopback, pause, scripted, station } from "./ar4-devices-kit.js";
import { file, folder, need } from "./ar7-received-kit.js";
import { anyFolder, chats, computer, confirmed, couple, device, filesTo, linkFrom, lists, long, offerOf, out, plain, ready, server, stranger, talker, until, type Computer } from "./ar7-talk-kit.js";

const no = (code: NoCode) => ({ op: "no", code }), fails = (code: FailCode) => ({ ok: false, code, space: null });
const bring = { op: "bring" }, take = { op: "take", done: 0, at: 0, digest: null };
const size = { files: 1, bytes: 4 };
async function sized(from: Computer, to: string) { assert.deepEqual(await from.talk.size(to, chats.from, size), { ok: true }); }
// The stranger offers something and gets this far.
async function offers(peer: Awaited<ReturnType<typeof stranger>>, offered = offerOf(), first: object = bring) {
  const it = await peer.files();
  it.say(first, { op: "open", ...offered });
  return it;
}

// Who is there ------------------------------------------------------------------------------------------

test("both computers can offer, whoever made the link, and the received folder has a place for it", long, async t => {
  const one = await ready(t), other = await ready(t), { a, b } = await couple(t, { received: one.received }, { received: other.received });
  const rows: TransferRow[] = [folder("art"), file(4, "art", "river.png"), file(0, "empty.txt")];
  for (const [from, to, place] of [[a, b, other.place], [b, a, one.place]] as const) {
    await sized(from, to.id);
    const what = from.allow(out(to.id, rows, { kind: "folder", first: "Rock" })), begun = need(await from.talk.open(what));
    await until(() => to.begun.length === 1, "the other end");
    const { channel, offered, rows: theirs } = to.begun[0]!;
    assert.deepEqual([begun.done, channel.machine, channel.direction, begun.channel.machine, begun.channel.direction, theirs], [0, from.id, "in", to.id, "out", rows]);
    assert.deepEqual([offered.id, offered.from, offered.to, offered.files, offered.bytes], [what.id, chats.from, chats.to, 2, 4]);
    const [part] = to.received.parts();
    assert.deepEqual([part!.machine, part!.transfer, part!.state, part!.kind], [from.id, what.id, "open", "folder"]);
    assert.ok(existsSync(`${place}/.incoming/${part!.id}/art`) || readdirSync(place, { recursive: true }).some(name => String(name).endsWith("art")));
    // The connection is ready for the first file, in both directions.
    await begun.channel.send({ op: "stop", code: "stopped" });
    assert.deepEqual(await channel.next(["stop"]), { op: "stop", code: "stopped" });
  }
});

test("a key that is not that of a link that is up is closed before a frame is read", long, async t => {
  const a = await computer(t, "Studio"), peer = await stranger(a), before = JSON.stringify(a.devices.list());
  // Nobody knows this key. It leaves nothing that the operator would see.
  const unknown = await peer.files(newIdentitySecret());
  unknown.say(bring, { op: "open", ...offerOf() });
  await unknown.closed;
  assert.deepEqual([unknown.heard, a.asked, JSON.stringify(a.devices.list())], [[], [], before]);
  // Also when it calls itself like the one that is known: no frame of it says who it is.
  const second = await stranger(a, { machine: "e".repeat(32) });
  confirmed(await a.devices.act(device(second.machine, "revoke")));
  const revoked = await second.files();
  revoked.say(bring);
  await revoked.closed;
  assert.deepEqual(revoked.heard, []);
  // The right key while its link is down.
  peer.link.socket.destroy();
  await until(() => !a.row(peer.machine)!.connected, "the end of the link");
  const early = await peer.files();
  early.say(bring, { op: "open", ...offerOf() });
  await early.closed;
  assert.deepEqual([early.heard, a.asked], [[], []]);
  // And while the other end of a new link has not said yet that it trusts this one.
  const half = await peer.open();
  assert.deepEqual(await half.hear(), { op: "ready" });
  const between = await peer.files();
  between.say(bring);
  await between.closed;
  assert.deepEqual([between.heard, a.handed], [[], []]);
  half.socket.destroy();
  await pause(50);
  await peer.relink();
  const good = await offers(peer);
  assert.deepEqual(await good.answer(), { op: "go" });
});

// The operator trusts a server that this computer dialed. Its link is the second connection.
async function dialedStranger(t: TestContext) {
  const a = await computer(t, "Studio"), first = await server(t), hello = { op: "hello", machine: "d".repeat(32), name: "Server", platform: "Linux", port: 0 };
  const lines = (socket: TLSSocket, ...frames: object[]) => { for (const frame of frames) socket.write(JSON.stringify(frame) + "\n"); };
  assert.equal(a.devices.dial(loopback, first.port), true);
  await until(() => first.taken.length === 1, "the first visit");
  lines(first.taken[0]!, hello);
  await until(() => a.row(hello.machine)?.presentedFingerprint, "its key");
  confirmed(await a.devices.act(device(hello.machine, "trust", a.row(hello.machine)!.presentedFingerprint)));
  first.taken[0]!.destroy();
  await until(() => first.taken.length === 2 || a.devices.dial(loopback, first.port), "a second visit");
  await until(() => first.taken.length === 2, "the link");
  // The port that it names is no address of the link.
  lines(first.taken[1]!, { ...hello, port: 9 }, { op: "ready" });
  await until(() => a.devices.filesRoute(hello.machine) === "dial", "the link");
  let sequence = 0;
  const tell = (body: object) => lines(first.taken[1]!, { op: "data", sequence: ++sequence, body });
  return { a, hello, tell, link: 2, peer: { ...first, get port() { return first.port; }, get connections() { return first.connections; }, tell } };
}

test("this side dials only the address of the present link, and only the computer with its key counts there", long, async t => {
  const { a, peer: first, hello, tell } = await dialedStranger(t), id = crypto.randomUUID();
  const elsewhere = await server(t);
  // An address in the wish makes it no wish at all.
  for (const more of [{ host: loopback, port: elsewhere.port }, { port: elsewhere.port }, { machine: a.id }, { name: "x" }]) tell({ op: "files_call", id, ...more });
  await pause(150);
  assert.deepEqual([first.taken.length, elsewhere.connections], [2, 0]);
  tell({ op: "files_call", id });
  await until(() => first.taken.length === 3, "the connection for the transfer");
  assert.equal(first.taken[2]!.alpnProtocol, "agentrelay-ar7");
  const came: Buffer[] = [];
  first.taken[2]!.on("data", chunk => came.push(chunk));
  await until(() => came.length, "its first word");
  assert.deepEqual(JSON.parse(Buffer.concat(came).toString("utf8", 5)), { op: "fetch", id });
  await pause(100);
  assert.deepEqual([first.taken.length, elsewhere.connections], [3, 0]);
  // Another computer took over the address. The link itself is still that of the first one.
  first.taken[2]!.destroy();
  await until(() => !a.talk.channels().length, "the end of the first one");
  const port = first.port;
  first.listener.close();
  const thief = await server(t, port), heard: Buffer[] = [];
  thief.listener.on("secureConnection", socket => socket.on("data", chunk => heard.push(chunk)));
  tell({ op: "files_call", id: crypto.randomUUID() });
  await until(() => thief.connections === 1 && (!thief.taken.length || thief.taken[0]!.destroyed), "the visit there");
  await pause(100);
  assert.deepEqual([await a.devices.openFiles(hello.machine) === null, heard, a.devices.filesRoute(hello.machine)], [true, [], "dial"]);
});

test("a connection lives only as long as the link, the trust, the mark and the key that it was made with", long, async t => {
  const ends: [string, (a: Computer, peer: Awaited<ReturnType<typeof stranger>>) => unknown][] = [
    ["the link ended", (_, peer) => { peer.link.socket.destroy(); }],
    ["a new link took its place", (_, peer) => peer.relink()],
    ["the trust was removed", async (a, peer) => confirmed(await a.devices.act(device(peer.machine, "revoke")))],
    ["the mark does not count now", a => { a.state.counts = false; a.talk.review(); }],
    ["the service ended", a => a.talk.close()]
  ];
  for (const [what, end] of ends) {
    const a = await computer(t, "Studio"), peer = await stranger(a), it = await offers(peer);
    assert.deepEqual(await it.answer(), { op: "go" });
    await end(a, peer);
    await it.closed;
    await until(() => !a.talk.channels().length, what);
    assert.equal(a.begun.length, 0, what);
  }
  // Without a call of review(), the next frame finds out.
  const a = await computer(t, "Studio"), peer = await stranger(a), it = await offers(peer);
  assert.deepEqual(await it.answer(), { op: "go" });
  a.state.counts = false;
  it.say(...lists(plain("river.png")));
  await it.closed;
  // Nobody even asked the rules about that list.
  assert.deepEqual([a.received.parts().length, a.begun.length, a.asked.length], [0, 0, 1]);
  // The operator accepted another key. What was allowed with the old one is not taken from the new one.
  a.state.counts = true;
  const old = await offers(peer), what = offerOf();
  assert.deepEqual(await old.answer(), { op: "go" });
  old.socket.destroy();
  const done = await offers(peer, what);
  assert.deepEqual(await done.answer(), { op: "go" });
  done.say(...lists(plain("river.png")));
  assert.deepEqual(await done.answer(), take);
  peer.link.socket.destroy();
  await done.closed;
  const next = await stranger2(a, peer.machine), again = await next.files();
  again.say(bring, { op: "again", ...what });
  assert.deepEqual(await again.answer(), no("key"));
  const asks = await next.files();
  asks.say(bring, { op: "ask", id: what.id });
  assert.deepEqual(await asks.answer(), { op: "ended", state: "unknown", digest: null });
  // The old key opens nothing any more.
  const late = await peer.files();
  late.say(bring);
  await late.closed;
  assert.deepEqual(late.heard, []);
});
// The same machine with another key, which the operator accepted.
async function stranger2(a: Computer, machine: string) {
  const peer = await scripted(a.devices.port()!, { machine });
  const first = await peer.open();
  assert.deepEqual(await first.hear(), { op: "pending" });
  confirmed(await a.devices.act(decision(a, machine, peer.fingerprint)));
  const link = await peer.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  await until(() => a.row(machine)?.connected, "the new link");
  return { files: () => filesTo(a, peer.secret) };
}

test("connections that are not agreed have few places and little time, and never push out the link", long, async t => {
  const a = await computer(t, "Studio"), peer = await stranger(a), agreed = await offers(peer);
  assert.deepEqual(await agreed.answer(), { op: "go" });
  const silent = [];
  for (let at = 0; at < 5; at++) { silent.push(await peer.files()); await pause(20); }
  await silent[0]!.closed;
  assert.deepEqual([silent.slice(1).map(({ socket }) => socket.destroyed), peer.link.socket.destroyed, agreed.socket.destroyed], [[false, false, false, false], false, false]);
  // A link that is just coming has other places than these.
  const identity = await deviceIdentity(peer.secret), link = connect({ host: loopback, port: a.devices.port()!, key: identity.key, cert: identity.cert, ALPNProtocols: [protocol], rejectUnauthorized: false });
  link.on("error", () => {});
  t.after(() => link.destroy());
  await once(link, "secureConnect");
  await pause(50);
  assert.deepEqual([...silent.slice(1).map(({ socket }) => socket.destroyed), link.destroyed], Array(5).fill(false));
  const began = performance.now();
  await Promise.all(silent.map(({ closed }) => closed));
  assert.ok(performance.now() - began < 6_500);
  // The agreed one is under other limits by now, and the link is as it was.
  await pause(500);
  assert.deepEqual([peer.link.socket.destroyed, agreed.socket.destroyed, a.row(peer.machine)!.connected], [false, false, true]);
});

test("without transfers no such connection is offered, and an older version is not dialed", long, async t => {
  const old = await station(t, "Old").open(), a = await computer(t, "Studio", { limits: { told: 300 } });
  await linkFrom(a, old);
  assert.equal(a.devices.filesRoute(old.id), "dial");
  const what = a.allow(out(old.id));
  assert.deepEqual([await a.talk.open(what), await a.talk.size(old.id, chats.from, size), await a.talk.size(old.id, chats.from, size), await a.talk.open(what)], Array(4).fill(fails("silent")));
  assert.deepEqual(old.devices.refusals(), { impostor: 0, revoked: 0, key_in_use: 0, keyless: 0, handshake: 0, crowded: 0 });
  // Also for a peer that tries the name without a question.
  assert.equal(await a.devices.openFiles(old.id), null);
  assert.equal(old.devices.refusals().handshake, 1);
  assert.equal(a.row(old.id)!.connected, true);
  // A connection for a link stays one, whatever else its maker would speak.
  const both = await computer(t, "Both"), peer = await scripted(both.devices.port()!);
  assert.deepEqual([(await peer.open()).socket.alpnProtocol], [protocol]);
});

// Who came for what -------------------------------------------------------------------------------------

test("whoever says that it was asked to come is asked for: once, for this transfer, by this computer, in time", long, async t => {
  let clock = 0;
  const a = await computer(t, "Studio", { now: () => clock, limits: { wish: 3_000 } }), peer = await stranger(a);
  const fetch = async (id: string) => { const it = await peer.files(); it.say({ op: "fetch", id }); return it; };
  const answers = a.talk.size(peer.machine, chats.from, size);
  assert.deepEqual(await peer.told(), { op: "files_size", n: 1, files: 1, bytes: 4 });
  peer.tell({ op: "files_told", n: 1, state: "ready" });
  assert.deepEqual(await answers, { ok: true });
  const mine = a.allow(out(peer.machine)), foreign = out("c".repeat(32));
  a.going.set(foreign.id, { machine: "c".repeat(32), key: "0".repeat(64) });
  // Nobody was asked to come. For all of these there is one answer.
  for (const id of [mine.id, foreign.id, crypto.randomUUID()]) assert.deepEqual(await (await fetch(id)).hear(), no("unknown"));
  const opening = a.talk.open(mine);
  assert.deepEqual(await peer.told(), { op: "files_call", id: mine.id });
  // One wish at a time for each computer.
  const another = a.allow(out(peer.machine));
  assert.deepEqual(await a.talk.open(another), fails("crowded"));
  // Also for one that goes to this computer, when the wish was for another one.
  for (const id of [another.id, foreign.id, crypto.randomUUID()]) assert.deepEqual(await (await fetch(id)).hear(), no("unknown"));
  const it = await fetch(mine.id), head = await it.hear() as Named<"open">;
  assert.deepEqual([head.op, head.id, head.from, head.to], ["open", mine.id, chats.from, chats.to]);
  assert.deepEqual(await (await fetch(mine.id)).hear(), no("unknown"));
  it.say({ op: "go" });
  assert.equal((await it.hear())!.op, "list");
  it.say(take);
  assert.equal((await opening).ok, true);
  it.socket.destroy();
  await until(() => !a.talk.channels().length, "the end");
  // Too late, though nobody took the wish back yet.
  const late = a.talk.open(mine);
  assert.deepEqual(await peer.told(), { op: "files_call", id: mine.id });
  clock += 3_001;
  assert.deepEqual(await (await fetch(mine.id)).hear(), no("unknown"));
  assert.deepEqual(await late, fails("away"));
  // The row has to be this one's own when it comes, not only when it was asked.
  const gone = a.talk.open(mine);
  await peer.told();
  a.going.delete(mine.id);
  assert.deepEqual(await (await fetch(mine.id)).hear(), no("unknown"));
  assert.deepEqual(await gone, fails("away"));
});

test("a wish makes one connection, counts like an offer, and is refused over the link when nothing may come", long, async t => {
  let bars: "off" | null = null, aBars: "off" | null = null, dials = 0;
  const { a, b } = await couple(t, { host: { takes: () => aBars } }, { limits: { opens: 3 }, host: { takes: () => bars } });
  const count = () => b.talk.channels().length;
  await sized(a, b.id);
  const channels: { close(): void }[] = [];
  for (let at = 0; at < 2; at++) { const begun = need(await a.talk.open(a.allow(out(b.id)))); channels.push(begun.channel); dials++; }
  assert.deepEqual([dials, count()], [2, 2]);
  // Both places are in use, and this side does not even ask.
  assert.deepEqual(await a.talk.open(a.allow(out(b.id))), fails("crowded"));
  for (const channel of channels) channel.close();
  await until(() => !count() && !a.talk.channels().length, "the ends");
  bars = "off";
  assert.deepEqual(await a.talk.open(a.allow(out(b.id))), fails("off"));
  assert.equal(count(), 0);
  // The same for the side that needs no wish.
  await sized(b, a.id);
  aBars = "off";
  assert.deepEqual(await b.talk.open(b.allow(out(a.id))), fails("off"));
  bars = null;
  // That was the third one in this hour.
  assert.deepEqual(await a.talk.open(a.allow(out(b.id))), fails("crowded"));
});

test("the transfer that comes has to be the one that this side came for", long, async t => {
  const { a, b } = await couple(t), other = crypto.randomUUID();
  // A wish of the other computer alone brings nothing here: this side goes there, and nobody there knows why.
  await sized(a, b.id);
  const what = a.allow(out(b.id));
  a.devices.send(b.id, { op: "files_call", id: what.id });
  await pause(100);
  assert.deepEqual([b.begun.length, b.asked, b.talk.channels().length], [0, [], 0]);
  need(await a.talk.open(what));
  assert.deepEqual(b.begun.map(({ offered }) => offered.id), [what.id]);
  // And one that sends another number once this side is there.
  const { a: far, peer, link } = await dialedStranger(t);
  peer.tell({ op: "files_call", id: what.id });
  await until(() => peer.taken.length === link + 1, "the connection");
  const it = talker(peer.taken[link]!);
  assert.deepEqual(await it.hear(), { op: "fetch", id: what.id });
  it.say({ op: "open", ...offerOf(plain("x"), { id: other }) });
  assert.deepEqual([await it.hear(), await it.hear(), far.begun.length, far.asked], [{ op: "stop", code: "protocol" }, null, 0, []]);
});

// Limits ------------------------------------------------------------------------------------------------

test("of one computer 20 offers in an hour count, also refused ones, and going on has a limit of its own", long, async t => {
  let clock = 0;
  const a = await computer(t, "Studio", { now: () => clock, host: { may: () => "route" }, limits: { returns: 3 } }), peer = await stranger(a);
  for (let at = 0; at < talkLimits.opens; at++) assert.deepEqual(await (await offers(peer)).hear(), no("route"));
  assert.deepEqual(await (await offers(peer)).hear(), no("crowded"));
  for (let at = 0; at < 3; at++) { const it = await peer.files(); it.say(bring, { op: at === 1 ? "ask" : "again", ...at === 1 ? { id: crypto.randomUUID() } : offerOf() }); assert.notDeepEqual(await it.hear(), no("crowded")); }
  const more = await peer.files();
  more.say(bring, { op: "ask", id: crypto.randomUUID() });
  assert.deepEqual(await more.hear(), no("crowded"));
  clock += 3_599_000;
  assert.deepEqual(await (await offers(peer)).hear(), no("crowded"));
  clock += 1_001;
  assert.deepEqual(await (await offers(peer)).hear(), no("route"));
});

test("two connections are open for each computer, and four transfers are not finished", long, async t => {
  const a = await computer(t, "Studio"), peer = await stranger(a), other = await stranger(a, { machine: "e".repeat(32) });
  const begin = async (from = peer) => { const it = await offers(from); const said = await it.answer(); if (said?.op !== "go") return { it, said }; it.say(...lists(plain("river.png"))); return { it, said: await it.answer() }; };
  const first = await begin(), second = await begin();
  assert.deepEqual([first.said, second.said, (await begin()).said], [take, take, no("crowded")]);
  // Another computer has places of its own.
  assert.deepEqual((await begin(other)).said, take);
  for (const { it } of [first, second]) { it.socket.destroy(); }
  await until(() => a.talk.channels().length === 1, "the ends");
  // They keep no space for themselves now.
  assert.equal((a.received as ReturnType<typeof anyFolder>).rested.length, 2);
  for (let at = 0; at < 2; at++) { const { it, said } = await begin(); assert.deepEqual(said, take); it.socket.destroy(); await until(() => a.talk.channels().length === 1, "the end"); }
  assert.deepEqual((await begin()).said, no("crowded"));
  assert.equal(a.received.parts().filter(({ machine }) => machine === peer.machine).length, talkLimits.unfinished);
});

test("questions about the size: 30 a minute of one computer, few of one chat, and one look for all of them", long, async t => {
  let looks = 0, clock = 0;
  const folder = anyFolder(), { a, b } = await couple(t, { now: () => clock }, { now: () => clock, received: { ...folder, check: () => { looks++; return folder.check(); } } });
  const ask = (chat: string) => a.talk.size(b.id, chat, size);
  assert.deepEqual(await Promise.all(Array.from({ length: talkLimits.sizesOfChat }, () => ask("one"))), Array(6).fill({ ok: true }));
  assert.deepEqual([await ask("one"), await ask("two"), looks], [fails("crowded"), { ok: true }, 1]);
  for (let at = 7; at < talkLimits.sizes; at++) assert.deepEqual(await ask("chat" + at), { ok: true });
  assert.deepEqual([await ask("last"), looks], [fails("crowded"), 1]);
  clock += 60_001;
  assert.deepEqual([await ask("one"), looks], [{ ok: true }, 2]);
});

test("a disk that does not answer holds nobody up", long, async t => {
  const { a, b } = await couple(t, {}, { limits: { look: 100 }, received: { ...anyFolder(), check: () => new Promise<ReceivedState>(() => {}) } });
  assert.deepEqual(await a.talk.size(b.id, chats.from, size), fails("waiting"));
});

// What is told ------------------------------------------------------------------------------------------

test("only the told state of the received folder ever leaves this computer", long, async t => {
  let code: ReceivedRefusalCode = "off";
  const refusal = () => receivedRefusal(code, code === "space" ? { needed: 9_100_000_000, reserve: 20_000_000_000, missing: 3_000_000_001 } : {});
  const a = await computer(t, "Studio", { limits: { looked: -1, opens: 1_000, sizes: 1_000 }, received: { ...anyFolder(), accept: async () => refusal(),
    fits: () => code === "space" ? refusal() : null,
    check: async () => ({ state: stateOfRefusal(code), path: "/Users/somebody/received", problem: refusal(), near: ["chats"], cloud: true, reserve: 1, free: code === "space" ? 5 : null }) } }), peer = await stranger(a);
  const space = { reserve: 20, missing: 4 };
  let n = 0;
  for (code of Object.keys(receivedRefusals) as ReceivedRefusalCode[]) {
    const state = stateOfRefusal(code), told = code === "list" || code === "long" ? "list" : state, it = await offers(peer);
    assert.deepEqual(await it.answer(), { op: "go" });
    it.say(...lists(plain("river.png")));
    // The whole frame, so nothing else is in it.
    assert.deepEqual(await it.answer(), { op: "no", code: told, ...code === "space" && { space } }, code);
    peer.tell({ op: "files_size", n: ++n, files: 1, bytes: 1 });
    assert.deepEqual(await peer.told(), { op: "files_told", n, state, ...code === "space" && { space } }, code);
    assert.ok(receivedTold(state) !== null);
  }
  assert.deepEqual([a.received.parts().length, a.begun.length], [0, 0]);
});

test("missing space is told in whole GB with the size of this transfer alone, and every no has an end for the record", long, async t => {
  const { a, b } = await couple(t, {}, { received: { ...anyFolder(), fits: () => receivedRefusal("space", { needed: 80_000_000_000, reserve: 20_000_000_000, missing: 3_000_000_001 }) } });
  const said = await a.talk.size(b.id, chats.from, { files: 1, bytes: 1_500_000_000 });
  assert.deepEqual({ ...said }, { ok: false, code: "space", space: { needed: 1_500_000_000, reserve: 20_000_000_000, missing: 4_000_000_000 } });
  assert.equal(receivedTold("space", said.ok ? undefined : said.space!), "1.5 GB and a reserve of 20 GB are needed. 4 GB are missing.");
  for (const code of [...noCodes, "protocol", "stalled"] as const) { const end = endOf(code); assert.ok(code === "unknown" ? end === null : end && isTransferEnd(end) && endWords(end), code); }
  assert.deepEqual((["away", "silent", "stopped"] as const).map(endOf), [null, null, null]);
});

// The list ----------------------------------------------------------------------------------------------

test("a list that is not what was announced never reaches the received folder", long, async t => {
  const a = await computer(t, "Studio", { limits: { opens: 100 } }), peer = await stranger(a), rows = plain("a", "b"), [whole] = lists(rows) as [{ op: string; part: { from: number; total: number; digest: string; rows: TransferRow[] } }];
  const list = (more: object) => ({ op: "list", part: { ...whole.part, ...more } }), half = list({ rows: rows.slice(0, 1) });
  const closes: [string, object[]][] = [
    ["another place", [list({ from: 1 })]], ["another total", [list({ total: 3 })]], ["another digest", [list({ digest: "0".repeat(64) })]], ["an empty part", [list({ rows: [] })]],
    ["the same part twice", [half, half]], ["more rows than said", [list({ rows: plain("a", "b", "c") })]], ["a digest that changes", [half, list({ from: 1, rows: rows.slice(1), digest: "1".repeat(64) })]],
    ["a name with a slash", [list({ rows: [file(4, "../a"), rows[1]] })]], ["a path of this computer", [list({ rows: [{ ...rows[0], path: "/x" }, rows[1]] })]], ["another word", [{ op: "go" }]]
  ];
  for (const [what, frames] of closes) {
    const it = await offers(peer, offerOf(rows));
    assert.deepEqual(await it.answer(), { op: "go" }, what);
    it.say(...frames);
    assert.deepEqual([await it.answer(), await it.answer()], [{ op: "stop", code: "protocol" }, null], what);
  }
  // Whole, but not what the offer said.
  for (const [what, offered, sent] of [["other names", offerOf(rows), [list({ rows: plain("a", "c") })]], ["another size", { ...offerOf(rows), bytes: 9 }, [whole]],
    ["a folder as a file", { ...offerOf([folder("a"), file(4, "b")]), kind: "folder" as const, files: 2, bytes: 8 }, lists([folder("a"), file(4, "b")])]] as const) {
    const it = await offers(peer, offered);
    assert.deepEqual(await it.answer(), { op: "go" }, what);
    it.say(...sent);
    assert.deepEqual(await it.answer(), no("list"), what);
  }
  assert.deepEqual([a.received.parts().length, a.begun.length], [0, 0]);
  // An offer whose own numbers cannot be.
  const odd = await offers(peer, { ...offerOf(rows), files: 1 });
  assert.deepEqual(await odd.answer(), { op: "stop", code: "protocol" });
});

test("a list ends in time and in size, whatever comes", long, async t => {
  const a = await computer(t, "Studio", { limits: { listTime: 400, list: 3_000 } }), peer = await stranger(a);
  const rows = plain(...Array.from({ length: 300 }, (_, at) => "n" + String(at).padStart(4, "0"))), parts = rows.map((row, from) => ({ op: "list", part: { from, total: rows.length, digest: offerOf(rows).digest, rows: [row] } }));
  const slow = await offers(peer, offerOf(rows, { kind: "folder" }));
  assert.deepEqual(await slow.answer(), { op: "go" });
  let at = 0;
  const drip = setInterval(() => { if (at < 15) slow.say(parts[at++]!); }, 100);
  t.after(() => clearInterval(drip));
  assert.deepEqual(await slow.answer(), { op: "stop", code: "stalled" });
  assert.ok(at > 0 && at < 12, "Parts came all the time");
  const large = await offers(peer, offerOf(rows, { kind: "folder" }));
  assert.deepEqual(await large.answer(), { op: "go" });
  large.say(...parts);
  assert.deepEqual(await large.answer(), { op: "stop", code: "protocol" });
});

test("a list that is longer than the other computer takes is refused before a connection", long, async t => {
  const { a, b } = await couple(t, { limits: { list: 3_000 } }), rows = plain(...Array.from({ length: 80 }, (_, at) => "n" + String(at).padStart(4, "0")));
  await sized(a, b.id);
  assert.deepEqual(await a.talk.open(a.allow(out(b.id, rows))), fails("list"));
  assert.equal(b.asked.length, 0);
  need(await a.talk.open(a.allow(out(b.id, rows.slice(0, 30)))));
});

test("lists are read one after another for each computer and two in all, and the sender hears that it waits", long, async t => {
  const a = await computer(t, "Studio", { limits: { working: 40 } }), peers = [];
  for (const letter of ["c", "d", "e"]) peers.push(await stranger(a, { machine: letter.repeat(32) }));
  const [one, two, three] = peers as [typeof peers[0], typeof peers[0], typeof peers[0]];
  const first = await offers(one);
  assert.deepEqual(await first.hear(), { op: "go" });
  const second = await offers(one), third = await offers(two), last = await offers(three);
  assert.deepEqual(await third.hear(), { op: "go" });
  assert.deepEqual([await second.hear(), await second.hear(), await last.hear()], Array(3).fill({ op: "working", turn: false }));
  third.socket.destroy();
  assert.deepEqual(await last.answer(), { op: "go" });
  // The first computer has its place still. Only its end frees the next one of the same computer.
  await pause(100);
  assert.ok(second.heard.every(({ op }) => op === "working"));
  first.say(...lists(plain("river.png")));
  assert.deepEqual([await first.answer(), await second.answer()], [take, { op: "go" }]);
});

test("while folders are made the sender waits, and whatever it sends then ends the transfer with its part", long, async t => {
  const folderOf = anyFolder(), rows = [folder("art"), file(4, "art", "a")], offered = offerOf(rows, { kind: "folder" });
  const ends: (() => void)[] = [], finish = () => { for (const end of ends.splice(0)) end(); };
  let aborted = 0;
  t.after(finish);
  const a = await computer(t, "Studio", { limits: { working: 40 }, received: { ...folderOf, accept: async (offer, signal) => {
    const said = await folderOf.accept(offer);
    await new Promise<void>(done => { ends.push(done); });
    if (signal?.aborted) aborted++;
    return said;
  } } }), peer = await stranger(a), other = await stranger(a, { machine: "e".repeat(32) });
  const start = async (from = peer) => { const it = await offers(from, { ...offered, id: crypto.randomUUID() }); assert.deepEqual(await it.answer(), { op: "go" }); it.say(...lists(rows)); return it; };
  const good = await start();
  assert.deepEqual([await good.hear(), await good.hear()], Array(2).fill({ op: "working", turn: true }));
  // Another computer waits for the folders of this one, and it is told so.
  const behind = await start(other);
  assert.deepEqual([await behind.hear(), await behind.hear()], Array(2).fill({ op: "working", turn: false }));
  finish();
  assert.deepEqual(await good.answer(), take);
  await until(() => behind.heard.some(next => next.op === "working" && next.turn), "its turn");
  for (const end of [(it: typeof behind) => { it.say({ op: "go" }); }, (it: typeof behind) => { it.socket.destroy(); }]) {
    const it = end.length && folderOf.all.length === 2 ? behind : await start(other), before = a.begun.length;
    await until(() => folderOf.all.length === 2 && it.heard.some(next => next.op === "working" && next.turn), "the work");
    end(it);
    await pause(60);
    finish();
    await it.closed;
    await until(() => folderOf.all.length === 1, "the part is gone");
    assert.deepEqual([a.begun.length, it.heard.some(({ op }) => op === "take")], [before, false]);
  }
  assert.equal(aborted, 2);
});

test("the rules are asked before the list, before the disk and before the record", long, async t => {
  const folderOf = anyFolder();
  for (let bad = 1; bad <= 3; bad++) {
    let calls = 0;
    const a = await computer(t, "Studio", { received: folderOf, host: { may: () => ++calls === bad ? "route" : null } }), peer = await stranger(a), it = await offers(peer);
    if (bad > 1) { assert.deepEqual(await it.answer(), { op: "go" }); it.say(...lists(plain("river.png"))); }
    assert.deepEqual(await it.answer(), no("route"));
    await until(() => folderOf.all.length === 0 && !a.talk.channels().length, "nothing is left");
    assert.deepEqual([calls, a.begun.length, a.came.size], [bad, 0, 0]);
  }
  // A number that was used before, found at the start and in the step that writes.
  const a = await computer(t, "Studio", { received: folderOf, host: { add: () => false } }), peer = await stranger(a), it = await offers(peer);
  assert.deepEqual(await it.answer(), { op: "go" });
  it.say(...lists(plain("river.png")));
  assert.deepEqual(await it.answer(), no("known"));
  await until(() => folderOf.all.length === 0, "the part is gone");
});

// After a break -----------------------------------------------------------------------------------------

test("a transfer that was interrupted goes on by its own word, with all it was offered with", long, async t => {
  const a = await computer(t, "Studio", { limits: { opens: 1 } }), peer = await stranger(a), rows = plain("a", "b"), offered = offerOf(rows);
  const again = async (more: object = {}) => { const it = await peer.files(); it.say(bring, { op: "again", ...offered, ...more }); return it; };
  assert.deepEqual(await (await again()).hear(), no("unknown"));
  const it = await offers(peer, offered);
  assert.deepEqual(await it.answer(), { op: "go" });
  it.say(...lists(rows));
  assert.deepEqual(await it.answer(), take);
  const mine = a.came.get(peer.machine + offered.id)!;
  mine.done = 1;
  // The connection before is closed by this one. It is no third one and no new offer.
  const second = await again();
  await it.closed;
  assert.deepEqual([await second.hear(), a.begun.at(-1)!.rows, a.begun.length], [{ ...take, done: 1 }, null, 2]);
  second.socket.destroy();
  await until(() => mine.state === "paused", "the break");
  for (const more of [{ from: "9".repeat(32) }, { to: "9".repeat(32) }, { kind: "folder" }, { first: "b" }, { bytes: 9 }, { digest: "0".repeat(64) }, { rows: 1, files: 1, kind: "file" }]) assert.deepEqual(await (await again(more)).hear(), no("list"), JSON.stringify(more));
  assert.equal(mine.state, "paused");
  // The same number of another computer is another transfer, and nobody hears that it is there.
  const other = await stranger(a, { machine: "e".repeat(32) }), foreign = await other.files();
  foreign.say(bring, { op: "again", ...offered });
  assert.deepEqual(await foreign.hear(), no("unknown"));
  const ask = async (from = peer, id = offered.id) => { const it = await from.files(); it.say(bring, { op: "ask", id }); return await it.hear(); };
  assert.deepEqual([await ask(), await ask(other), await ask(peer, crypto.randomUUID())], [{ op: "ended", state: "open", digest: null }, ...Array(2).fill({ op: "ended", state: "unknown", digest: null })]);
  Object.assign(mine, { state: "arrived", digest: "5".repeat(64) });
  assert.deepEqual([await ask(), await (await again()).hear()], [{ op: "ended", state: "arrived", digest: "5".repeat(64) }, no("known")]);
  Object.assign(mine, { state: "over" });
  assert.deepEqual(await ask(), { op: "ended", state: "over", digest: null });
  // A known number as a new offer.
  Object.assign(mine, { state: "paused" });
  const b = await computer(t, "Second"), same = await stranger(b), one = await offers(same, offered);
  assert.deepEqual(await one.answer(), { op: "go" });
  one.say(...lists(rows));
  assert.deepEqual([await one.answer(), await (await offers(same, offered)).answer()], [take, no("known")]);
});

test("the rules are asked again when a transfer goes on", long, async t => {
  let bars: NoCode | null = null;
  const a = await computer(t, "Studio", { host: { may: () => bars } }), peer = await stranger(a), offered = offerOf(), it = await offers(peer, offered);
  assert.deepEqual(await it.answer(), { op: "go" });
  it.say(...lists(plain("river.png")));
  assert.deepEqual(await it.answer(), take);
  bars = "off";
  const second = await peer.files();
  second.say(bring, { op: "again", ...offered });
  assert.deepEqual([await second.hear(), a.begun.length], [no("off"), 1]);
});

test("both services go on after a break and ask how it ended", long, async t => {
  const { a, b } = await couple(t), rows = plain("a", "b", "c");
  for (const [from, to] of [[a, b], [b, a]] as const) {
    await sized(from, to.id);
    const what = from.allow(out(to.id, rows)), first = need(await from.talk.open(what)), mine = to.came.get(from.id + what.id)!;
    first.channel.close();
    await until(() => mine.state === "paused" && !to.talk.channels().length, "the break");
    mine.done = 2;
    const second = need(await from.talk.again(what, 2));
    assert.deepEqual([second.done, to.begun.at(-1)!.rows], [2, null]);
    second.channel.close();
    await until(() => mine.state === "paused" && !to.talk.channels().length, "the second break");
    assert.deepEqual(await from.talk.ask(to.id, what.id), { ok: true, state: "open", digest: null });
    Object.assign(mine, { state: "arrived", digest: what.id.length.toString().repeat(32) });
    assert.deepEqual(await from.talk.ask(to.id, what.id), { ok: true, state: "arrived", digest: "36".repeat(32) });
    from.going.set(what.id, { machine: to.id, key: "0".repeat(64) });
    assert.deepEqual(await from.talk.again(what, 2), fails("key"));
  }
});

// The side that sends -----------------------------------------------------------------------------------

test("a receiver can name only files that were sent, and no place inside one yet", long, async t => {
  const a = await computer(t, "Studio", { limits: { wish: 3_000 } }), peer = await stranger(a), rows = plain("a", "b", "c");
  const known = a.talk.size(peer.machine, chats.from, size);
  await peer.told();
  peer.tell({ op: "files_told", n: 1, state: "ready" });
  need(await known);
  const cases: [number | null, object, boolean][] = [[null, take, true], [null, { ...take, done: 1 }, false], [2, { ...take, done: 2 }, true], [2, { ...take, done: 3 }, false], [9, { ...take, done: 4 }, false],
    [2, { ...take, at: 1 }, false], [2, { ...take, digest: "0".repeat(64) }, false], [2, { op: "go" }, false], [2, { op: "ended", state: "arrived", digest: null }, false]];
  for (const [sent, said, good] of cases) {
    const what = a.allow(out(peer.machine, rows)), going = sent === null ? a.talk.open(what) : a.talk.again(what, sent);
    assert.deepEqual(await peer.told(), { op: "files_call", id: what.id });
    const it = await peer.files();
    it.say({ op: "fetch", id: what.id });
    assert.equal((await it.hear())!.op, sent === null ? "open" : "again");
    if (sent === null) { it.say({ op: "go" }); await it.hear(); }
    it.say(said);
    const begun = await going;
    assert.deepEqual(begun.ok ? "ok" : begun.code, good ? "ok" : "protocol", JSON.stringify(said));
    it.socket.destroy();
    await until(() => !a.talk.channels().length, "the end");
  }
});

test("a sender waits for its turn and for the work, each only so long", long, async t => {
  const a = await computer(t, "Studio", { limits: { wish: 3_000, turn: 400, work: 150 } }), peer = await stranger(a);
  const known = a.talk.size(peer.machine, chats.from, size);
  await peer.told();
  peer.tell({ op: "files_told", n: 1, state: "ready" });
  need(await known);
  for (const [turns, code] of [[[false], "stalled"], [[true], "stalled"], [[true, false], "protocol"]] as const) {
    const what = a.allow(out(peer.machine)), going = a.talk.again(what, 0), began = performance.now();
    await peer.told();
    const it = await peer.files();
    it.say({ op: "fetch", id: what.id });
    await it.hear();
    let at = 0;
    const beat = setInterval(() => { if (!it.socket.destroyed) it.say({ op: "working", turn: turns[Math.min(at++, turns.length - 1)] }); }, 30);
    t.after(() => clearInterval(beat));
    assert.deepEqual(await Promise.race([going, pause(5_000).then(() => "it still waits")]), fails(code));
    clearInterval(beat);
    const took = performance.now() - began;
    assert.ok(turns[0] ? took < 390 : took >= 400, `${took}`);
    await until(() => !a.talk.channels().length, "the end");
  }
});

test("nothing goes to a computer that does not count, and nothing it says is heard", long, async t => {
  let rules = 0;
  const { a, b } = await couple(t, {}, { host: { takes: () => { rules++; return null; } } });
  await sized(a, b.id);
  b.state.counts = false;
  rules = 0;
  let heard = 0;
  a.devices.onMessage(() => { heard++; });
  b.devices.send(a.id, { op: "files_told", n: 99, state: "ready" });
  await until(() => heard === 1, "the link itself");
  a.devices.send(b.id, { op: "files_size", n: 1, files: 1, bytes: 1 });
  a.devices.send(b.id, { op: "files_call", id: crypto.randomUUID() });
  await pause(150);
  // No answer over the link, no visit, and nobody asked the rules.
  assert.deepEqual([heard, b.talk.channels().length, a.handed, rules], [1, 0, [], 0]);
  a.state.counts = false;
  assert.deepEqual([await a.talk.size(b.id, chats.from, size), await a.talk.open(a.allow(out(b.id)))], Array(2).fill(fails("away")));
});
