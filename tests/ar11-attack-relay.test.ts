// #48, step 7. Strangers, thieves of a knock, restarts and a second service, against the real relay
// of this repository, with the two real ends. Loopback and free ports only. The sockets need real
// time, a few hundred ms for each test. The waits of the service and the pages are moved by hand.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { connect, createServer, type Socket as NetSocket } from "node:net";
import { test, type TestContext } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { claimHeader, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import { linkBounds, type Dial, type Dialled } from "../src/dashboard/remote/link.js";
import { createRelayCore, type Receiver } from "../relay/src/core.js";
import { createRelay } from "../relay/src/server.js";
import { encode, relayLimits } from "../relay/src/wire.js";
import {
  cancel, createRealService, createService, freeze, hour, openPage, second, socketTo, type OpenPage, type Service
} from "./ar11-attack-kit.js";
import { twoClocks } from "./ar11-ends-kit.js";
import { initiator, person, publicOf, room, turn, type Browser } from "./ar11-link-kit.js";
import { ask, eventually, pageFolder, startRelay } from "./ar11-relay-app-kit.js";
import { claimOf, roomKey } from "./ar11-relay-kit.js";

const name = "localhost";
const eight = ["a", "b", "c", "d", "e", "f", "g", "h"].map(person);
const relayOn = (t: TestContext) => startRelay(t, { name, rooms: [room.workspace], plain: true });

async function serve(t: TestContext, port: number, people: Browser[] = eight, connects = true) {
  const service = createRealService(port, { people });
  t.after(async () => {
    const stopped = service.remote.stop();
    service.time.pass(5 * second);
    await stopped;
  });
  service.remote.start();
  if (connects) await online(service);
  return service;
}
const online = (service: Service) => eventually(() => service.remote.state === "connected", `connected, not ${JSON.stringify(service.log)}`);
async function visit(t: TestContext, port: number, who: Browser) {
  const page = await openPage(who, { socket: socketTo(port), address: "ws://localhost" });
  t.after(() => page.source.close());
  return page;
}
async function arrive(t: TestContext, port: number, who: Browser) {
  const page = await visit(t, port, who);
  await there(page);
  return page;
}
const there = (page: OpenPage) => eventually(() => page.online, `online, not ${JSON.stringify(page.now)}`);
// The status of the answer to an upgrade, and the socket when there is one.
function knockOn(t: TestContext, port: number, protocols: string[], headers: Record<string, string> = { Origin: `http://${name}` }) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`, protocols, { headers: { Host: name, ...headers }, perMessageDeflate: false });
  t.after(() => socket.terminate());
  socket.on("error", () => {});
  return new Promise<{ status: number; socket: WebSocket }>(done => {
    socket.once("open", () => done({ status: 101, socket }));
    socket.once("unexpected-response", (_, answer) => { done({ status: answer.statusCode!, socket }); socket.terminate(); });
    socket.once("close", () => done({ status: 0, socket }));
  });
}
const challenge = async (t: TestContext, port: number) => Buffer.from((await ask(t, port, "GET /challenge HTTP/1.1", [`Host: ${name}`])).body, "latin1");
const claim = async (t: TestContext, port: number, value: string) => (await knockOn(t, port, [subprotocols.room], { [claimHeader]: value })).status;
const count = (statuses: number[]) => statuses.reduce<Record<number, number>>((all, status) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});

// Stands before the relays as the host of an app does, and sends each request where the test says.
async function front(t: TestContext, where: (first: string) => number) {
  const heads: string[] = [];
  const sockets = new Set<NetSocket>();
  const server = createServer(socket => {
    const both = (one: NetSocket) => { sockets.add(one); one.on("error", () => {}); one.on("close", () => sockets.delete(one)); };
    both(socket);
    socket.once("data", head => {
      heads.push(head.toString("latin1"));
      const on = connect(where(heads.at(-1)!), "127.0.0.1");
      both(on);
      on.write(head);
      socket.pipe(on).pipe(socket);
    });
  });
  await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
  t.after(() => { for (const one of sockets) one.destroy(); server.close(); });
  return { port: (server.address() as { port: number }).port, heads };
}
const claimIn = (head: string) => /x-agentrelay-claim: (\S+)/i.exec(head)?.[1];

test("a relay that restarts between the challenge and the claim refuses it, and the service is in after its usual wait", async t => {
  const [before, after] = [await relayOn(t), await relayOn(t)];
  let restarted = false;
  const { port, heads } = await front(t, head => head.startsWith("GET /challenge") && !restarted ? before.port : after.port);
  const service = await serve(t, port, eight, false);
  await eventually(() => service.log.length > 0, "the first try is refused");
  assert.deepEqual(service.log, [{ event: "notConnected", step: "claim", status: 401 }]);
  assert.equal(service.remote.state, "waiting");
  restarted = true;
  service.time.pass(second);
  await online(service);
  // One challenge for each claim, and never the same claim again.
  const claims = heads.map(claimIn).filter(Boolean);
  assert.equal(new Set(claims).size, 2);
  await arrive(t, port, eight[0]!);
});

test("without the room key nobody gets the place of the service, however fast he tries, and it is back after a restart", async t => {
  const first = await relayOn(t);
  let at = first.port;
  const { port, heads } = await front(t, () => at);
  const service = await serve(t, port);
  const page = await arrive(t, port, eight[0]!);
  const [used] = heads.map(claimIn).filter(value => value !== undefined);
  const other = roomKey("a stranger");
  const old = await challenge(t, port);
  const values = async () => {
    const fresh = () => challenge(t, port);
    return [
      "", randomBytes(170).toString("base64url"), used!,
      claimOf(other, await fresh(), { name }),
      // The right public key, signed with another.
      claimOf(room, await fresh(), { name, signer: other, takeover: 1 }),
      claimOf(room, await fresh(), { name: "localhost:4443", takeover: 1 }), claimOf(room, await fresh(), { name: "other.example.com", takeover: 1 }),
      claimOf(room, randomBytes(56), { name, takeover: 1 })
    ];
  };
  const attack = async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const all = await values();
      statuses.push(...await Promise.all([...all, ...all, ...all, ...all].map(value => claim(t, port, value))));
    }
    return statuses;
  };
  const [statuses] = await Promise.all([attack(), (async () => {
    assert.equal((await page.source.submit(freeze)).status, "confirmed");
  })()]);
  assert.equal(statuses.length, 192);
  assert.ok(statuses.every(status => status >= 400 && status < 500), JSON.stringify(count(statuses)));
  assert.equal(service.log.filter(entry => entry.event !== "connected").length, 0);
  assert.ok(page.online);

  // The relay starts anew. Whatever was right before is worth nothing now.
  const next = await relayOn(t);
  at = next.port;
  await first.relay.stop();
  await eventually(() => service.remote.state === "waiting", "the loss");
  const again = attack();
  assert.equal(await claim(t, port, claimOf(room, old, { name, takeover: 1 })), 401);
  service.time.pass(second);
  await online(service);
  assert.ok((await again).every(status => status >= 400 && status < 500));
  page.time.pass(second);
  await there(page);
});

test("1,000 strangers at the places of browsers keep nobody out, and the service hears nothing of them", async t => {
  const { port, relay } = await relayOn(t);
  const service = await serve(t, port);
  const random = () => randomBytes(32).toString("base64url");
  const offers = [
    () => [subprotocols.channel, room.workspace], () => [subprotocols.channel, room.workspace, random()],
    () => [subprotocols.channel, random()], () => [subprotocols.channel, random(), random()]
  ];
  const statuses: number[] = [];
  let page: OpenPage | null = null;
  for (let i = 0; i < 10; i++) {
    const wave = Promise.all(Array.from({ length: 100 }, (_, j) => knockOn(t, port, offers[j % 4]!())));
    if (i === 5) page = await arrive(t, port, eight[0]!);
    statuses.push(...(await wave).map(it => it.status));
  }
  assert.equal(statuses.length, 1_000);
  assert.deepEqual(count(statuses), { 403: 1_000 });
  assert.ok(page!.online && page!.seen.length <= 4);
  assert.equal(service.joined.length, 1);
  await eventually(() => relay.counts().webSockets <= 2, "only the service and the page are left");
  // It writes down whom it has refused when it stops.
  const stopped = service.remote.stop();
  service.time.pass(5 * second);
  await stopped;
  assert.deepEqual(service.log, [{ event: "connected" }]);
});

test("whoever has a stolen knock troubles only that browser: its open tabs stay, and the others come in", async t => {
  const { port } = await relayOn(t);
  const service = await serve(t, port);
  const tabs = [await arrive(t, port, eight[0]!), await arrive(t, port, eight[1]!)];
  const stranger = generateKeyPairSync("x25519").privateKey;
  const got: number[] = [];
  let codes = 0;
  const steal = async (who: Browser, shown: ReturnType<typeof publicOf>, key = stranger) => {
    const { status, socket } = await knockOn(t, port, [subprotocols.channel, room.workspace, who.knock.toString("base64url")]);
    if (status !== 101) return status;
    const side = initiator(key);
    socket.on("message", (data: Buffer) => {
      got.push(data.length);
      if (data.length === 48) socket.send(side.third(data, shown).message);
    });
    socket.on("close", () => { codes++; });
    socket.send(side.first);
    return status;
  };
  // Twenty for each of two knocks, all at once. With his own key, as the owner of the knock without
  // the private key, and with the real key of another browser.
  const tries = [0, 1].flatMap(i => Array.from({ length: 20 }, (_, j) => j % 3 === 0 ? steal(eight[i]!, publicOf(stranger))
    : j % 3 === 1 ? steal(eight[i]!, publicOf(eight[i]!.key)) : steal(eight[i]!, publicOf(eight[2]!.key), eight[2]!.key)));
  const third = await arrive(t, port, eight[3]!);
  const statuses = count(await Promise.all(tries));
  // Of each knock four may be unfinished at the same time, and eight can come at once.
  assert.ok(statuses[101]! >= 2 && statuses[101]! <= 2 * (relayLimits.opensAtOnce + 2), JSON.stringify(statuses));
  assert.deepEqual(statuses, { 101: statuses[101], 503: 40 - statuses[101]! });
  await eventually(() => codes === statuses[101], "each of them was closed");
  assert.ok(got.length > 0 && got.every(size => size === 48));
  assert.equal(service.joined.length, 3, "no wrong key got a place");
  for (const tab of [...tabs, third]) {
    assert.ok(tab.online);
    assert.equal((await tab.source.submit(cancel(tab.who.name))).status, "confirmed");
  }
});

test("32 tabs come back by themselves after a restart of the relay, and it has written nothing to the disk", async t => {
  const first = await relayOn(t);
  const service = await serve(t, first.port);
  const pages: OpenPage[] = [];
  for (const who of eight) pages.push(...await Promise.all([1, 2, 3, 4].map(() => visit(t, first.port, who))));
  await eventually(() => pages.every(page => page.online), "32 pages");
  const folder = pageFolder(t);

  // From here on every call that could change a file is written down.
  const written: string[] = [];
  const restore: (() => void)[] = [];
  for (const [from, files] of Object.entries({ fs, promises: fs.promises }) as unknown as [string, Record<string, (...args: unknown[]) => unknown>][]) for (const call of ["open", "openSync", "writeFile", "writeFileSync", "appendFile", "appendFileSync", "createWriteStream", "mkdir", "mkdirSync", "rename", "renameSync", "copyFile", "copyFileSync", "mkdtemp", "mkdtempSync"]) {
    const real = files[call];
    // Only one of the two has the calls that end in Sync.
    if (!real) continue;
    restore.push(() => { files[call] = real; });
    files[call] = (...args) => {
      if (!call.startsWith("open") || !["r", undefined].includes(args[1] as "r")) written.push(`${from} ${call}`);
      return real.apply(files, args);
    };
  }
  syncBuiltinESMExports();
  try {
    await first.relay.stop();
    await eventually(() => service.remote.state === "waiting" && pages.every(page => !page.online), "the loss");
    const relay = createRelay({ name, rooms: [room.workspace], page: { folder }, behindProxy: false, log() {}, plain: true });
    t.after(() => relay.stop());
    await relay.listen(first.port, "127.0.0.1");
    service.time.pass(second);
    await online(service);
    // Nobody presses anything. All of them after the same second.
    const wires = service.joined.length;
    for (const page of pages) page.time.pass(second);
    await eventually(() => pages.every(page => page.online), "all are back");
    assert.equal(service.joined.length - wires, 32, "with one attempt each");
  } finally {
    for (const back of restore) back();
    syncBuiltinESMExports();
  }
  assert.deepEqual(written, []);
});

test("a freeze is confirmed while four tabs of another browser ask for 400 pages of history", async t => {
  const { port } = await relayOn(t);
  await serve(t, port);
  const noisy = await Promise.all([1, 2, 3, 4].map(() => arrive(t, port, eight[0]!)));
  const quiet = await arrive(t, port, eight[1]!);
  const asked = noisy.flatMap(page => Array.from({ length: 100 }, () => page.source.history({ search: "s".repeat(150) }).then(() => true, () => false)));
  const started = performance.now();
  const outcome = await quiet.source.submit(freeze);
  const took = performance.now() - started;
  assert.equal(outcome.status, "confirmed");
  assert.ok(took < 2_000, `${took} ms`);
  assert.ok(quiet.online);
  await Promise.all(asked);
});

// A relay that takes every claim and that the test writes for. next() is the next link of a service.
async function falseRelay(t: TestContext) {
  const server = http.createServer((_, answer) => { answer.end(randomBytes(56)); });
  const sockets = new WebSocketServer({ server, perMessageDeflate: false, handleProtocols: () => subprotocols.room });
  await new Promise<void>(done => { server.listen(0, "127.0.0.1", done); });
  t.after(() => { for (const socket of sockets.clients) socket.terminate(); server.close(); });
  return {
    port: (server.address() as { port: number }).port,
    next: () => new Promise<WebSocket & { _socket: NetSocket }>(done => { sockets.once("connection", socket => { socket.on("error", () => {}); done(socket as never); }); })
  };
}

test("a false relay that beats at full speed and pings is answered, and let go when it sends too many pings at once", async t => {
  const { port, next } = await falseRelay(t);
  let coming = next();
  const service = await serve(t, port);
  const relay = await coming;
  let pongs = 0;
  relay.on("pong", () => { pongs++; });
  for (let i = 0; i < 20_000; i++) relay.send(encode({ kind: "beat" }));
  // It still hears what follows.
  for (let i = 1; i <= 50; i++) {
    relay.ping();
    await eventually(() => pongs === i, "each ping has its answer");
  }
  assert.equal(service.remote.state, "connected");

  relay._socket.pause();
  for (let i = 0; i < 20_000; i++) relay.ping(Buffer.alloc(125));
  await eventually(() => service.remote.state === "waiting", "the link ends when too many answers wait");
  assert.deepEqual(service.log.at(-1), { event: "lost", why: "closed" });
  // It tries again after its usual wait and not at once.
  coming = next();
  service.time.pass(second - 1);
  await turn();
  assert.equal(service.remote.state, "waiting");
  service.time.pass(1);
  await coming;
  await online(service);
});

test("ten answers to pings may wait for a false relay, and the eleventh ping ends the link", async t => {
  const { port, next } = await falseRelay(t);
  const coming = next();
  const service = await serve(t, port);
  const relay = await coming;
  let pongs = 0;
  relay.on("pong", () => { pongs++; });
  // In one piece. The service then reads them all before the first answer counts as written.
  const together = (count: number) => {
    relay._socket.cork();
    for (let i = 0; i < count; i++) relay.ping();
    relay._socket.uncork();
  };
  assert.equal(linkBounds.pongs, 10);
  // Twice, because an answer that was written gives its place back.
  for (const all of [10, 20]) {
    together(10);
    await eventually(() => pongs === all, "each ping has its answer");
    assert.equal(service.remote.state, "connected");
  }
  together(11);
  await eventually(() => service.remote.state === "waiting", "the link ends");
  assert.deepEqual(service.log.at(-1), { event: "lost", why: "closed" });
});

test("two services for a simulated day: one change for each start, and two at most for each lost link", async () => {
  const time = twoClocks();
  let core = createRelayCore({
    name, rooms: [room.workspace], origin: `https://${name}`, steady: time.clocks.steady, timers: time.timers, random: randomBytes, log() {}
  });
  type Copy = { service: Service; cut(): void };
  // The real core of the relay, without a network. Who holds the room is written down.
  const holders: Copy[] = [];
  function start(): Copy {
    let cut = () => {};
    const dial: Dial = (sign, tell) => {
      let given = false;
      queueMicrotask(() => { if (!given) go(tell); });
      return () => { given = true; };
      function go(told: Dialled) {
        const fresh = core.challenge();
        if (!fresh) return told.refused("challenge", 503);
        let receiver!: Receiver;
        let over = false;
        const early: Uint8Array[] = [];
        let opened = false;
        const end = (code: number, reason = "") => {
          if (over) return;
          over = true;
          queueMicrotask(() => { receiver.closed(); told.closed(code, reason); });
        };
        const answer = core.upgrade({ protocols: [subprotocols.room], claims: [sign(fresh)], origins: [], accept(_, its) {
          receiver = its;
          return {
            send(bytes, left) { if (opened) told.message(bytes); else early.push(bytes); left(); },
            pause() {}, resume() {}, close: end, cut: () => end(1006)
          };
        } });
        if (answer) return told.refused("claim", answer.status);
        cut = () => end(1006);
        opened = true;
        holders.push(copy);
        told.opened({ send(bytes, left) { left(); if (!over) receiver.message(bytes, true); }, finish: () => end(1000), cut: () => end(1006) });
        for (const bytes of early) told.message(bytes);
      }
    };
    const service = createService({ people: [person("phone")], options: { relay: `wss://${name}` }, seams: { dial } });
    const copy: Copy = { service, cut: () => cut() };
    copies.push(copy);
    service.remote.start();
    return copy;
  }
  const copies: Copy[] = [];
  const settled = async () => { for (let i = 0; i < 3; i++) await turn(); };
  async function pass(ms: number) {
    for (let left = ms; left > 0;) {
      const step = Math.max(1, Math.min(left, time.due(), ...copies.map(it => it.service.time.due())));
      time.pass(step);
      for (const it of copies) it.service.time.pass(step);
      left -= step;
      await settled();
    }
  }
  // Runs until then, and gives how often the room went to somebody else.
  async function changes(ms: number) {
    const from = holders.length;
    const was = holders.at(-1);
    await pass(ms);
    return holders.slice(from).filter((it, i, all) => it !== (i ? all[i - 1] : was)).length;
  }
  start();
  await settled();
  assert.equal(await changes(hour), 0);
  const newer = start();
  await settled();
  assert.equal(holders.at(-1), newer);
  assert.equal(await changes(4 * hour), 0, "the older one does not take it back");
  for (let i = 0; i < 3; i++) {
    const holder = holders.at(-1)!;
    holder.cut();
    const made = await changes(4 * hour);
    assert.ok(made <= 2, `${made} changes after the lost link ${i + 1}`);
    assert.equal(copies.filter(it => it.service.remote.state === "connected").length, 1);
  }
  const third = start();
  await settled();
  assert.equal(holders.at(-1), third);
  assert.equal(await changes(6 * hour), 0);
  // The one that is left takes the empty room within its longest wait.
  const stopped = third.service.remote.stop();
  await settled();
  await stopped;
  copies.splice(copies.indexOf(third), 1);
  const more = await changes(hour);
  assert.equal(more, 1);
  // The relay itself starts anew.
  core.stop();
  core = createRelayCore({ name, rooms: [room.workspace], origin: `https://${name}`, steady: time.clocks.steady, timers: time.timers, random: randomBytes, log() {} });
  await settled();
  assert.ok(await changes(hour) <= 2);
  assert.equal(copies.filter(it => it.service.remote.state === "connected").length, 1);
  for (const { service } of copies) await service.remote.stop();
  core.stop();
});
