// #48, step 4a. What the core of the relay relies on in `ws`, and the relay's WebSockets: sizes,
// pings and ends. Every server and client is on loopback with a free port. No program is started.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { httpLimits } from "../relay/src/limits.js";
import { createWebSockets } from "../relay/src/websocket.js";
import { closeCodes, encode, relayLimits } from "../relay/src/wire.js";
import {
  arrive, ask, browser, claimFor, dial, eventually, name, pageOrigin, offerOf, pair, requestText, service, startRelay, upgradeLines
} from "./ar11-relay-app-kit.js";
import { bytesOf, entry, made } from "./ar11-relay-kit.js";

// A server with nothing but the library.
async function library(t: TestContext, taken: (socket: WebSocket, inTurn: () => boolean) => void) {
  const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const server = createServer();
  server.on("upgrade", (req, socket, head) => {
    let turn = true;
    sockets.handleUpgrade(req, socket, head, ws => taken(ws, () => turn));
    turn = false;
  });
  t.after(() => {
    for (const socket of sockets.clients) socket.terminate();
    server.closeAllConnections();
    return new Promise(done => server.close(done));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}
// One masked frame of a client. The mask is zero, so the bytes stay as they are.
function frame(first: number, bytes: Uint8Array = new Uint8Array(0)) {
  const { length } = bytes;
  const size = length < 126 ? [0x80 | length] : [0x80 | 126, length >> 8, length & 255];
  return Buffer.concat([Buffer.from([first, ...size, 0, 0, 0, 0]), bytes]);
}
const binary = 0x82;
const ping = 0x89;

// It stands first, so that no timer of another test is still running.
test("no timer is left when connections have ended", async t => {
  const timers = () => process.getActiveResourcesInfo().filter(kind => kind === "Timeout").length;
  const before = timers();
  const { port, relay } = await startRelay(t);
  const { home, page } = await pair(t, port);
  await ask(t, port, "GET / HTTP/1.1");
  page.socket.close();
  home.socket.close();
  await Promise.all([home.closed, page.closed]);
  // One that breaks the rules and resets, then one with a goodbye under way and a service that has
  // closed. The last two have a timer when the relay stops.
  const next = await pair(t, port);
  (next.page.socket as unknown as { _socket: Socket })._socket.write(frame(0xc2, bytesOf(4)));
  (next.page.socket as unknown as { _socket: Socket })._socket.resetAndDestroy();
  await next.page.closed;
  const last = await arrive(() => browser(t, port, next.knock));
  last.socket.pause();
  next.home.say({ kind: "close", n: await next.home.admit(2), code: 1000 });
  (next.home.socket as unknown as { _socket: Socket })._socket.write(frame(0x88, Uint8Array.of(3, 232)));
  await new Promise(done => setTimeout(done, 100));
  await relay.stop();
  // It is paused, so it would not hear its own end.
  last.socket.terminate();
  await Promise.all([next.home.closed, last.closed]);
  // The last events of a socket come a little after it has ended.
  await new Promise(done => setTimeout(done, 300));
  assert.equal(timers(), before);
});

test("the library answers an upgrade in the same turn, and a frame in the same packet comes after it", async t => {
  const seen: unknown[] = [];
  const port = await library(t, (socket, inTurn) => {
    seen.push(inTurn());
    socket.on("message", data => seen.push(inTurn(), (data as Buffer).toString()));
  });
  const one = dial(t, port);
  await one.open;
  one.socket.write(Buffer.concat([Buffer.from(requestText("GET / HTTP/1.1", ["Host: a", ...upgradeLines])), frame(binary, Buffer.from("first"))]));
  await eventually(() => seen.length === 3, "the frame has come");
  assert.deepEqual(seen, [true, false, "first"]);
  assert.ok(one.got().startsWith("HTTP/1.1 101 "));
});

test("after pause() a socket gives at most what was read already", async t => {
  const size = 1_000;
  let after = 0;
  let paused: WebSocket | null = null;
  const port = await library(t, socket => socket.on("message", data => {
    if (paused) after += (data as Buffer).length;
    else (paused = socket).pause();
  }));
  const one = dial(t, port, requestText("GET / HTTP/1.1", ["Host: a", ...upgradeLines]));
  await eventually(() => one.got().includes("\r\n\r\n"), "it is open");
  const many = Buffer.concat(Array.from({ length: 4_000 }, () => frame(binary, bytesOf(size))));
  one.socket.write(many);
  await eventually(() => paused !== null, "it is paused");
  await new Promise(done => setTimeout(done, 300));
  assert.ok(one.socket.writableLength > 0, "the rest still waits at the sender");
  assert.ok(after > 0 && after <= 65_536, `${after}`);
  // The relay stops reading at 131,072, less one message, so its second limit is not reached.
  assert.ok(relayLimits.waitingService + 65_536 < relayLimits.waitingServiceMost);
  paused!.resume();
  await eventually(() => after === 3_999 * size, "the rest comes after resume()");
});

test("bytes pass both ways, also when the service reads late and the relay pauses the browser", async t => {
  const { port, relay } = await startRelay(t);
  const { home, page, n } = await pair(t, port);
  page.socket.send(bytesOf(33_813, 9));
  await home.until(() => home.items().some(item => item.kind === "data"));
  assert.deepEqual(home.items().find(item => item.kind === "data"), { kind: "data", n, bytes: Buffer.alloc(33_813, 9) });
  home.say({ kind: "data", n, bytes: bytesOf(65_535, 8) });
  await page.until(() => page.heard.length === 2);
  assert.deepEqual(page.heard[1], Buffer.alloc(65_535, 8));
  home.socket.pause();
  for (let i = 0; i < 14; i++) page.socket.send(bytesOf(33_000, i));
  await eventually(() => page.socket.bufferedAmount === 0, "it has left the browser");
  home.socket.resume();
  await home.until(() => home.items().filter(item => item.kind === "data").length === 15);
  assert.deepEqual(home.items().filter(item => item.kind === "data").slice(1).map(item => item.bytes[0]), Array.from({ length: 14 }, (_, i) => i));
  assert.equal(page.socket.readyState, 1);
  home.say({ kind: "close", n, code: 1000 });
  assert.deepEqual(await page.closed, { code: 1000, reason: "" });
  await eventually(() => relay.counts().browsers === 0 && relay.counts().connections === 1, "its connection is gone");
});

test("while the service does not read, the relay stops reading from the browser and loses nothing", async t => {
  const { port, relay } = await startRelay(t);
  const { home, page } = await pair(t, port);
  home.socket.pause();
  let sent = 0;
  const send = (count: number) => { for (let i = 0; i < count; i++) page.socket.send(bytesOf(33_000, sent++)); };
  const second = () => new Promise(done => setTimeout(done, 1_000));
  // Until the network's own buffers are full and the relay holds some.
  do {
    assert.ok(sent < 200, "the relay never had to wait");
    send(4);
    await second();
  } while (relay.counts().waitingBytes < relayLimits.waitingService - 2 * 33_128);
  // With this it would hold more than it may. It is less than the rate lets through at once later.
  send(7);
  await second();
  assert.ok(relay.counts().waitingBytes <= relayLimits.waitingService + 65_536);
  assert.equal(page.socket.readyState, 1);
  home.socket.resume();
  await home.until(() => home.items().filter(item => item.kind === "data").length === sent);
  assert.deepEqual(home.items().filter(item => item.kind === "data").map(item => item.bytes[0]), Array.from({ length: sent }, (_, i) => i));
});

test("too long, a text, or no right frame: the code is the document's and not the library's", async t => {
  const raw = (client: { socket: WebSocket }) => (client.socket as unknown as { _socket: { write(bytes: Uint8Array): void } })._socket;
  const bad: ((client: { socket: WebSocket }, most: number) => void)[] = [
    ({ socket }, most) => socket.send(bytesOf(most + 1)),
    ({ socket }, most) => socket.send(bytesOf(most + 2)),
    ({ socket }) => socket.send(bytesOf(200_000)),
    ({ socket }) => socket.send("text"),
    client => raw(client).write(frame(0xc2, bytesOf(4))),
    client => raw(client).write(frame(0x81, Uint8Array.of(0xff, 0xff))),
    client => raw(client).write(frame(0x83)),
    // Only the head of a frame with one byte too many for the library. Nothing of it is collected.
    (client, most) => raw(client).write(Buffer.from([binary, 0xff, 0, 0, 0, 0, 0, (most + 2) >> 16, ((most + 2) >> 8) & 255, (most + 2) & 255, 0, 0, 0, 0])),
    // Without a mask, as only a server may send.
    client => raw(client).write(Uint8Array.of(binary, 1, 7)),
    // A ping that is longer than any may be.
    client => raw(client).write(frame(ping, bytesOf(126))),
    // More pieces than one message may have.
    client => raw(client).write(Buffer.concat([frame(0x02, bytesOf(1)), ...Array.from({ length: httpLimits.fragments }, () => frame(0x00))]))
  ];
  for (const [i, send] of bad.entries()) {
    const { port, relay } = await startRelay(t);
    const { page, home } = await pair(t, port);
    send(page, relayLimits.fromBrowser);
    assert.deepEqual([i, (await page.closed).code], [i, closeCodes.badMessage]);
    send(home, relayLimits.fromService);
    assert.deepEqual([i, (await home.closed).code], [i, closeCodes.badEnvelope]);
    await eventually(() => relay.counts().connections === 0, "no connection stays");
  }
});

test("a message in as many pieces as allowed arrives whole", async t => {
  const { port } = await startRelay(t);
  const { home, page, n } = await pair(t, port);
  const { _socket: socket } = page.socket as unknown as { _socket: { write(bytes: Uint8Array): void } };
  const { fragments } = httpLimits;
  for (let i = 0; i < fragments; i++) socket.write(frame((i === 0 ? 0x02 : 0) | (i === fragments - 1 ? 0x80 : 0), Uint8Array.of(i)));
  await home.until(() => home.items().some(item => item.kind === "data"));
  assert.deepEqual(home.items().flatMap(item => item.kind === "data" ? [...item.bytes] : []), Array.from({ length: fragments }, (_, i) => i));
  // The same from the service: 5 bytes of the envelope and the rest for the browser.
  const { _socket: other } = home.socket as unknown as { _socket: { write(bytes: Uint8Array): void } };
  const whole = Buffer.concat([encode({ kind: "data", n, bytes: Uint8Array.of(0) }).subarray(0, 5), Buffer.from(Array.from({ length: fragments - 5 }, (_, i) => i))]);
  for (let i = 0; i < fragments; i++) other.write(frame((i === 0 ? 0x02 : 0) | (i === fragments - 1 ? 0x80 : 0), whole.subarray(i, i + 1)));
  await page.until(() => page.heard.length === 2);
  assert.deepEqual(page.heard[1], whole.subarray(5));
});

test("a message in too many parts of the network's stream ends the connection", async t => {
  for (const [side, right] of [["page", closeCodes.badMessage], ["home", closeCodes.badEnvelope]] as const) {
    const { port } = await startRelay(t, {}, { chunks: 4 });
    const client = (await pair(t, port))[side];
    const { _socket: socket } = client.socket as unknown as { _socket: { write(bytes: Uint8Array): void } };
    socket.write(frame(binary, bytesOf(10_000)).subarray(0, 20));
    const drip = setInterval(() => socket.write(Uint8Array.of(7)), 10);
    const { code } = await client.closed;
    clearInterval(drip);
    assert.equal(code, right);
  }
});

test("ten pings and pongs at once are answered or ignored, and one more cuts either side", async t => {
  const { port, relay, log } = await startRelay(t);
  for (const kind of ["ping", "pong"] as const) for (const side of ["home", "page"] as const) {
    const both = await pair(t, port);
    const { socket, closed } = both[side];
    let pongs = 0;
    socket.on("pong", () => pongs++);
    for (let i = 0; i < httpLimits.pingsAtOnce; i++) socket[kind]();
    // What comes after them shows that they were taken.
    if (side === "home") both.home.say({ kind: "data", n: both.n, bytes: Uint8Array.of(2) });
    else socket.send(Uint8Array.of(2));
    if (side === "home") await both.page.until(() => both.page.heard.length === 2);
    else await both.home.until(() => both.home.items().some(item => item.kind === "data"));
    if (kind === "ping") await eventually(() => pongs === httpLimits.pingsAtOnce, "each ping has its pong");
    for (let i = 0; i < 3; i++) socket[kind]();
    assert.equal((await closed).code, 1006, `${kind} ${side}`);
    both.home.socket.terminate();
    await eventually(() => relay.counts().connections === 0, "both are gone");
  }
  await relay.stop();
  assert.ok(log.some(item => item.event === "refused" && item.kind === "tooFast" && item.times === 4));
});

// The relay's WebSockets without its core, with a clock that the test moves.
async function joined(t: TestContext) {
  let now = 0;
  let tooMany = 0;
  const heard: string[] = [];
  const accept = createWebSockets({ limits: httpLimits, steady: () => now, tooManyPings: () => { tooMany++; } });
  const server = createServer();
  const taken: boolean[] = [];
  const open = new Set<Socket>();
  server.on("connection", socket => open.add(socket));
  server.on("upgrade", (req, socket, head) => {
    taken.push(accept(subprotocols.channel, req, socket as Socket, head, { message: bytes => { heard.push(Buffer.from(bytes).toString()); }, closed: () => { heard.push("closed"); } }) !== null);
  });
  t.after(() => {
    for (const socket of open) socket.destroy();
    return new Promise(done => server.close(done));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return { port: (server.address() as AddressInfo).port, heard, taken, tooMany: () => tooMany, move: (ms: number) => { now += ms; } };
}

test("after ten pings each second allows one more, and never more than ten at once", async t => {
  const { port, heard, tooMany, move } = await joined(t);
  const one = dial(t, port, requestText("GET / HTTP/1.1", ["Host: a", ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.channel}`]));
  await eventually(() => one.got().includes("\r\n\r\n"), "it is open");
  let marks = 0;
  const pings = async (count: number) => {
    one.socket.write(Buffer.concat([...Array.from({ length: count }, () => frame(ping)), frame(binary, Buffer.from("mark"))]));
    marks++;
    await eventually(() => heard.length === marks, "all of them were taken");
    assert.equal(heard.at(-1), "mark");
  };
  await pings(10);
  for (let i = 0; i < 3; i++) {
    move(1_000);
    await pings(1);
  }
  move(3_000);
  await pings(3);
  move(3_600_000);
  await pings(10);
  move(999);
  one.socket.write(frame(ping));
  await eventually(() => tooMany() === 1, "one too early");
  await one.ended;
  assert.equal(heard.at(-1), "closed");
});

test("eleven pings in one packet, unread, end the connection without a code", async t => {
  const { port, heard, tooMany } = await joined(t);
  const one = dial(t, port, requestText("GET / HTTP/1.1", ["Host: a", ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.channel}`]));
  await eventually(() => one.got().includes("\r\n\r\n"), "it is open");
  const before = one.got().length;
  one.socket.pause();
  one.socket.write(Buffer.concat(Array.from({ length: 11 }, () => frame(ping))));
  await eventually(() => tooMany() === 1, "it is counted once");
  one.socket.resume();
  // Ten empty pongs of two bytes, and no close frame.
  assert.equal((await one.ended).text.slice(before), "\x8a\0".repeat(10));
  assert.deepEqual(heard, ["closed"]);
});

test("an upgrade that the library refuses gets no answer from it", async t => {
  const { port, taken } = await joined(t);
  const names = `Sec-WebSocket-Protocol: ${subprotocols.channel}`;
  for (const lines of [[...upgradeLines, `${names}, a, a`], [...upgradeLines, `${names},`], [...upgradeLines.slice(0, 3), names], [...upgradeLines.slice(0, 2), upgradeLines[3]!, names]]) {
    assert.equal((await dial(t, port, requestText("GET / HTTP/1.1", ["Host: a", ...lines])).ended).text, "");
  }
  assert.deepEqual(taken, [false, false, false, false]);
});

test("the enrolment comes in over HTTP, and a browser may send its names in several lines", async t => {
  const { port } = await startRelay(t);
  const [knock, secret] = [made("knock lines"), made("enrolment")];
  const home = await service(t, port, entry(knock), entry(secret, "enrol"));
  await arrive(() => browser(t, port, knock));
  for (const [first, own] of [[subprotocols.channel, knock], [subprotocols.enrol, secret]] as const) {
    const [, room, text] = offerOf(own);
    const one = dial(t, port, requestText("GET / HTTP/1.1", [`Host: ${name}`, ...upgradeLines, `Origin: ${pageOrigin}`, ...[first, room!, text!].map(part => `Sec-WebSocket-Protocol: ${part}`)]));
    await eventually(() => one.got().includes("\r\n\r\n"), "an answer");
    assert.ok(one.got().startsWith("HTTP/1.1 101 ") && one.got().includes(`\r\nSec-WebSocket-Protocol: ${first}\r\n`), first);
  }
  await home.until(() => home.opened().length === 3);
  assert.deepEqual(home.opened().map(item => item.kind === "open" && Buffer.from(item.digest).toString("hex")), [knock, knock, secret].map(own => Buffer.from(entry(own).digest).toString("hex")));
});

test("a browser that goes on after its end is cut: by its messages and by its pings", async t => {
  const { port, relay } = await startRelay(t);
  for (const send of [(socket: { write(bytes: Uint8Array): void }) => socket.write(frame(binary, bytesOf(1_000))), (socket: { write(bytes: Uint8Array): void }) => socket.write(frame(ping))]) {
    const knock = made("knock goes on");
    const home = await service(t, port, entry(knock));
    // A client that never answers a close and never leaves.
    let stubborn = dial(t, port);
    await arrive(async () => {
      stubborn = dial(t, port, requestText("GET / HTTP/1.1", [`Host: ${name}`, ...upgradeLines, `Origin: ${pageOrigin}`, `Sec-WebSocket-Protocol: ${offerOf(knock).join(", ")}`]));
      await eventually(() => stubborn.got().includes("\r\n\r\n"), "an answer");
      return { status: Number(stubborn.got().split(" ")[1]) };
    });
    stubborn.socket.removeAllListeners("end");
    const n = await home.admit(home.opened().length || 1);
    const before = stubborn.got().length;
    home.say({ kind: "close", n, code: 1000 });
    await eventually(() => stubborn.got().length > before, "the close has come");
    const started = performance.now();
    const drip = setInterval(() => { for (let i = 0; i < 10 && stubborn.socket.writable; i++) send(stubborn.socket); }, 5);
    await stubborn.ended;
    clearInterval(drip);
    assert.ok(performance.now() - started < 4_000);
    home.socket.close();
    assert.equal((await home.closed).code, 1005);
    await eventually(() => relay.counts().connections === 0, "all are gone");
  }
});

test("whoever says goodbye and stays is cut, and its place is free then", async t => {
  const { port, relay } = await startRelay(t);
  const home = dial(t, port, requestText("GET / HTTP/1.1", [`Host: ${name}`, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${await claimFor(t, port)}`]));
  home.socket.removeAllListeners("end");
  await eventually(() => home.got().includes("\r\n\r\n"), "it is open");
  home.socket.write(frame(0x88, Uint8Array.of(3, 232)));
  const started = performance.now();
  await eventually(() => relay.counts().connections === 0, "the relay has cut it");
  const ms = performance.now() - started;
  assert.ok(ms >= relayLimits.closeMs - 100 && ms < relayLimits.closeMs + 3_000, `${ms}`);
  assert.equal(relay.counts().rooms, 0);
});

test("a first frame in the packet of the upgrade reaches the core", async t => {
  const { port, relay } = await startRelay(t);
  const one = dial(t, port);
  await one.open;
  const text = requestText("GET / HTTP/1.1", [`Host: ${name}`, ...upgradeLines, `Sec-WebSocket-Protocol: ${subprotocols.room}`, `${claimHeader}: ${await claimFor(t, port)}`]);
  const knock = made("knock early");
  one.socket.write(Buffer.concat([Buffer.from(text), frame(binary, encode({ kind: "knocks", entries: [entry(knock)] }))]));
  await eventually(() => relay.counts().rooms === 1, "it has the room");
  assert.equal((await browser(t, port, knock)).status, 101);
});
