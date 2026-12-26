// #48, step 5. The service's side against real sockets: the real relay of this repository, a
// browser with the page's own end of the channel, false relays that answer as a test says, and
// TLS. Loopback and free ports only. The clock of the service is moved by hand.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Server, type Socket } from "node:net";
import tls, { createServer as createTlsServer, type SecureContextOptions } from "node:tls";
import { createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { test, type TestContext } from "node:test";
import { generate } from "selfsigned";
import { WebSocket, WebSocketServer } from "ws";
import { challengeWaitMs, claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import type { Ending } from "../dashboard/src/live/contracts/ends.js";
import { openBrowserEnd, openEnrolEnd, type EnrolEnd } from "../dashboard/src/live/remote/channel.js";
import type { Bytes } from "../dashboard/src/live/remote/seal.js";
import { createRemote, type RemoteEvent, type RemoteOptions, type RemoteSeams } from "../src/dashboard/remote/index.js";
import type { EnrolLine } from "../src/dashboard/remote/enrol.js";
import { dialRelay, linkBounds, readAddress, type Carrier, type Dialled } from "../src/dashboard/remote/link.js";
import { createRelay } from "../relay/src/server.js";
import { encode, readFromService, relayLimits, type FromRelay, type FromService } from "../relay/src/wire.js";
import { twoClocks } from "./ar11-ends-kit.js";
import { eventually, pageFolder, startRelay } from "./ar11-relay-app-kit.js";
import { claimOf, made } from "./ar11-relay-kit.js";
import { place } from "./ar4-host-support.js";
import { cleanupChild } from "./helpers.js";
import { assemble, type AssemblyOptions } from "../src/dashboard/assembly.js";
import type { RelayDoor } from "../src/dashboard/host/access.js";
import { exchangeKey, openPage, owner, person, publicOf, room, serviceSeed, type Browser, type Link, type Owner } from "./ar11-link-kit.js";
import { plainDoor } from "./ar11-remote-plain.js";

const second = 1_000;
const relayName = "localhost";
const plainRelay = (t: TestContext) => startRelay(t, { name: relayName, rooms: [room.workspace], plain: true });

// The service of the product with a clock of its own. Its sockets are real.
function serve(t: TestContext, port: number, more: Partial<RemoteOptions> = {}, seams: RemoteSeams = {}) {
  const time = twoClocks();
  time.pass(second);
  const log: RemoteEvent[] = [], owners: Owner[] = [];
  const remote = createRemote({
    relay: `ws://${relayName}:443`, roomKey: room.seed, serviceKey: serviceSeed, knocks: [person("phone").entry, person("laptop").entry],
    clocks: time.clocks, timers: time.timers, log: event => { log.push(event); },
    arrived(line, arrival) { const it = owner(line, arrival); owners.push(it); return it.page; }, ...more
  }, { port, random: () => 0, ...seams });
  t.after(async () => {
    const stopped = remote.stop();
    time.pass(5 * second);
    await stopped;
    assert.equal(time.pending, 0, "no timer is left");
  });
  return { remote, time, log, owners, online: () => eventually(() => remote.state === "connected", `connected, not ${remote.state} ${JSON.stringify(log)}`) };
}

// A page of the product, over a WebSocket of `ws` in place of the browser's. With a shared key it is one
// that is being enrolled.
async function visit(t: TestContext, port: number, who: Browser, key = who.key, relayName = "localhost") {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`, [who.psk ? subprotocols.enrol : subprotocols.channel, room.workspace, who.knock.toString("base64url")],
    { headers: { Host: relayName, Origin: `http://${relayName}` }, perMessageDeflate: false });
  t.after(() => socket.terminate());
  const texts: string[] = [];
  const at = { status: 0, open: false, ending: null as Ending | null, code: 0 };
  let end: EnrolEnd | null = null;
  socket.on("error", () => {});
  socket.on("unexpected-response", (_, answer) => { at.status = answer.statusCode!; socket.terminate(); });
  const key8 = Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), key.export({ format: "der", type: "pkcs8" }).subarray(-32)]);
  const privateKey = await crypto.subtle.importKey("pkcs8", key8, { name: "X25519" }, false, ["deriveBits"]);
  const bytes = (data: Uint8Array) => Uint8Array.from(data) as Bytes;
  socket.on("open", () => {
    at.status = 101;
    const options = {
      keys: { privateKey, publicKey: bytes(publicOf(key)) }, servicePublic: bytes(publicOf(exchangeKey(serviceSeed))),
      workspace: bytes(Buffer.from(room.workspace, "base64url")), extensions: socket.extensions,
      clocks: { wall: () => Date.now(), steady: () => performance.now() }, timers: { set: (run: () => void, ms: number) => setTimeout(run, ms).unref(), clear: (handle: unknown) => clearTimeout(handle as NodeJS.Timeout) },
      socket: { send: (data: Bytes) => socket.send(data), close: () => socket.close() },
      onOpen: () => { at.open = true; }, onText: (text: string) => { texts.push(text); }, onEnd: (ending: Ending) => { at.ending = ending; }
    };
    end = who.psk ? openEnrolEnd({ ...options, psk: bytes(who.psk) }) : openBrowserEnd(options);
  });
  socket.on("message", (data: Buffer, isBinary) => end!.receive(isBinary ? bytes(data).buffer : data.toString()));
  // The browser's end opens frames in later turns, and closed() drops those it has not opened
  // yet, a goodbye too. What arrived before the close gets a second here. Whoever joins that end
  // to a socket (step 6) has to settle this for the page.
  socket.on("close", code => { at.code = code; setTimeout(() => end?.closed(), second).unref(); });
  return {
    socket, texts, at, say: (text: string) => end!.say(text),
    ready: () => eventually(() => at.open, `the page is open: ${JSON.stringify(at)}`),
    over: () => eventually(() => at.ending !== null || (!end && socket.readyState === WebSocket.CLOSED), "the page is over")
  };
}

test("a browser reaches the service through the real relay, texts of a megabyte pass, and a stop says goodbye", async t => {
  const { relay, port } = await plainRelay(t);
  const service = serve(t, port);
  service.remote.start();
  await service.online();
  const page = await visit(t, port, person("phone"));
  await page.ready();
  const [it] = service.owners;
  it!.line.firstView(() => it!.line.send(JSON.stringify("v".repeat(1_000_000))));
  await eventually(() => page.texts.length === 1, "the view");
  assert.equal(page.texts[0]!.length, 1_000_002);
  page.say('{"type":"resync"}');
  await eventually(() => it!.heard.includes('{"type":"resync"}'), "the text");
  // One connection of the service, and the place of the page.
  assert.equal(relay.counts().webSockets, 2);
  const stopped = service.remote.stop();
  await page.over();
  assert.deepEqual(page.at.ending, { by: "bye", reason: "shutdown" });
  await stopped;
  assert.equal(it!.closes, 1);
  await eventually(() => relay.counts().webSockets === 0, "nothing is left at the relay");
});

test("with the knock of another browser a right key gets nothing, and a removed browser hears why", async t => {
  const { port } = await plainRelay(t);
  const service = serve(t, port);
  service.remote.start();
  await service.online();
  const wrong = await visit(t, port, person("phone"), person("laptop").key);
  await wrong.over();
  assert.deepEqual([wrong.at.open, wrong.texts, service.owners.length], [false, [], 0]);

  const [phone, laptop] = [await visit(t, port, person("phone")), await visit(t, port, person("laptop"))];
  await phone.ready();
  await laptop.ready();
  service.remote.knocks([person("laptop").entry]);
  await phone.over();
  assert.deepEqual(phone.at.ending, { by: "bye", reason: "removed" });
  await eventually(() => phone.at.code !== 0, "closed");
  // By the service's own close, which leaves a goodbye 30 seconds, and not by the list.
  assert.equal(phone.at.code, 1000);
  // Its knock is worth nothing any more. The other page never noticed.
  for (let tries = 0; ; tries++) {
    const again = await visit(t, port, person("phone"));
    await eventually(() => again.at.status !== 0, "an answer");
    if (again.at.status === 403) break;
    assert.ok(tries < 20);
  }
  service.owners.find(it => it.arrival.browser === "laptop")!.line.send("hello");
  await eventually(() => laptop.texts.includes("hello"), "the other page");
  service.remote.knocks([person("laptop").entry, person("phone").entry]);
  await eventually(() => service.remote.state === "connected", "still there");
  let back = await visit(t, port, person("phone"));
  await eventually(() => back.at.status !== 0, "an answer");
  for (let i = 0; back.at.status === 403 && i < 20; i++) { back = await visit(t, port, person("phone")); await eventually(() => back.at.status !== 0, "an answer"); }
  await back.ready();
});

test("an enrolment through the real relay: one place, a new connection of the same browser takes it, and the knock goes with the list", async t => {
  const { port } = await plainRelay(t);
  const who: Browser = { ...person("new phone"), psk: made("shared key of the link") }, known = [person("phone").entry, person("laptop").entry];
  const lines: EnrolLine[] = [], heard: string[] = [], psks: Uint8Array[] = [];
  let closes = 0;
  const service = serve(t, port, { knocks: [...known, { purpose: "enrol", digest: who.digest }], enrolments: {
    meet() {
      const psk = Uint8Array.from(who.psk!);
      psks.push(psk);
      return { psk, enrolling(line) {
        lines.push(line);
        line.send("ready");
        return { early: () => true, onText: text => { heard.push(text); }, closed: () => { closes++; } };
      } };
    },
    stop() {}
  } });
  service.remote.start();
  await service.online();
  const first = await visit(t, port, who);
  await first.ready();
  first.say("key");
  await eventually(() => heard.includes("key") && first.texts.includes("ready"), "both ways");
  // The relay admits one enrolment in a room. The second is let in, so the first was closed before it.
  const again = await visit(t, port, who);
  await again.ready();
  await first.over();
  await eventually(() => again.texts.includes("ready") && first.at.code !== 0, "the second is there and the first closed");
  assert.deepEqual([first.at.code, first.at.ending, closes, lines.length], [1000, { by: "closed" }, 1, 2]);
  assert.ok(psks.every(psk => psk.every(byte => byte === 0)));
  // Somebody with the knock and another shared key gets nothing, and an enrolled browser comes in beside it.
  const guess = await visit(t, port, { ...who, psk: made("a guess") });
  await guess.over();
  const phone = await visit(t, port, person("phone"));
  await phone.ready();
  assert.deepEqual([guess.at.open, guess.texts, again.at.ending], [false, [], null]);
  // The last word arrives, and after the list the knock is unknown to the relay.
  lines[1]!.send("last");
  lines[1]!.finish();
  await again.over();
  assert.deepEqual([again.texts, again.at.code], [["ready", "last"], 1000]);
  service.remote.knocks(known);
  for (let tries = 0; ; tries++) {
    const late = await visit(t, port, who);
    await eventually(() => late.at.status !== 0, "an answer");
    if (late.at.status === 403) break;
    assert.ok(tries < 20);
  }
  assert.equal(phone.at.ending, null);
});

test("one browser that sends rubbish as fast as the relay lets it does not end the link for the others", async t => {
  const { port } = await plainRelay(t);
  // The clock of the service is moved by hand, so that all of it falls into one stretch of 10 seconds.
  const service = serve(t, port);
  service.remote.start();
  await service.online();
  const other = await visit(t, port, person("laptop"));
  await other.ready();
  let sent = 0;
  // Eight at once and then one a second, which is all that the relay takes from one knock.
  while (sent < 1_400) {
    const page = await visit(t, port, person("phone"));
    await eventually(() => page.at.status !== 0, "an answer");
    if (page.at.status !== 101) { await new Promise(done => setTimeout(done, 100)); continue; }
    await page.ready();
    for (let i = 0; i < 2 * relayLimits.messagesPerSecond; i++) page.socket.send(Uint8Array.of(1));
    sent += 2 * relayLimits.messagesPerSecond;
    await eventually(() => page.socket.readyState === WebSocket.CLOSED, "closed");
    // The service takes one more a second too, after eight.
    if (sent >= 960) service.time.pass(second);
  }
  assert.equal(service.remote.state, "connected");
  assert.ok(!service.log.some(item => item.event === "lost"));
  service.owners.find(it => it.arrival.browser === "laptop")!.line.send("still here");
  await eventually(() => other.texts.includes("still here"), "the other browser");
});

test("a fifth page is told tabs through the relay, and the four stay", async t => {
  const { port } = await plainRelay(t);
  const service = serve(t, port);
  service.remote.start();
  await service.online();
  const pages = [];
  for (let i = 0; i < relayLimits.admitted; i++) { pages.push(await visit(t, port, person("phone"))); await pages.at(-1)!.ready(); }
  const fifth = await visit(t, port, person("phone"));
  await fifth.over();
  assert.deepEqual(fifth.at.ending, { by: "bye", reason: "tabs" });
  assert.deepEqual(pages.map(page => page.at.ending), [null, null, null, null]);
  // The first one no longer answers. After 30 silent seconds it gives way.
  pages[0]!.socket.pause();
  service.time.pass(30 * second + 1);
  const next = await visit(t, port, person("phone"));
  await next.ready();
  assert.deepEqual([service.owners[0]!.closes, next.at.ending], [1, null]);
});

test("the service is back after a restart of the relay, and its pages connect again", async t => {
  const first = await plainRelay(t);
  const service = serve(t, first.port);
  service.remote.start();
  await service.online();
  const page = await visit(t, first.port, person("phone"));
  await page.ready();
  await first.relay.stop();
  await eventually(() => service.remote.state === "waiting", "the loss");
  assert.equal(service.owners[0]!.closes, 1);
  // Nobody is there yet.
  service.time.pass(second);
  await eventually(() => service.log.some(item => item.event === "notConnected"), "a try that failed");
  const relay = createRelay({ name: relayName, rooms: [room.workspace], page: { folder: pageFolder(t) }, behindProxy: false, log() {}, plain: true });
  t.after(() => relay.stop());
  await relay.listen(first.port, "127.0.0.1");
  service.time.pass(2 * second);
  await service.online();
  const again = await visit(t, first.port, person("phone"));
  await again.ready();
});

test("two services for one room: the newer one takes it, the older one waits and takes only an empty room", async t => {
  const { relay, port } = await plainRelay(t);
  // What the relay has answered to each claim of the older one, once that one has dealt with it.
  const answers: (number | null)[] = [];
  const older = serve(t, port, {}, {
    dial: (claim, tell) => dialRelay(readAddress(`ws://${relayName}:443`), older.time, { port })(claim, {
      ...tell,
      opened: carrier => { tell.opened(carrier); answers.push(101); },
      refused: (step, status) => { tell.refused(step, status); answers.push(status); }
    })
  });
  const newer = serve(t, port);
  older.remote.start();
  await older.online();
  newer.remote.start();
  await newer.online();
  await eventually(() => older.remote.state === "replaced", "the older one gives way");
  assert.ok(older.log.some(item => item.event === "replaced"));
  // The room is taken, so its claim gets 409, and the holder is not disturbed.
  older.time.pass(5 * 60 * second);
  await eventually(() => answers.length === 2, "the relay has answered");
  assert.deepEqual(answers, [101, 409]);
  assert.deepEqual([older.remote.state, newer.remote.state], ["replaced", "connected"]);
  const stopped = newer.remote.stop();
  newer.time.pass(3 * second);
  await stopped;
  await eventually(() => relay.counts().webSockets === 0, "the relay knows that the room is empty");
  older.time.pass(9 * 60 * second);
  assert.equal(older.remote.state, "replaced");
  older.time.pass(60 * second);
  await older.online();
  assert.deepEqual(answers, [101, 409, 101]);
});

test("the assembled service with the option connects, serves a remote page at the door of its host and says goodbye when it stops", async t => {
  // The relay's name has the port, so the port is chosen first.
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  await new Promise(done => probe.close(done));
  const name = `localhost:${port}`;
  const relay = createRelay({ name, rooms: [room.workspace], page: { folder: pageFolder(t) }, behindProxy: false, log() {}, plain: true });
  t.after(() => relay.stop());
  await relay.listen(port, "127.0.0.1");

  const { assets, stateDirectory } = place(t);
  let door!: RelayDoor;
  let closes = 0;
  const base = { assets, stateDirectory, name: "Studio", machine: { name: "Studio desk", platform: "macOS" } } as const;
  const remote: NonNullable<AssemblyOptions["remote"]> = {
    relay: `ws://${name}`, roomKey: room.seed, serviceKey: serviceSeed, knocks: [person("phone").entry],
    takesDoor(take) { door = take({ mayAct: () => false, ...plainDoor }); },
    arrived(line, { browser }) {
      const session = door.begin({ id: browser, expires: Date.now() + 3_600_000 });
      const connection = session && door.open({ get waiting() { return line.waiting; }, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() }, session);
      if (!connection) return null;
      line.firstView(connection.start);
      return { early: () => true, onText: text => connection.receive(text), closed() { closes++; connection.closed(); } };
    }
  };
  // A list that cannot be used ends the start, and gives everything back.
  await assert.rejects(assemble({ ...base, remote: { ...remote, knocks: [person("phone").entry, person("phone").entry] } }), TypeError);
  await assert.rejects(assemble({ ...base, remote: { ...remote, takesDoor() { throw Error("no door"); } } }), /no door/);
  const app = await assemble({ ...base, remote });
  t.after(() => app.stop());
  assert.deepEqual(Object.keys(app.remote!).sort(), ["knocks", "state"]);
  await eventually(() => app.remote!.state() === "connected", "connected");
  const page = await visit(t, port, person("phone"), undefined, name);
  await page.ready();
  await eventually(() => page.texts.length > 0, "the view");
  assert.equal(JSON.parse(page.texts[0]!).type, "snapshot");
  assert.equal(JSON.parse(page.texts[0]!).view.name, "Studio");
  await app.stop();
  await page.over();
  assert.deepEqual([page.at.ending, closes, app.remote!.state()], [{ by: "bye", reason: "shutdown" }, 1, "off"]);
  await eventually(() => relay.counts().webSockets === 0, "nothing is left");
  // Without the option there is nothing to ask.
  const plain = await assemble(base);
  assert.equal(plain.remote, null);
  await plain.stop();
});

test("a room that the relay does not know is refused, and the service waits a minute", async t => {
  const { port } = await startRelay(t, { name: relayName, plain: true });
  const service = serve(t, port);
  service.remote.start();
  await eventually(() => service.remote.state === "refused", "403");
  assert.deepEqual(service.log, [{ event: "roomRefused" }]);
});

// ---- A relay that is none. Each connection is answered as the test says.
type Answer = (socket: Socket, head: string) => void;
async function falseRelay(t: TestContext, answers: { challenge?: Answer; claim?: Answer }) {
  const heads: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    let head = "";
    const read = (data: Buffer) => {
      head += data.toString("latin1");
      if (!head.includes("\r\n\r\n")) return;
      socket.off("data", read);
      heads.push(head);
      (head.startsWith("GET /challenge ") ? answers.challenge ?? goodChallenge : answers.claim)?.(socket, head);
    };
    socket.on("data", read);
  });
  const port = await listen(t, server, sockets);
  return { port, heads, sockets };
}
async function listen(t: TestContext, server: Server, sockets: Set<Socket>) {
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as { port: number }).port;
}
const challenge = Buffer.alloc(56, 7);
const say = (status: string, lines: string[] = [], body: Uint8Array = Buffer.alloc(0)): Answer => socket => {
  socket.write([`HTTP/1.1 ${status}`, ...lines, "", ""].join("\r\n"), "latin1");
  if (body.length) socket.write(body);
};
const goodChallenge = say("200 OK", ["Content-Type: application/octet-stream", "Content-Length: 56"], challenge);

// One try to connect, with everything that it tells.
function dial(t: TestContext, port: number, ca?: string, address = `ws://${relayName}:443`) {
  const time = twoClocks();
  const told: unknown[] = [];
  let claims = 0;
  let carrier: Carrier | null = null;
  const tell: Dialled = {
    opened(given) { carrier = given; told.push("opened"); }, refused(step, status) { told.push([step, status]); },
    message(bytes) { told.push(bytes === null ? "text" : bytes.length); }, closed(code) { told.push(["closed", code]); }
  };
  const giveUp = dialRelay(readAddress(address), time, { host: "127.0.0.1", port, ...ca && { ca } })(given => { claims++; return claimOf(room, given, { name: relayName }); }, tell);
  t.after(giveUp);
  return { time, told, giveUp, get claims() { return claims; }, get carrier() { return carrier!; }, done: (count = 1) => eventually(() => told.length >= count, `told, not ${JSON.stringify(told)}`) };
}

test("the request for a challenge has exactly the lines of the document, and the claim says no more than it must", async t => {
  const { port, heads } = await falseRelay(t, { claim: say("403 Forbidden", ["Content-Length: 0"]) });
  const go = dial(t, port);
  await go.done();
  assert.equal(heads[0], `GET /challenge HTTP/1.1\r\nHost: ${relayName}\r\nAccept-Encoding: identity\r\n\r\n`);
  const [first, ...lines] = heads[1]!.trimEnd().split("\r\n");
  assert.equal(first, "GET / HTTP/1.1");
  assert.deepEqual(lines.map(line => line.split(":")[0]!.toLowerCase()).sort(),
    ["connection", "host", "sec-websocket-key", "sec-websocket-protocol", "sec-websocket-version", "upgrade", claimHeader].sort());
  assert.ok(lines.includes(`Host: ${relayName}`) && lines.some(line => /^sec-websocket-protocol: agentrelay\.room\.1$/i.test(line)));
  assert.deepEqual([go.told, go.time.pending], [[["claim", 403]], 0]);
});

test("a challenge that is not exactly right is not signed", async t => {
  const elsewhere = await falseRelay(t, {});
  const length = (size: number, extra: string[] = []) => say("200 OK", [`Content-Length: ${size}`, ...extra], Buffer.alloc(size, 7));
  const cases: [string, Answer, number | null][] = [
    ["204", say("204 No Content"), 204],
    ["a redirect to a good answer", say("301 Moved Permanently", [`Location: http://127.0.0.1:${elsewhere.port}/challenge`, "Content-Length: 0"]), 301],
    ["401", say("401 Unauthorized", ["Content-Length: 56"], challenge), 401], ["500", say("500 Error", ["Content-Length: 56"], challenge), 500],
    ["503", say("503 Service Unavailable", ["Content-Length: 0"]), 503], ["408", say("408 Request Timeout", ["Content-Length: 0"]), 408],
    ["gzip", length(56, ["Content-Encoding: gzip"]), 200], ["identity", length(56, ["Content-Encoding: identity"]), 200],
    ["nothing", length(0), 200], ["55 bytes", length(55), 200], ["57 bytes", length(57), 200],
    ["a body that breaks off", socket => { say("200 OK", ["Content-Length: 57"], challenge)(socket, ""); socket.end(); }, 200],
    ["a body that breaks off in pieces", socket => { say("200 OK", ["Transfer-Encoding: chunked"])(socket, ""); socket.write("38\r\n"); socket.write(challenge); socket.end("\r\n"); }, 200],
    ["no answer", socket => { socket.end(); }, null], ["no HTTP", socket => { socket.end("hello\r\n\r\n"); }, null],
    ["another protocol", say("101 Switching Protocols", ["Upgrade: x", "Connection: Upgrade"]), null]
  ];
  for (const [what, answer, status] of cases) {
    const { port, heads } = await falseRelay(t, { challenge: answer });
    const go = dial(t, port);
    await go.done();
    assert.deepEqual([go.told, go.claims, heads.length, go.time.pending], [[["challenge", status]], 0, 1, 0], what);
  }
  assert.equal(elsewhere.heads.length, 0);
  // In pieces, but whole.
  const { port } = await falseRelay(t, { challenge: say("200 OK", ["Transfer-Encoding: chunked"], Buffer.concat([Buffer.from("38\r\n"), challenge, Buffer.from("\r\n0\r\n\r\n")])), claim: say("503 No", ["Content-Length: 0"]) });
  const go = dial(t, port);
  await go.done();
  assert.deepEqual([go.told, go.claims], [[["claim", 503]], 1]);
});

test("a challenge has 5 seconds from the start to its last byte, and reading stops at the 57th", async t => {
  // One that never begins, one that never ends, and nobody who takes the connection.
  for (const answer of [() => {}, say("200 OK", ["Content-Length: 56"], challenge.subarray(1))] satisfies Answer[]) {
    const { port, heads, sockets } = await falseRelay(t, { challenge: answer });
    const go = dial(t, port);
    await eventually(() => heads.length === 1, "asked");
    await new Promise(done => setTimeout(done, 20));
    go.time.pass(challengeWaitMs);
    assert.deepEqual(go.told, []);
    go.time.pass(1);
    assert.deepEqual([go.told.length, go.claims, go.time.pending], [1, 0, 0]);
    await eventually(() => [...sockets].every(socket => socket.destroyed || socket.readableEnded || socket.closed), "the connection is gone");
  }
  // The last byte comes when the clock is past it, before the timer has run.
  let last: Socket | null = null;
  const late = await falseRelay(t, { challenge: (socket, head) => { say("200 OK", ["Content-Length: 56"], challenge.subarray(1))(socket, head); last = socket; } });
  const go = dial(t, late.port);
  await eventually(() => last !== null, "asked");
  await new Promise(done => setTimeout(done, 20));
  go.time.set([0, challengeWaitMs + 1]);
  last!.write(Buffer.alloc(1));
  await go.done();
  assert.deepEqual([go.told, go.claims], [[["challenge", 200]], 0]);

  // A body without an end. It is not read on.
  let written = 0;
  const flood = await falseRelay(t, { challenge: socket => {
    say("200 OK", ["Content-Length: 1000000000"])(socket, "");
    const more = () => { while (!socket.destroyed && socket.write(Buffer.alloc(16_384))) if ((written += 16_384) > 50_000_000) return; };
    socket.on("drain", more);
    more();
  } });
  const other = dial(t, flood.port);
  await other.done();
  assert.equal(other.claims, 0);
  assert.ok(written < 50_000_000);
});

test("every answer to a claim is told with its status, a redirect is not followed, and silence has 10 seconds", async t => {
  const elsewhere = await falseRelay(t, {});
  for (const status of [400, 401, 403, 404, 408, 409, 421, 429, 502, 503]) {
    const { port } = await falseRelay(t, { claim: say(`${status} No`, ["Content-Length: 0"]) });
    const go = dial(t, port);
    await go.done();
    assert.deepEqual([go.told, go.time.pending], [[["claim", status]], 0]);
  }
  for (const status of [301, 302, 307, 308]) {
    const { port, heads } = await falseRelay(t, { claim: say(`${status} Elsewhere`, [`Location: ws://127.0.0.1:${elsewhere.port}/`, "Content-Length: 0"]) });
    const go = dial(t, port);
    await go.done();
    assert.deepEqual([go.told, heads.length], [[["claim", status]], 2]);
  }
  assert.equal(elsewhere.heads.length, 0);
  // The end without an answer, a 200, and an upgrade that is none.
  const others: [Answer, number | null][] = [[socket => { socket.end(); }, null], [say("200 OK", ["Content-Length: 0"]), 200],
    [say("101 Switching Protocols", ["Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Accept: wrong"]), null]];
  for (const [answer, status] of others) {
    const { port } = await falseRelay(t, { claim: answer });
    const go = dial(t, port);
    await go.done();
    assert.deepEqual(go.told, [["claim", status]]);
  }
  // 8 KiB of header lines are the most, in both answers.
  const lines = (size: number) => [`X-Long: ${"a".repeat(size)}`, "Content-Length: 0"];
  for (const [size, status] of [[7_000, 503], [9_000, null]] as const) {
    for (const step of ["challenge", "claim"] as const) {
      const { port } = await falseRelay(t, { [step]: say("503 No", lines(size)) });
      const go = dial(t, port);
      await go.done();
      assert.deepEqual(go.told, [[step, status]]);
    }
  }
  const { port, heads } = await falseRelay(t, { claim: () => {} });
  const go = dial(t, port);
  await eventually(() => heads.length === 2, "claimed");
  go.time.pass(linkBounds.claimMs - 1);
  assert.deepEqual(go.told, []);
  go.time.pass(1);
  assert.deepEqual([go.told, go.time.pending], [[["claim", null]], 0]);
});

test("a try that is given up tells nothing more and leaves no connection", async t => {
  for (const at of [1, 2]) {
    const { port, heads, sockets } = await falseRelay(t, { ...at === 1 && { challenge: () => {} }, claim: () => {} });
    const go = dial(t, port);
    await eventually(() => heads.length === at, "asked");
    go.giveUp();
    await eventually(() => [...sockets].every(socket => socket.destroyed || socket.readableEnded || socket.closed), "gone");
    go.time.pass(60 * second);
    assert.deepEqual([go.told, go.time.pending], [[], 0]);
  }
});

// The right answer to an upgrade, and then whatever the test writes.
const accepts = (lines: string[] = [], then?: (socket: Socket) => void): Answer => (socket, head) => {
  const key = /^sec-websocket-key: (.*)$/im.exec(head)![1]!.trim();
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  say("101 Switching Protocols", ["Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${accept}`, ...lines])(socket, head);
  then?.(socket);
};
const protocol = "Sec-WebSocket-Protocol: agentrelay.room.1";
function wsFrame(opcode: number, body: Uint8Array, last = true, first = true) {
  const head = body.length < 126 ? Buffer.of(0, body.length) : Buffer.of(0, body.length < 65_536 ? 126 : 127, ...(body.length < 65_536 ? [body.length >> 8, body.length & 255] : [0, 0, 0, 0, body.length >>> 24, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]));
  head[0] = (last ? 0x80 : 0) | (first ? opcode : 0);
  return Buffer.concat([head, body]);
}

test("the WebSocket has the room's name, no extension, and messages of 33,818 bytes at most", async t => {
  for (const lines of [[], [protocol, "Sec-WebSocket-Extensions: permessage-deflate"], ["Sec-WebSocket-Protocol: agentrelay.channel.1"]]) {
    const { port } = await falseRelay(t, { claim: accepts(lines) });
    const go = dial(t, port);
    await go.done();
    assert.deepEqual(go.told, [["claim", null]], lines.join());
  }
  assert.equal(relayLimits.toService, 33_818);
  const cases: [string, Buffer[], unknown[]][] = [
    ["at the limit", [wsFrame(2, Buffer.alloc(33_818))], [33_818]],
    ["one above", [wsFrame(2, Buffer.alloc(33_819))], [["closed", 1006]]],
    ["a text", [wsFrame(1, Buffer.from("a"))], ["text"]],
    ["64 pieces", Array.from({ length: 64 }, (_, i) => wsFrame(2, Buffer.of(1), i === 63, i === 0)), [64]],
    ["65 pieces", Array.from({ length: 65 }, (_, i) => wsFrame(2, Buffer.of(1), i === 64, i === 0)), [["closed", 1006]]]
  ];
  for (const [what, frames, told] of cases) {
    const { port } = await falseRelay(t, { claim: accepts([protocol], socket => { socket.write(Buffer.concat(frames)); }) });
    const go = dial(t, port);
    await go.done(2);
    assert.deepEqual(go.told, ["opened", ...told], what);
    go.carrier.cut();
  }
});

test("a relay that does not read is let go after 60 seconds in which nothing leaves", async t => {
  const relay = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const opened: WebSocket[] = [];
  const { port } = await falseRelay(t, { claim: (socket, head) => {
    const lines = head.split("\r\n").slice(1).filter(Boolean).map(line => line.split(": ") as [string, string]);
    const headers = Object.fromEntries(lines.map(([name, value]) => [name.toLowerCase(), value]));
    relay.handleUpgrade({ headers, method: "GET", url: "/" } as unknown as IncomingMessage, socket, Buffer.alloc(0), far => { opened.push(far); });
  } });
  const people = Array.from({ length: 8 }, (_, i) => person(`p${i}`));
  // What the link hears from its real socket, and when by the clock of the test. The system may still take
  // bytes when that clock moves already, and each message that leaves starts the 60 seconds anew.
  const at = { left: 0, leftAt: 0, given: 0, heard: 0 };
  const steady = () => service.time.clocks.steady();
  const service = serve(t, port, { knocks: people.map(who => who.entry) }, {
    dial: (claim, tell) => dialRelay(readAddress(`ws://${relayName}:443`), service.time, { port })(claim, {
      ...tell,
      opened: carrier => tell.opened({ ...carrier, send: (bytes, left) => carrier.send(bytes, () => { at.left++; at.leftAt = steady(); left(); }) }),
      message: bytes => { at.heard++; tell.message(bytes); }
    })
  });
  service.remote.start();
  await service.online();
  const [far] = opened;
  const sent: FromService[] = [];
  far!.on("message", data => { sent.push(readFromService(data as Buffer)!); });
  const link = { sent, give: (item: FromRelay) => { at.given++; far!.send(encode(item)); } } as unknown as Link;
  // 32 pages, each with a full window: more than the system takes for one socket.
  for (let n = 1; n <= 32; n++) {
    const page = openPage(link, n, people[n % 8]!);
    page.first();
    await eventually(() => sent.some(item => item.kind === "data" && item.n === n), "message 2");
    page.third();
    await eventually(() => page.admitted, "admitted");
    service.owners[n - 1]!.line.firstView(() => {});
  }
  far!.pause();
  for (const { line } of service.owners) line.send("x".repeat(300_000));
  const waits = () => {
    const all = service.owners.reduce((sum, { line }) => sum + line.waiting, 0);
    assert.ok(all > 32 * 300_000 - 32 * 262_144, String(all));
  };
  // Second by second, until nothing has left for so long. The relay is heard in each of them.
  const stands = async (ms: number) => {
    for (let steps = 0; steady() - at.leftAt < ms; steps++) {
      assert.ok(steps < 600, "nothing leaves any more");
      service.time.pass(second);
      assert.equal(service.remote.state, "connected", `${steady() - at.leftAt} ms after the last message left`);
      link.give({ kind: "beat" });
      await eventually(() => at.heard === at.given, "the beat is heard");
    }
  };
  await stands(30 * second);
  // It reads once more, only until something has left.
  const { left } = at;
  far!.on("message", () => { if (at.left > left) far!.pause(); });
  far!.resume();
  await eventually(() => at.left > left, "something leaves");
  far!.pause();
  await stands(59 * second);
  waits();
  assert.equal(service.remote.state, "connected");
  // No turn between the look at the last message and this second.
  service.time.pass(second);
  assert.equal(service.remote.state, "waiting", "the link is given up");
  assert.deepEqual(service.log.at(-1), { event: "lost", why: "stalled" });
  assert.ok(service.owners.every(it => it.closes === 1));
});

test("only a certificate for the relay's own name is accepted, whatever the environment says", async t => {
  async function certificate(name: string) {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const key = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const { cert } = await generate([{ name: "commonName", value: name }], { keyType: "ec", curve: "P-256", algorithm: "sha256",
      keyPair: { privateKey: key, publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString() },
      extensions: [{ name: "basicConstraints", cA: true }, { name: "subjectAltName", altNames: [{ type: 2, value: name }] }] });
    return { key, cert };
  }
  const right = await certificate("agents.example.com"), wrong = await certificate("other.example.com");
  const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  t.after(() => { if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before; });
  // later: what the second connection gets, the one of the claim.
  async function secure(given: { key: string; cert: string }, later?: SecureContextOptions) {
    const heads: string[] = [];
    const sockets = new Set<Socket>();
    const server = createTlsServer(given, socket => {
      sockets.add(socket);
      if (later) server.setSecureContext(later);
      socket.on("error", () => {});
      socket.on("data", data => {
        heads.push(data.toString("latin1"));
        (heads.length === 1 ? goodChallenge : say("503 No", ["Content-Length: 0"]))(socket, "");
      });
    });
    server.on("tlsClientError", () => {});
    return { port: await listen(t, server, sockets), heads };
  }
  const address = "wss://agents.example.com";
  // Signed by itself and not known. The right one of another name. No TLS at all.
  const unknown = await secure(right), other = await secure(wrong), plain = await falseRelay(t, {});
  for (const [port, ca, heads] of [[unknown.port, undefined, unknown.heads], [other.port, wrong.cert, other.heads], [plain.port, right.cert, []]] as const) {
    const go = dial(t, port, ca, address);
    // One that speaks no TLS says nothing, so it has the 5 seconds.
    if (port === plain.port) {
      await new Promise(done => setTimeout(done, 50));
      go.time.pass(challengeWaitMs + 1);
    }
    await go.done();
    assert.deepEqual([go.told, go.claims, heads], [[["challenge", null]], 0, []]);
  }
  const good = await secure(right);
  const go = dial(t, good.port, right.cert, address);
  await go.done();
  assert.deepEqual([go.told, go.claims], [[["claim", 503]], 1]);
  assert.match(good.heads[0]!, /^GET \/challenge HTTP\/1\.1\r\nHost: agents\.example\.com\r\n/);
  assert.match(good.heads[1]!, /\r\nHost: agents\.example\.com\r\n/);

  // The same for the connection of the claim, behind a challenge that was in order.
  const changes = await secure(right, wrong);
  const claims = dial(t, changes.port, `${right.cert}\n${wrong.cert}`, address);
  await claims.done();
  assert.deepEqual([claims.told, claims.claims, changes.heads.length], [[["claim", null]], 1, 1]);
  const stranger = await certificate("agents.example.com");
  const unsigned = await secure(right, stranger);
  const untrusted = dial(t, unsigned.port, right.cert, address);
  await untrusted.done();
  assert.deepEqual([untrusted.told, untrusted.claims, unsigned.heads.length], [[["claim", null]], 1, 1]);

  // TLS before 1.2, although this program would now take it by default.
  const usual = { ciphers: tls.DEFAULT_CIPHERS, version: tls.DEFAULT_MIN_VERSION };
  tls.DEFAULT_CIPHERS = "DEFAULT@SECLEVEL=0";
  tls.DEFAULT_MIN_VERSION = "TLSv1";
  t.after(() => { tls.DEFAULT_CIPHERS = usual.ciphers; tls.DEFAULT_MIN_VERSION = usual.version; });
  const old = { ciphers: "DEFAULT@SECLEVEL=0", minVersion: "TLSv1.1", maxVersion: "TLSv1.1" } as const;
  const outdated = await secure({ ...right, ...old }), later = await secure(right, { ...right, ...old });
  const plainly = tls.connect({ host: "127.0.0.1", port: outdated.port, ca: right.cert, servername: "agents.example.com" });
  await once(plainly, "secureConnect");
  assert.equal(plainly.getProtocol(), "TLSv1.1", "the server and this program can do it");
  plainly.destroy();
  const refused = dial(t, outdated.port, right.cert, address);
  await refused.done();
  assert.deepEqual([refused.told, refused.claims], [[["challenge", null]], 0]);
  const newer = dial(t, later.port, right.cert, address);
  await newer.done();
  assert.deepEqual([newer.told, newer.claims, later.heads.length], [[["claim", null]], 1, 1]);
});

test("a proxy in the environment gets nothing", async t => {
  // Node reads these variables when it starts, so this needs a process of its own. The relay, the
  // proxy and both of its connections are on 127.0.0.1, by number.
  const relay = await falseRelay(t, { claim: say("503 No", ["Content-Length: 0"]) });
  const proxy = await falseRelay(t, {});
  const script = `
    import http from "node:http";
    import { dialRelay, readAddress } from ${JSON.stringify(new URL("../src/dashboard/remote/link.js", import.meta.url).href)};
    // First that the variables count here at all.
    await new Promise(done => { http.get("http://127.0.0.1:${relay.port}/control", { agent: http.globalAgent }).on("error", done).on("response", done); setTimeout(done, 200); });
    const clocks = { wall: Date.now, steady: () => performance.now() }, timers = { set: setTimeout, clear: clearTimeout };
    dialRelay(readAddress("ws://localhost:443"), { clocks, timers }, { host: "127.0.0.1", port: ${relay.port} })(() => "claim",
      { refused(...said) { console.log(JSON.stringify(said)); process.exit(0); }, opened() {}, message() {}, closed() {} });`;
  const at = `http://127.0.0.1:${proxy.port}`;
  const guard = (name: string) => ["--import", new URL(`./${name}.js`, import.meta.url).href];
  const child = spawn(process.execPath, [...guard("no-client"), ...guard("no-store"), "--input-type=module", "--eval", script],
    { env: { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: at, http_proxy: at, HTTPS_PROXY: at, https_proxy: at, PATH: "" }, stdio: ["ignore", "pipe", "pipe"] });
  cleanupChild(t, child);
  let out = "", err = "";
  child.stdout.on("data", part => { out += part; });
  child.stderr.on("data", part => { err += part; });
  await once(child, "close");
  assert.equal(out, '["claim",503]\n', err);
  assert.equal(proxy.heads.length, 1, "the control alone went to the proxy");
  assert.match(proxy.heads[0]!, /\/control/);
  assert.deepEqual(relay.heads.map(head => head.split(" ")[1]), ["/challenge", "/"]);
});
