// #48, step 3. Browsers at the real core of the relay: forwarding, every limit at its bound
// and one beyond, close codes, the beat of the link and the log. No network, no real time.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { closeCodes, encode, relayLimits as limits } from "../relay/src/wire.js";
import {
  bytesOf, claimOf, createRig, createTime, entry, faults, made, offer, pageOrigin, roomKey, sha256, statusOf, type Rig, type TestSocket
} from "./ar11-relay-kit.js";

afterEach(() => assert.deepEqual(faults.splice(0), []));
const knock = made("knock");
const knocksOf = (count: number) => Array.from({ length: count }, (_, i) => made(`knock ${i}`));
const cost = limits.messageCost;
const second = made("second process").subarray(0, 16);
const say = (socket: TestSocket, size = 30, fill = 7) => socket.receiver.message(bytesOf(size, fill), true);
// A rig with a service that has sent its knocks.
const withService = (knocks: Buffer[] = [knock], options: Parameters<typeof createRig>[0] = {}) => {
  const rig = createRig(options);
  const service = rig.service();
  service.knocks(...knocks.map(item => entry(item)));
  return { rig, service };
};
const refusedTimes = (rig: Rig, kind: string) => {
  rig.time.advance(limits.logMs);
  return rig.log.filter(item => item.event === "refused" && item.kind === kind).reduce((sum, item) => sum + (item.event === "refused" ? item.times : 0), 0);
};

test("a browser and the service hear each other's bytes and nothing else", () => {
  const { rig, service } = withService();
  const { socket, n } = rig.enter(service, knock, { admit: false });
  assert.equal(socket.protocol, subprotocols.channel);
  assert.deepEqual(service.heard().map(item => item.kind === "open" ? [item.n, Buffer.from(item.digest).toString("hex")] : item), [[1, sha256(knock).toString("hex")]]);
  // The handshake passes before the place is given.
  say(socket, 48, 1);
  service.say({ kind: "data", n, bytes: bytesOf(48, 2) });
  say(socket, 64, 3);
  service.say({ kind: "admit", n });
  service.say({ kind: "data", n, bytes: bytesOf(21, 4) });
  assert.deepEqual(service.heard().slice(1).map(item => item.kind === "data" && [item.n, item.bytes.length, item.bytes[0]]), [[1, 48, 1], [1, 64, 3]]);
  assert.deepEqual(socket.sent.map(bytes => [bytes.length, bytes[0]]), [[48, 2], [21, 4]]);
  // Two browsers do not get each other's.
  const other = rig.enter(service, knock);
  assert.equal(other.n, 2);
  service.say({ kind: "data", n: 2, bytes: bytesOf(22, 5) });
  assert.equal(socket.sent.length, 2);
  assert.deepEqual(other.socket.sent.map(bytes => bytes[0]), [5]);
  assert.equal(rig.core.counts().waitingBytes, 0);
});

test("what waits in the relay is a copy of its own, not a piece of a larger buffer", () => {
  const { rig, service } = withService();
  const { socket, n } = rig.enter(service, knock);
  const buffer = Buffer.concat([Buffer.alloc(1_000), encode({ kind: "data", n, bytes: bytesOf(30, 1) }), Buffer.alloc(1_000)]);
  service.socket.receiver.message(buffer.subarray(1_000, 1_035), true);
  const incoming = Buffer.alloc(2_000, 2);
  socket.receiver.message(incoming.subarray(100, 130), true);
  buffer.fill(0);
  incoming.fill(0);
  assert.deepEqual([socket.sent[0]!.buffer.byteLength, socket.sent[0]![0]], [30, 1]);
  const last = service.socket.sent.at(-1)!;
  assert.deepEqual([last.buffer.byteLength, last[5]], [35, 2]);

  const other = made("other");
  const list = Buffer.from(encode({ kind: "knocks", entries: [entry(other)] }));
  service.socket.receiver.message(list, true);
  list.fill(0);
  rig.enter(service, other);
  const opened = service.heard().at(-1)!;
  assert.deepEqual(opened.kind === "open" && Buffer.from(opened.digest), sha256(other));
});

test("a browser that leaves is reported after what it had sent, and one the service closes is not", () => {
  const { rig, service } = withService();
  const a = rig.enter(service, knock);
  service.news();
  service.socket.held = true;
  for (let i = 0; i < 4; i++) say(a.socket, 33_813);
  say(a.socket, 30);
  a.socket.gone();
  assert.equal(rig.core.counts().browsers, 1);
  service.socket.held = false;
  service.socket.drain();
  assert.deepEqual(service.news(), ["data 1", "data 1", "data 1", "data 1", "data 1", "closed 1"]);
  assert.deepEqual(rig.core.counts(), { rooms: 1, places: 0, browsers: 0, waitingBytes: 0, rememberedChallenges: 1 });
  // The service did not know yet. Nothing of it reaches anybody, and the link stays.
  for (const kind of ["admit", "data", "close"] as const) service.say(kind === "data" ? { kind, n: 1, bytes: bytesOf(5) } : kind === "close" ? { kind, n: 1, code: 1000 } : { kind, n: 1 });
  assert.equal(service.socket.over, false);

  const b = rig.enter(service, knock);
  service.news();
  service.say({ kind: "data", n: b.n, bytes: bytesOf(40) });
  service.say({ kind: "close", n: b.n, code: 4_500 });
  assert.deepEqual(b.socket.closedWith, { code: 4_500 });
  say(b.socket);
  service.say({ kind: "data", n: b.n, bytes: bytesOf(41) });
  assert.equal(b.socket.sent.length, 1);
  b.socket.gone();
  assert.deepEqual(service.news(), []);
  assert.equal(rig.core.counts().browsers, 0);
});

test("a browser that the relay has ended is reported once, without what still waited, whatever comes after", () => {
  const start = () => {
    const { rig, service } = withService();
    const { socket, n } = rig.enter(service, knock);
    service.news();
    service.socket.held = true;
    for (let i = 0; i < 4; i++) say(socket, 33_813);
    assert.deepEqual(service.news(), ["data 1", "data 1"]);
    say(socket, 0);
    assert.equal(rig.core.counts().waitingBytes, 0);
    return { rig, service, socket, n };
  };
  const a = start();
  // Its place is kept until the service was told. None of these may bring it back.
  say(a.socket);
  assert.equal(a.rig.core.counts().waitingBytes, 0);
  a.service.say({ kind: "data", n: a.n, bytes: bytesOf(5) });
  a.service.say({ kind: "admit", n: a.n });
  a.service.knocks();
  a.socket.gone();
  assert.equal(a.rig.core.counts().places, 1);
  a.service.socket.drain();
  assert.deepEqual(a.service.news(), ["closed 1"]);
  assert.equal(a.rig.core.counts().places, 0);

  // A close of the service crosses. Then it knows already.
  const b = start();
  b.service.say({ kind: "close", n: b.n, code: 1000 });
  b.service.socket.drain();
  assert.deepEqual(b.service.news(), []);
  assert.deepEqual(b.socket.closedWith, { code: closeCodes.badMessage });

  // The same for one that has gone by itself, while its last messages still wait.
  const c = withService();
  const left = c.rig.enter(c.service, knock);
  c.service.socket.held = true;
  for (let i = 0; i < 4; i++) say(left.socket, 33_813);
  left.socket.gone();
  c.service.say({ kind: "data", n: 1, bytes: bytesOf(5) });
  c.service.knocks();
  c.service.say({ kind: "close", n: 1, code: 1000 });
  c.service.news();
  c.service.socket.drain();
  assert.deepEqual(c.service.news(), []);
  assert.deepEqual([c.rig.core.counts().places, c.rig.core.counts().waitingBytes], [0, 0]);
});

test("bytes that are reported twice as gone count once", () => {
  const { rig, service } = withService();
  const { socket, n } = rig.enter(service, knock);
  const calls: (() => void)[] = [];
  const twice = (target: TestSocket) => {
    const send = target.send.bind(target);
    target.send = (bytes, left) => { calls.push(left); send(bytes, () => { left(); left(); }); };
  };
  twice(socket);
  twice(service.socket);
  service.say({ kind: "data", n, bytes: bytesOf(5) });
  assert.equal(rig.core.counts().waitingBytes, 0);
  say(socket, 30_000);
  service.news();
  service.socket.held = true;
  for (let i = 0; i < 4; i++) say(socket, 33_813);
  assert.deepEqual(service.news(), ["data 1", "data 1"]);
});

test("a socket that does not close after its code is cut: 5 seconds, or 30 after a close of the service", () => {
  const { rig, service } = withService();
  const [a, b, c] = [rig.enter(service, knock), rig.enter(service, knock), rig.enter(service, knock)];
  b.socket.held = true;
  service.say({ kind: "data", n: b.n, bytes: bytesOf(1_000) });
  say(a.socket, 0);
  service.say({ kind: "close", n: b.n, code: 1000 });
  say(c.socket, 0);
  c.socket.gone();
  assert.deepEqual([a.socket.closedWith?.code, b.socket.closedWith?.code], [closeCodes.badMessage, 1000]);
  rig.time.advance(limits.closeMs - 1);
  assert.equal(a.socket.wasCut, false);
  rig.time.advance(1);
  assert.deepEqual([a.socket.wasCut, b.socket.wasCut, c.socket.wasCut], [true, false, false]);
  rig.time.advance(limits.goodbyeMs - limits.closeMs - 1);
  assert.equal(b.socket.wasCut, false);
  assert.equal(rig.core.counts().waitingBytes, 1_000 + cost);
  rig.time.advance(1);
  assert.equal(b.socket.wasCut, true);
  assert.deepEqual([rig.core.counts().browsers, rig.core.counts().waitingBytes], [0, 0]);
  // What the socket tells after its end changes nothing.
  b.socket.drain();
  b.socket.gone();
  assert.equal(rig.core.counts().waitingBytes, 0);
});

test("the relay starts with 1 to 16 rooms and refuses a wrong option without repeating it", () => {
  const keys = Array.from({ length: 17 }, (_, i) => roomKey(`${i}`));
  createRig({ keys: keys.slice(0, 16) });
  for (const bad of [{ keys }, { keys: [] }, { keys: [keys[0]!, keys[0]!] }]) assert.throws(() => createRig(bad), Error);
  const wrong = "SECRET-looking";
  for (const options of [
    { rooms: [wrong] }, { rooms: [`${keys[0]!.workspace}=`] }, { name: wrong }, { name: "agents.example.com." }, { name: "agents.example.com:443" },
    { name: "agents.example.com:0" }, { name: "agents.example.com:65536" }, { name: "" }, { name: "a".repeat(256) }, { name: "a/b" }, { name: "-a.example" },
    { origin: wrong }, { origin: "http://agents.example.com" }, { origin: `${pageOrigin}/` }, { origin: `${pageOrigin}/x` }, { origin: "" }, { origin: "null" }, { origin: "ws://localhost" }
  ]) {
    assert.throws(() => createRig(options), (error: Error) => !error.message.includes(wrong), JSON.stringify(options));
  }
  for (const options of [{ name: "a".repeat(255) }, { name: "127.0.0.1:65535" }, { origin: "http://localhost:5000" }, { origin: "http://127.0.0.1:1" }, { origin: "http://[::1]:1" }]) createRig(options);
});

test("one room holds 32 admitted browsers and 1 enrolment, and one knock 4", () => {
  const knocks = knocksOf(9);
  const links = [made("enrolment 1"), made("enrolment 2")];
  const { rig, service } = withService();
  service.knocks(...knocks.map(item => entry(item)), ...links.map(item => entry(item, "enrol")));
  const inside = knocks.slice(0, 8).flatMap((item, i) => Array.from({ length: i === 7 ? 3 : 4 }, () => rig.enter(service, item)));
  assert.equal(inside.length, 31);
  // Two more get in while one place is left. Only the first is given it.
  const [last, late] = [rig.enter(service, knocks[7]!, { admit: false }), rig.enter(service, knocks[8]!, { admit: false })];
  service.say({ kind: "admit", n: last.n });
  service.say({ kind: "admit", n: late.n });
  assert.equal(last.socket.over, false);
  assert.equal(late.socket.closedWith?.code, closeCodes.noPlace);
  // The room is full with others.
  assert.equal(statusOf(rig.browser(knocks[8]!).answer), 503);

  // A fifth of one knock reaches the service, which may close a dead one of the same browser.
  const fifth = rig.enter(service, knocks[0]!, { admit: false });
  service.say({ kind: "admit", n: fifth.n });
  assert.equal(fifth.socket.closedWith?.code, closeCodes.noPlace);
  const sixth = rig.enter(service, knocks[0]!, { admit: false });
  service.say({ kind: "close", n: inside[0]!.n, code: 1000 });
  service.say({ kind: "admit", n: sixth.n });
  assert.equal(sixth.socket.over, false);
  assert.equal(inside.slice(1).some(({ socket }) => socket.over), false);

  // The enrolment has a place of its own, also in a full room.
  const enrolling = rig.enter(service, links[0]!, { purpose: "enrol" });
  assert.equal(enrolling.socket.protocol, subprotocols.enrol);
  assert.equal(enrolling.socket.over, false);
  assert.equal(statusOf(rig.browser(links[1]!, { purpose: "enrol" }).answer), 503);
  const again = rig.enter(service, links[0]!, { purpose: "enrol" });
  assert.equal(again.socket.closedWith?.code, closeCodes.noPlace);
  enrolling.socket.gone();
  assert.equal(rig.enter(service, links[1]!, { purpose: "enrol" }).socket.over, false);
  assert.equal(refusedTimes(rig, "noPlace"), 3);
});

test("one knock has four places in a room that is not full", () => {
  const { rig, service } = withService();
  const four = Array.from({ length: 4 }, () => rig.enter(service, knock));
  const fifth = rig.enter(service, knock);
  assert.equal(fifth.socket.closedWith?.code, closeCodes.noPlace);
  four[2]!.socket.gone();
  assert.equal(rig.enter(service, knock).socket.over, false);
  assert.equal(rig.enter(service, knock).socket.closedWith?.code, closeCodes.noPlace);
});

test("a place is free only when the service has closed it or was told of its end", () => {
  const { rig, service } = withService();
  const all = Array.from({ length: 4 }, () => rig.enter(service, knock, { admit: false }));
  assert.equal(statusOf(rig.browser(knock).answer), 503);
  service.socket.held = true;
  // The link stands still after a little more than 64 KiB.
  say(all[0]!.socket, 33_813);
  say(all[0]!.socket, 33_813);
  all[1]!.socket.gone();
  assert.equal(statusOf(rig.browser(knock).answer), 503);
  service.socket.drain();
  assert.equal(rig.browser(knock).answer, null);
});

test("one knock has four connections that are not admitted, and admitting frees that place", () => {
  const { rig, service } = withService([knock, made("other")]);
  const four = Array.from({ length: 4 }, () => rig.enter(service, knock, { admit: false }));
  assert.equal(statusOf(rig.browser(knock).answer), 503);
  assert.deepEqual(rig.browser(knock).answer?.headers, {});
  // Another browser is not touched by that.
  assert.equal(rig.enter(service, made("other")).socket.over, false);
  service.say({ kind: "admit", n: four[0]!.n });
  assert.equal(rig.browser(knock).answer, null);
  assert.equal(statusOf(rig.browser(knock).answer), 503);
});

test("a browser has 10 seconds until it is admitted, also when the timer is late", () => {
  const { rig, service } = withService();
  const [a, b] = [rig.enter(service, knock, { admit: false }), rig.enter(service, knock, { admit: false })];
  rig.time.advance(limits.admitMs - 1);
  service.say({ kind: "admit", n: a.n });
  rig.time.advance(1);
  assert.equal(a.socket.over, false);
  assert.equal(b.socket.closedWith?.code, closeCodes.notAdmitted);
  assert.equal(service.news().at(-1), "closed 2");
  rig.time.advance(3 * limits.beatMs - limits.admitMs - 1);
  assert.equal(a.socket.over, false);

  const next = withService();
  const late = next.rig.enter(next.service, knock, { admit: false });
  next.rig.time.jump(limits.admitMs);
  next.service.say({ kind: "admit", n: late.n });
  assert.equal(late.socket.closedWith?.code, closeCodes.notAdmitted);
});

test("one knock opens eight at once and one more each second, and sending the list again changes nothing", () => {
  const { rig, service } = withService([knock, made("other")]);
  const open = () => {
    const { answer, socket } = rig.browser(knock);
    if (socket) service.say({ kind: "close", n: service.heard().filter(item => item.kind === "open").at(-1)!.n, code: 1000 });
    return statusOf(answer);
  };
  for (let i = 0; i < 8; i++) assert.equal(open(), null);
  assert.equal(open(), 503);
  service.knocks(entry(made("third")), entry(knock), entry(made("other")));
  assert.equal(open(), 503);
  assert.equal(rig.browser(made("other")).answer, null);
  rig.time.advance(999);
  assert.equal(open(), 503);
  rig.time.advance(1);
  assert.equal(open(), null);
  assert.equal(open(), 503);
  // Never more than eight, however long nothing came. The service is heard meanwhile.
  for (let i = 0; i < 4; i++) { rig.time.advance(30_000); service.say({ kind: "beat" }); }
  for (let i = 0; i < 8; i++) assert.equal(open(), null);
  assert.equal(open(), 503);
});

test("the lists hold 64 knocks, and one more ends the link", () => {
  const knocks = knocksOf(65);
  const { rig, service } = withService(knocks.slice(0, 64));
  assert.equal(rig.browser(knocks[0]!).answer, null);
  assert.equal(rig.browser(knocks[63]!).answer, null);
  assert.equal(statusOf(rig.browser(knocks[64]!).answer), 403);
  service.knocks(...knocks.map(item => entry(item)));
  assert.equal(service.socket.closedWith?.code, closeCodes.badEnvelope);
});

test("a knock that leaves the list opens nothing any more, and its connections are closed", () => {
  const other = made("other");
  const { rig, service } = withService([knock, other]);
  const [gone, stays] = [rig.enter(service, knock), rig.enter(service, other)];
  const waiting = rig.enter(service, knock, { admit: false });
  service.say({ kind: "data", n: gone.n, bytes: bytesOf(50) });
  service.news();
  service.knocks(entry(other));
  assert.deepEqual([gone.socket.closedWith?.code, waiting.socket.closedWith?.code, stays.socket.over], [closeCodes.knockGone, closeCodes.knockGone, false]);
  assert.equal(gone.socket.sent.length, 1);
  assert.deepEqual(service.news(), ["closed 1", "closed 3"]);
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  // The same digest for the other purpose is another knock.
  service.knocks(entry(other, "enrol"));
  assert.equal(stays.socket.closedWith?.code, closeCodes.knockGone);
  assert.equal(statusOf(rig.browser(other).answer), 403);
  assert.equal(rig.browser(other, { purpose: "enrol" }).answer, null);
  service.knocks();
  assert.equal(statusOf(rig.browser(other, { purpose: "enrol" }).answer), 403);
});

test("before the first list and after the link nobody gets in", () => {
  const rig = createRig();
  const service = rig.service();
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  service.knocks(entry(knock));
  const { socket } = rig.enter(service, knock);
  service.socket.gone();
  assert.equal(socket.closedWith?.code, closeCodes.serviceGone);
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  const next = rig.service();
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  next.knocks(entry(knock));
  assert.equal(rig.enter(next, knock).n, 1);
});

test("messages of a browser have 1 to 33,813 bytes and are binary", () => {
  const { rig, service } = withService();
  for (const [size, binary, code] of [[1, true, undefined], [33_813, true, undefined], [0, true, 4102], [33_814, true, 4102], [30, false, 4102]] as const) {
    const { socket, n } = rig.enter(service, knock);
    service.news();
    socket.receiver.message(bytesOf(size), binary);
    assert.equal(socket.closedWith?.code, code, `${size} ${binary}`);
    assert.deepEqual(service.news(), [`${code ? "closed" : "data"} ${n}`]);
    say(socket);
    assert.deepEqual(service.news(), code ? [] : [`data ${n}`]);
    if (!code) service.say({ kind: "close", n, code: 1000 });
  }
});

test("one browser sends 120 messages at once and 60 more each second", () => {
  const { rig, service } = withService();
  const { socket, n } = rig.enter(service, knock);
  const many = (count: number) => { for (let i = 0; i < count; i++) say(socket); };
  many(120);
  rig.time.advance(1_000);
  many(60);
  rig.time.advance(500);
  many(30);
  assert.equal(socket.over, false);
  assert.equal(service.heard().length, 211);
  many(1);
  assert.equal(socket.closedWith?.code, closeCodes.tooFast);
  assert.equal(service.heard().length, 212);
  assert.deepEqual(service.heard().at(-1), { kind: "closed", n });
});

test("one browser sends 524,288 bytes at once and 262,144 more each second", () => {
  const { rig, service } = withService();
  const { socket } = rig.enter(service, knock);
  const bytes = (total: number) => { for (let left = total; left > 0; left -= 33_813) say(socket, Math.min(left, 33_813)); };
  bytes(524_288);
  rig.time.advance(1_000);
  bytes(262_144);
  assert.equal(socket.over, false);
  say(socket, 1);
  assert.equal(socket.closedWith?.code, closeCodes.tooFast);
  // Junk before the first view costs its sender his own connection and nobody else anything.
  const other = rig.enter(service, knock);
  say(other.socket);
  assert.equal(other.socket.over, false);
});

test("524,288 bytes wait for one browser, and one more message cuts it", () => {
  const { rig, service } = withService();
  const { socket, n } = rig.enter(service, knock);
  const fast = rig.enter(service, knock);
  socket.held = true;
  const give = (size: number) => service.say({ kind: "data", n, bytes: bytesOf(size) });
  for (let i = 0; i < 7; i++) give(65_535);
  give(524_288 - 7 * (65_535 + cost) - cost);
  assert.equal(rig.core.counts().waitingBytes, limits.waitingBrowser);
  assert.equal(socket.over, false);
  service.news();
  // When one has left there is room for it again, and for no more.
  socket.drain(1);
  give(65_535);
  assert.equal(socket.over, false);
  give(1);
  assert.deepEqual([socket.wasCut, socket.closedWith], [true, null]);
  assert.deepEqual(service.news(), [`closed ${n}`]);
  assert.equal(rig.core.counts().waitingBytes, 0);
  service.say({ kind: "data", n: fast.n, bytes: bytesOf(9) });
  assert.equal(fast.socket.sent.length, 1);
  assert.equal(refusedTimes(rig, "slow"), 1);

  // A full window of the smallest frames fits.
  const next = withService();
  const small = next.rig.enter(next.service, knock);
  small.socket.held = true;
  for (let i = 0; i < 1_024; i++) next.service.say({ kind: "data", n: small.n, bytes: bytesOf(256) });
  assert.equal(small.socket.over, false);
});

// Fills the socket of one browser exactly to its bound.
const fill = (service: ReturnType<Rig["service"]>, n: number, socket: TestSocket) => {
  socket.held = true;
  for (let i = 0; i < 7; i++) service.say({ kind: "data", n, bytes: bytesOf(65_535) });
  service.say({ kind: "data", n, bytes: bytesOf(524_288 - 7 * (65_535 + cost) - cost) });
  assert.equal(socket.over, false);
};

test("16 MiB wait in one room and 64 MiB in the relay, and beyond it the browser that holds most is cut", () => {
  const keys = Array.from({ length: 5 }, (_, i) => roomKey(`${i}`));
  const rig = createRig({ keys });
  const knocks = knocksOf(9);
  const services = keys.map(key => {
    const service = rig.service({ key });
    service.knocks(...knocks.map(item => entry(item)));
    return service;
  });
  const full = keys.slice(0, 4).map((key, i) => knocks.slice(0, 8).flatMap(item => Array.from({ length: 4 }, () => {
    const browser = rig.enter(services[i]!, item, { key });
    fill(services[i]!, browser.n, browser.socket);
    return browser;
  })));
  assert.equal(rig.core.counts().waitingBytes, limits.waitingRelay);
  assert.equal(full.flat().some(({ socket }) => socket.over), false);

  // The fifth room holds next to nothing. The one who pays is in a full room.
  const small = rig.enter(services[4]!, knocks[0]!, { key: keys[4]! });
  small.socket.held = true;
  services[4]!.say({ kind: "data", n: small.n, bytes: bytesOf(1) });
  assert.equal(small.socket.over, false);
  assert.equal(full.flat().filter(({ socket }) => socket.wasCut).length, 1);
  assert.equal(rig.core.counts().waitingBytes, limits.waitingRelay - limits.waitingBrowser + 1 + cost);

  // The next one is not taken from the same room, which now holds less than the others.
  assert.equal(full[0]!.filter(({ socket }) => socket.wasCut).length, 1);
  for (let i = 0; i < 7; i++) services[4]!.say({ kind: "data", n: small.n, bytes: bytesOf(65_535) });
  const smaller = rig.enter(services[4]!, knocks[1]!, { key: keys[4]! });
  smaller.socket.held = true;
  services[4]!.say({ kind: "data", n: smaller.n, bytes: bytesOf(65_535) });
  assert.deepEqual(full.map(browsers => browsers.filter(({ socket }) => socket.wasCut).length), [1, 1, 0, 0]);

  // One room: a place that is not admitted fills up as well. Again the largest pays.
  const room = full.findIndex(browsers => browsers.every(({ socket }) => !socket.over));
  const extra = rig.enter(services[room]!, knocks[0]!, { key: keys[room]!, admit: false });
  extra.socket.held = true;
  services[room]!.say({ kind: "data", n: extra.n, bytes: bytesOf(1) });
  assert.equal(extra.socket.over, false);
  assert.equal(full[room]!.filter(({ socket }) => socket.wasCut).length, 1);
  assert.equal(refusedTimes(rig, "waiting"), 3);
});

test("what browsers have sent counts for the room too, also after they have gone", () => {
  const knocks = knocksOf(64);
  const { rig, service } = withService(knocks);
  service.socket.held = true;
  const gone: TestSocket[] = [];
  // About 97 KiB from each of 4 connections of 64 knocks are more than 16 MiB.
  for (const item of knocks) {
    for (let i = 0; i < 4; i++) {
      const { socket } = rig.browser(item);
      if (!socket) continue;
      for (let j = 0; j < 3; j++) say(socket, 33_813);
      socket.gone();
      gone.push(socket);
      assert.ok(rig.core.counts().waitingBytes <= limits.waitingRoom);
    }
  }
  assert.equal(gone.length, 256);
  assert.ok(rig.core.counts().waitingBytes > limits.waitingRoom - 200_000);
  assert.equal(gone.some(socket => socket.wasCut), false);
  service.socket.held = false;
  service.socket.drain();
  assert.equal(rig.core.counts().waitingBytes, 0);
  assert.equal(rig.core.counts().browsers, 0);
});

test("the relay stops reading from a browser before 131,072 of its bytes wait, and goes on after", () => {
  const { rig, service } = withService([knock, made("other")]);
  const { socket } = rig.enter(service, knock);
  const other = rig.enter(service, made("other"));
  const size = limits.fromBrowser + cost;
  service.socket.held = true;
  // The first two go to the socket of the link, which then holds enough.
  say(socket, 33_813);
  say(socket, 33_813);
  assert.equal(rig.core.counts().waitingBytes, 0);
  say(socket, 33_813);
  say(socket, 33_813);
  assert.equal(socket.paused, false);
  // Now exactly so much waits that one more of the largest fits, and then one byte more.
  say(socket, 131_072 - 3 * size - cost);
  assert.equal(rig.core.counts().waitingBytes, 131_072 - size);
  assert.equal(socket.paused, false);
  say(socket, 1);
  assert.equal(socket.paused, true);
  assert.equal(other.socket.paused, false);
  // What was read already is still taken.
  say(socket, 1);
  assert.equal(socket.over, false);
  service.socket.drain(Infinity);
  assert.equal(socket.paused, false);
  assert.equal(service.heard().filter(item => item.kind === "data").length, 7);
});

test("browsers take turns, so a noisy one holds up nobody", () => {
  const { rig, service } = withService([knock, made("other")]);
  const noisy = rig.enter(service, knock);
  const calm = rig.enter(service, made("other"));
  service.news();
  service.socket.held = true;
  for (let i = 0; i < 6; i++) say(noisy.socket, 33_813);
  say(calm.socket, 40);
  say(calm.socket, 41);
  // Less than 64 KiB wait after the first message, so a second one follows, and no third.
  assert.deepEqual(service.news(), ["data 1", "data 1"]);
  service.socket.held = false;
  service.socket.drain();
  assert.deepEqual(service.news(), ["data 1", "data 2", "data 1", "data 2", "data 1", "data 1"]);
});

test("the relay hands the next message to the link while less than 65,536 bytes wait there", () => {
  for (const [short, sent] of [[1, 3], [0, 2]] as const) {
    const { rig, service } = withService();
    const { socket } = rig.enter(service, knock);
    service.news();
    service.socket.held = true;
    say(socket, 33_813);
    say(socket, 65_536 - (33_813 + 5 + cost) - 5 - cost - short);
    say(socket, 30);
    assert.equal(service.news().length, sent);
  }
});

test("the link ends after 60 seconds without a message of the service, and any message counts", () => {
  const { rig, service } = withService();
  const { socket } = rig.enter(service, knock);
  rig.time.advance(59_999);
  service.say({ kind: "beat" });
  rig.time.advance(59_999);
  assert.equal(service.socket.over, false);
  service.say({ kind: "data", n: 1, bytes: bytesOf(3) });
  rig.time.advance(59_999);
  assert.equal(service.socket.over, false);
  // What browsers send does not keep it alive.
  say(socket);
  rig.time.advance(1);
  assert.equal(service.socket.closedWith?.code, closeCodes.silent);
  assert.equal(socket.closedWith?.code, closeCodes.serviceGone);
  assert.equal(rig.core.counts().rooms, 0);
  rig.time.advance(limits.closeMs);
  assert.equal(service.socket.wasCut, true);
  assert.deepEqual(rig.log.filter(item => item.event === "roomLost"), [{ event: "roomLost", by: "silent" }]);

  // A message after the 60 seconds does not save it when the timer is late.
  const next = withService();
  next.rig.time.jump(60_000);
  next.service.say({ kind: "beat" });
  assert.equal(next.service.socket.closedWith?.code, closeCodes.silent);
});

test("the relay sends a beat every 20 seconds, and only one that waits", () => {
  const { rig, service } = withService();
  rig.time.advance(19_999);
  assert.deepEqual(service.news(), []);
  rig.time.advance(1);
  assert.deepEqual(service.news(), ["beat"]);
  service.say({ kind: "beat" });
  service.socket.held = true;
  rig.time.advance(40_000);
  assert.deepEqual(service.news(), ["beat"]);
  service.say({ kind: "beat" });
  service.socket.drain();
  rig.time.advance(20_000);
  assert.deepEqual(service.news(), ["beat"]);
});

test("numbers grow by one, and the link ends before they run out", () => {
  const { rig, service } = withService([knock], { lastNumber: 3 });
  for (let n = 1; n <= 3; n++) assert.equal(rig.enter(service, knock).n, n);
  assert.equal(service.socket.over, false);
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  assert.equal(service.socket.closedWith?.code, closeCodes.numbersUsed);
  const next = rig.service();
  next.knocks(entry(knock));
  assert.equal(rig.enter(next, knock).n, 1);
  // A socket that was closed before the answer takes no number.
  assert.equal(rig.browser(knock, { dead: true }).answer, null);
  assert.equal(rig.enter(next, knock).n, 2);
});

test("a fault of the service in the envelope ends its link and all browsers", () => {
  const faults: [string, (service: ReturnType<Rig["service"]>, n: number) => void][] = [
    ["a text", service => service.socket.receiver.message(encode({ kind: "beat" }), false)],
    ["nothing", service => service.socket.receiver.message(new Uint8Array(0), true)],
    ["an unknown kind", service => service.socket.receiver.message(Uint8Array.of(9), true)],
    ["a kind of the relay", (service, n) => service.socket.receiver.message(encode({ kind: "closed", n }), true)],
    ["a number that was never given", (service, n) => service.say({ kind: "admit", n: n + 1 })],
    ["the same, with data", (service, n) => service.say({ kind: "data", n: n + 1, bytes: bytesOf(3) })],
    ["the number 0", service => service.socket.receiver.message(Uint8Array.of(5, 0, 0, 0, 0), true)],
    ["a second admit", (service, n) => service.say({ kind: "admit", n })],
    ["65,541 bytes", (service, n) => service.socket.receiver.message(encode({ kind: "data", n, bytes: bytesOf(65_536) }), true)],
    ["a code it may not give", (service, n) => service.socket.receiver.message(encode({ kind: "close", n, code: 1006 }), true)]
  ];
  for (const [name, fault] of faults) {
    const { rig, service } = withService();
    const { socket, n } = rig.enter(service, knock);
    fault(service, n);
    assert.equal(service.socket.closedWith?.code, closeCodes.badEnvelope, name);
    assert.equal(socket.closedWith?.code, closeCodes.serviceGone, name);
    // Nothing more is taken from it.
    service.knocks(entry(knock));
    assert.equal(statusOf(rig.browser(knock).answer), 403, name);
    service.socket.gone();
    socket.gone();
    rig.time.advance(limits.logMs);
    assert.equal(rig.time.pending(), 0, name);
    assert.equal(service.socket.wasCut, false, name);
  }
});

test("a number that the service was not told yet counts as never given", () => {
  const { rig, service } = withService([knock, made("other")]);
  const { socket } = rig.enter(service, knock);
  service.socket.held = true;
  say(socket, 33_813);
  say(socket, 33_813);
  assert.equal(rig.browser(made("other")).answer, null);
  service.say({ kind: "admit", n: 2 });
  assert.equal(service.socket.closedWith?.code, closeCodes.badEnvelope);
});

test("a replaced service takes its browsers with it, and its late messages reach nobody", () => {
  const { rig, service } = withService();
  const { socket } = rig.enter(service, knock);
  const next = rig.service({ process: second, takeover: 1 });
  assert.equal(service.socket.closedWith?.code, closeCodes.replaced);
  assert.equal(socket.closedWith?.code, closeCodes.serviceGone);
  service.knocks(entry(knock));
  assert.equal(statusOf(rig.browser(knock).answer), 403);
  next.knocks(entry(knock));
  const fresh = rig.enter(next, knock);
  assert.equal(fresh.n, 1);
  service.say({ kind: "close", n: 1, code: 1000 });
  service.socket.gone();
  socket.gone();
  assert.equal(fresh.socket.over, false);
  assert.equal(next.socket.over, false);
  assert.equal(rig.core.counts().rooms, 1);
  assert.equal(rig.core.counts().browsers, 1);
});

test("one room does not touch another", () => {
  const keys = [roomKey("one"), roomKey("two")];
  const rig = createRig({ keys });
  const [a, b] = keys.map(key => rig.service({ key })) as [ReturnType<Rig["service"]>, ReturnType<Rig["service"]>];
  a.knocks(entry(knock));
  assert.equal(statusOf(rig.browser(knock, { key: keys[1]! }).answer), 403);
  b.knocks(entry(knock));
  const [x, y] = [rig.enter(a, knock, { key: keys[0]! }), rig.enter(b, knock, { key: keys[1]! })];
  a.say({ kind: "data", n: 1, bytes: bytesOf(5) });
  assert.deepEqual([x.socket.sent.length, y.socket.sent.length], [1, 0]);
  a.socket.gone();
  assert.deepEqual([x.socket.over, y.socket.over, b.socket.over], [true, false, false]);
});

test("a browser hears the version of a service that has another one, and the service hears nothing", () => {
  const rig = createRig();
  const service = rig.service({ version: 2 });
  assert.equal(service.socket.over, false);
  service.knocks(entry(knock));
  const { answer, socket } = rig.browser(knock);
  assert.equal(answer, null);
  assert.deepEqual(socket!.closedWith, { code: 4_202 });
  say(socket!);
  assert.deepEqual(service.news(), []);
  assert.equal(statusOf(rig.browser(made("other")).answer), 403);
  rig.time.advance(limits.closeMs);
  assert.equal(socket!.wasCut, true);
  const next = rig.browser(knock).socket!;
  next.gone();
  service.say({ kind: "beat" });
  rig.time.advance(limits.closeMs);
  assert.equal(next.wasCut, false);
  // It costs the same rate as any other connection.
  for (let i = 0; i < 8; i++) rig.browser(knock);
  assert.equal(statusOf(rig.browser(knock).answer), 503);
});

test("a socket that throws ends its own connection and nothing else", () => {
  const { rig, service } = withService([knock, made("other")]);
  const [a, b] = [rig.enter(service, knock), rig.enter(service, made("other"))];
  service.news();
  a.socket.send = () => { throw new Error("no"); };
  service.say({ kind: "data", n: a.n, bytes: bytesOf(5) });
  assert.equal(a.socket.wasCut, true);
  assert.deepEqual(service.news(), ["closed 1"]);
  b.socket.close = () => { throw new Error("no"); };
  say(b.socket, 0);
  b.socket.cut = () => { throw new Error("no"); };
  rig.time.advance(limits.closeMs);
  assert.equal(rig.core.counts().browsers, 0);

  const c = rig.enter(service, knock);
  c.socket.pause = () => { throw new Error("no"); };
  service.socket.held = true;
  for (let i = 0; i < 6; i++) say(c.socket, 33_813);
  assert.equal(c.socket.wasCut, true);
  service.socket.drain();
  const d = rig.enter(service, knock);
  service.socket.held = false;
  service.socket.send = () => { throw new Error("no"); };
  say(d.socket);
  assert.equal(service.socket.wasCut, true);
  assert.equal(d.socket.closedWith?.code, closeCodes.serviceGone);
  assert.equal(rig.core.counts().waitingBytes, 0);
});

test("strangers leave nothing behind, however many come", () => {
  const { rig, service } = withService();
  const { socket } = rig.enter(service, knock);
  service.news();
  const before = rig.core.counts();
  const timers = rig.time.pending();
  const stranger = roomKey("stranger");
  for (let i = 0; i < 3_000; i++) {
    const guess = made(`guess ${i}`);
    assert.equal(statusOf(rig.browser(guess).answer), 403);
    assert.equal(statusOf(rig.upgrade([offer(stranger, guess)], [], [pageOrigin]).answer), 403);
    assert.equal(statusOf(rig.upgrade([subprotocols.room], [guess.toString("base64url")]).answer), 403);
    assert.equal(statusOf(rig.upgrade([`name-${i}`], [], [pageOrigin]).answer), 403);
    rig.core.challenge();
    if (i % 100 === 0) assert.equal(statusOf(rig.upgrade([subprotocols.room], [claimOf(stranger, rig.core.challenge()!)]).answer), 403);
  }
  assert.deepEqual(rig.core.counts(), before);
  // One timer, for the counts of the log.
  assert.equal(rig.time.pending(), timers + 1);
  assert.deepEqual(service.news(), []);
  assert.equal(rig.sockets.some(item => item.over), false);
  const lines = rig.log.length;
  rig.time.advance(limits.logMs - 1);
  service.say({ kind: "beat" });
  assert.equal(rig.log.length, lines);
  rig.time.advance(1);
  assert.equal(rig.log.length - lines, 4);
  assert.deepEqual(rig.log.slice(lines).map(item => item.event), Array(4).fill("refused"));
  assert.equal(socket.over, false);
});

test("the log counts each kind of refusal at most once a minute", () => {
  const rig = createRig();
  rig.browser(knock);
  rig.browser(knock);
  rig.upgrade([]);
  assert.deepEqual(rig.log, [{ event: "started" }]);
  rig.time.advance(59_999);
  rig.browser(knock);
  assert.equal(rig.log.length, 1);
  rig.time.advance(1);
  assert.deepEqual(rig.log.slice(1), [{ event: "refused", kind: "noService", times: 3 }, { event: "refused", kind: "names", times: 1 }]);
  rig.time.advance(120_000);
  assert.equal(rig.log.length, 3);
  assert.equal(rig.time.pending(), 0);
  rig.browser(knock);
  rig.time.advance(60_000);
  assert.deepEqual(rig.log.slice(3), [{ event: "refused", kind: "noService", times: 1 }]);
});

test("no log line and no error holds a key, a knock, a name that was offered, a claim or a frame", () => {
  const keys = [roomKey("one"), roomKey("two")];
  const rig = createRig({ keys });
  const secrets: Uint8Array[] = [knock, sha256(knock), ...keys.flatMap(key => [key.seed, key.roomPublic, Buffer.from(key.workspace, "base64url")])];
  const service = rig.service();
  service.knocks(entry(knock));
  const claims: string[] = [];
  const claim = (fields: Parameters<typeof claimOf>[2], key = keys[0]!) => {
    const header = claimOf(key, rig.core.challenge()!, fields);
    claims.push(header);
    return rig.upgrade([subprotocols.room], [header]).answer;
  };
  const answers = [claim({ process: second }), claim({ name: "agents.example.org" }), claim({}, roomKey("three")), rig.upgrade([subprotocols.room], [claims[0]!]).answer,
    rig.browser(made("guess")).answer, rig.upgrade([`${offer(keys[0]!, knock)}, extra-name`], [claims[0]!], [pageOrigin]).answer,
    rig.browser(knock, { origins: ["https://odd-origin.example"] }).answer];
  assert.deepEqual(answers.map(statusOf), [409, 403, 403, 401, 403, 403, 403]);
  // An upgrade that throws with the request in its error.
  const thrown = rig.core.upgrade({ protocols: [offer(keys[0]!, knock)], claims: [], origins: [pageOrigin],
    accept: () => { throw new Error(`${claimHeader}: ${claims[0]} ${offer(keys[0]!, knock)}`); } });
  assert.equal(thrown, null);
  const { socket } = rig.enter(service, knock);
  say(socket, 100, 0x61);
  say(socket, 0);
  service.socket.receiver.message(Buffer.from("frame-bytes"), true);
  rig.core.stop();
  const text = JSON.stringify([rig.log, answers]);
  for (const secret of secrets) {
    for (const form of ["hex", "base64", "base64url"] as const) assert.ok(!text.includes(Buffer.from(secret).toString(form)));
  }
  for (const word of [...claims, claimHeader, ...Object.values(subprotocols), "extra-name", "odd-origin", "frame-bytes", "aaaa", "agents.example"]) assert.ok(!text.includes(word), word);
  // Only these fields, with fixed words and counts.
  for (const item of rig.log) {
    for (const [field, value] of Object.entries(item)) {
      assert.ok(["event", "kind", "by", "times"].includes(field));
      assert.ok(typeof value === "number" || /^[a-zA-Z]+$/.test(value as string));
    }
  }
  assert.ok(rig.log.length > 8);
});

test("a log that throws ends nothing", () => {
  const rig = createRig({ log: () => { throw new Error("full"); } });
  const service = rig.service();
  service.knocks(entry(knock));
  rig.browser(made("guess"));
  assert.equal(rig.enter(service, knock).socket.over, false);
  service.socket.gone();
  rig.time.advance(limits.logMs);
  rig.core.stop();
});

test("a relay that stops closes everything, says so and leaves no timer", () => {
  const { rig, service } = withService();
  const { socket } = rig.enter(service, knock);
  const waiting = rig.enter(service, knock, { admit: false });
  const claim = claimOf(rig.key, rig.core.challenge()!);
  rig.browser(made("guess"));
  rig.core.stop();
  rig.core.stop();
  assert.deepEqual([service.socket, socket, waiting.socket].map(item => item.closedWith?.code), [1001, 1001, 1001]);
  assert.equal(rig.core.challenge(), null);
  assert.equal(statusOf(rig.upgrade([subprotocols.room], [claim]).answer), 503);
  assert.equal(statusOf(rig.browser(knock).answer), 503);
  assert.deepEqual(rig.log.slice(-3), [{ event: "roomLost", by: "relayStops" }, { event: "refused", kind: "knock", times: 1 }, { event: "stopped" }]);
  service.socket.gone();
  socket.gone();
  assert.equal(rig.time.pending(), 1);
  rig.time.advance(limits.closeMs);
  assert.deepEqual([service.socket.wasCut, socket.wasCut, waiting.socket.wasCut], [false, false, true]);
  assert.equal(rig.time.pending(), 0);
  assert.deepEqual(rig.core.counts(), { rooms: 0, places: 0, browsers: 0, waitingBytes: 0, rememberedChallenges: 0 });
});

test("a day of comings and goings leaves no timer, no byte and no place behind", () => {
  const knocks = knocksOf(8);
  const time = createTime();
  const { rig, service: started } = withService(knocks, { time });
  let service = started;
  let seed = 1;
  const roll = (most: number) => (seed = seed * 48_271 % 2_147_483_647) % most;
  const inside = new Map<number, TestSocket>();
  const leave = (n: number) => { inside.delete(n); };
  for (let i = 0; i < 20_000; i++) {
    const open = [...inside].filter(([, socket]) => !socket.over);
    const [n, socket] = open.length > 0 ? open[roll(open.length)]! : [0, null];
    switch (roll(12)) {
      case 0: case 1: {
        const { socket: entered } = rig.browser(knocks[roll(8)]!);
        service.socket.drain();
        if (entered) {
          const number = service.heard().filter(item => item.kind === "open").at(-1)!.n;
          inside.set(number, entered);
          if (roll(4) > 0) service.say({ kind: "admit", n: number });
          entered.held = roll(3) === 0;
        }
        break;
      }
      case 2: if (socket) { socket.gone(); leave(n); } break;
      case 3: if (socket) service.say({ kind: "close", n, code: 1000 }); break;
      case 4: case 5: if (socket) service.say({ kind: "data", n, bytes: bytesOf(1 + roll(65_535)) }); break;
      case 6: case 7: if (socket) say(socket, 1 + roll(33_813)); break;
      case 8: service.socket.held = roll(2) === 0; if (!service.socket.held) service.socket.drain(); break;
      case 9: socket?.drain(); break;
      case 10: service.say({ kind: "beat" }); time.advance(roll(9_000)); break;
      case 11: if (roll(40) === 0) {
        service = rig.service({ takeover: 1 });
        service.knocks(...knocks.map(item => entry(item)));
        inside.clear();
      } break;
    }
    assert.ok(rig.core.counts().waitingBytes >= 0);
    if (service.socket.over) assert.fail("the link has ended");
  }
  service.socket.held = false;
  service.socket.drain();
  service.socket.gone();
  time.advance(limits.logMs);
  assert.equal(time.pending(), 0);
  assert.deepEqual(rig.core.counts(), { rooms: 0, places: 0, browsers: 0, waitingBytes: 0, rememberedChallenges: 0 });
});
