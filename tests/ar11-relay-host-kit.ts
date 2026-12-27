// What a host gives the relay, for tests and for the measuring script: a router that ends TLS, the
// relay as a program of its own, and the two real ends that come through both. A service is
// createRemote with the door of the host, a tab is openRemote. Loopback and free ports only. All
// keys are made up, and the certificate is made here.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { createServer as createTlsServer } from "node:tls";
import { generate } from "selfsigned";
import { WebSocket } from "ws";
import type { Connection } from "../dashboard/src/contracts.js";
import { openBrowserEnd } from "../dashboard/src/live/remote/channel.js";
import type { BrowserRecord } from "../dashboard/src/live/remote/keys.js";
import type { Bytes } from "../dashboard/src/live/remote/seal.js";
import { openRemote } from "../dashboard/src/live/remote/source.js";
// So that the build of the tests has the program too. Nothing of it runs here.
import type {} from "../relay/src/main.js";
import type { RelayDoor } from "../src/dashboard/host/access.js";
import { createRemote, type RemoteEvent } from "../src/dashboard/remote/index.js";
import { dialRelay, readAddress } from "../src/dashboard/remote/link.js";
import type { twoClocks } from "./ar11-ends-kit.js";
import { createDoors, exchangeKey, publicOf, room, serviceSeed, type Browser } from "./ar11-link-kit.js";
import { name } from "./ar11-relay-app-kit.js";
import { plainDoor } from "./ar11-remote-plain.js";
import { noStore } from "./helpers.js";

export type Owner = { after(run: () => unknown): void };

// ---- The router

export async function certificateFor(host: string) {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const { cert } = await generate([{ name: "commonName", value: host }], { keyType: "ec", curve: "P-256", algorithm: "sha256",
    keyPair: { privateKey: key, publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString() },
    extensions: [{ name: "basicConstraints", cA: true }, { name: "subjectAltName", altNames: [{ type: 2, value: host }] }] });
  return { key, cert };
}

export type RouterOptions = {
  // The port of the relay. Null: the host has stopped it.
  target: number | null;
  // Starts the relay for a request that finds none, and gives its port. Without it that is a 503.
  wake?(): Promise<number>;
  // What becomes of X-Forwarded-Proto. "set": the router's own takes the place of whatever the client
  // sent. The other two are routers that the relay must not be put behind.
  forwarded?: "set" | "add" | "none";
  // Cuts a connection when nothing has passed for so long in either of the two ways. A real router may
  // count both ways together, which is easier to meet.
  idleMs?: number;
};
type Way = "up" | "down";
// One request that came to the router, with what has passed on its connection since.
export type Passed = { door: "https" | "http"; first: string; upgrade: boolean; bytes: Record<Way, number>; longest: Record<Way, number>; idle: boolean; over: boolean };

// Two doors, https and http. It passes the head of a request on byte by byte, but for the one header.
export async function createRouter(t: Owner, given: RouterOptions) {
  const options = { forwarded: "set" as const, idleMs: Infinity, ...given };
  const certificate = await certificateFor(name);
  const sockets = new Set<Socket>();
  const passed: Passed[] = [];
  let waking: Promise<number> | null = null;

  async function targetPort() {
    if (options.target !== null) return options.target;
    if (!options.wake) return null;
    // Everybody who asks meanwhile waits for the same start.
    waking ??= options.wake().then(port => options.target = port).finally(() => { waking = null; });
    return waking;
  }
  function headFor(door: Passed["door"], head: string) {
    const [first, ...lines] = head.split("\r\n");
    const others = options.forwarded === "set" ? lines.filter(line => !/^x-forwarded-proto\s*:/i.test(line)) : lines;
    const own = options.forwarded === "none" ? [] : [`X-Forwarded-Proto: ${door}`];
    return { first: first!, text: [first, ...others, ...own, "", ""].join("\r\n"), upgrade: lines.some(line => /^upgrade\s*:/i.test(line)) };
  }
  function keep(socket: Socket) {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => sockets.delete(socket));
  }
  function serve(door: Passed["door"], client: Socket) {
    keep(client);
    let got = Buffer.alloc(0);
    const read = async (data: Buffer) => {
      got = Buffer.concat([got, data]);
      const at = got.indexOf("\r\n\r\n");
      if (at < 0) return;
      client.off("data", read);
      client.pause();
      const { first, text, upgrade } = headFor(door, got.toString("latin1", 0, at));
      const it: Passed = { door, first, upgrade, bytes: { up: 0, down: 0 }, longest: { up: 0, down: 0 }, idle: false, over: false };
      passed.push(it);
      const port = await targetPort().catch(() => null);
      if (port === null) return void client.end("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      const relay = connect({ host: "127.0.0.1", port });
      keep(relay);
      relay.write(text, "latin1");
      relay.write(got.subarray(at + 4));
      join(it, client, relay);
    };
    client.on("data", read);
  }
  function join(it: Passed, client: Socket, relay: Socket) {
    const last = { up: performance.now(), down: performance.now() };
    let timer: NodeJS.Timeout | undefined;
    const look = () => {
      const now = performance.now();
      for (const way of ["up", "down"] as const) it.longest[way] = Math.max(it.longest[way], now - last[way]);
      return Math.max(now - last.up, now - last.down);
    };
    const watch = () => {
      const silent = look();
      if (silent < options.idleMs) return void (timer = setTimeout(watch, options.idleMs - silent));
      it.idle = true;
      client.destroy();
      relay.destroy();
    };
    if (options.idleMs < Infinity) timer = setTimeout(watch, options.idleMs);
    for (const [way, from] of [["up", client], ["down", relay]] as const) from.on("data", (data: Buffer) => {
      look();
      last[way] = performance.now();
      it.bytes[way] += data.length;
    });
    const end = () => {
      if (!it.over) look();
      it.over = true;
      clearTimeout(timer);
    };
    client.once("close", () => { end(); relay.destroy(); });
    // After everything that came before it. An unanswered request ends without an answer.
    relay.once("close", () => { end(); client.destroySoon(); });
    client.pipe(relay);
    relay.pipe(client);
  }

  const doors = { https: createTlsServer(certificate, socket => serve("https", socket)), http: createServer(socket => serve("http", socket)) };
  doors.https.on("tlsClientError", () => {});
  for (const server of Object.values(doors)) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    for (const server of Object.values(doors)) server.close();
  });
  const portOf = (door: Passed["door"]) => (doors[door].address() as AddressInfo).port;
  return { options, passed, cert: certificate.cert, port: portOf("https"), httpPort: portOf("http") };
}
export type Router = Awaited<ReturnType<typeof createRouter>>;

// ---- The relay as its own program

// Runs before the program. It makes every second of the relay shorter, so that its real times fit into
// a test, and it tells what the process has used when the parent asks.
const before = (speed: number) => `data:text/javascript,${encodeURIComponent(`
  const speed = ${speed};
  if (speed !== 1) {
    const { setTimeout: later } = globalThis, now = performance.now.bind(performance);
    globalThis.setTimeout = (run, ms, ...rest) => later(run, ms / speed, ...rest);
    Object.defineProperty(performance, "now", { value: () => now() * speed });
  }
  process.on("message", id => {
    const { user, system } = process.cpuUsage();
    process.send({ id, rss: process.memoryUsage.rss(), cpuMs: (user + system) / 1000 });
  });
`)}`;
export type Usage = { id: number; rss: number; cpuMs: number };

// With the variables that a host behind a router gives it. The address is that of loopback here.
export async function startProgram(t: Owner, page: string, { speed = 1, port = 0 } = {}) {
  const started = performance.now();
  const child = spawn(process.execPath, [...noStore(), "--import", before(speed), fileURLToPath(new URL("../relay/src/main.js", import.meta.url))], {
    env: { AGENTRELAY_RELAY_NAME: name, AGENTRELAY_RELAY_ROOMS: room.workspace, AGENTRELAY_RELAY_PAGE: page, AGENTRELAY_RELAY_BEHIND_PROXY: "yes",
      AGENTRELAY_RELAY_HOST: "127.0.0.1", PORT: `${port}` },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  t.after(() => { child.kill("SIGKILL"); });
  const ended = new Promise<number | string | null>(done => child.once("close", (code, signal) => done(code ?? signal)));
  let out = "", asked = 0;
  const listening = new Promise<number>((done, failed) => {
    for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding("utf8").on("data", (text: string) => {
      out += text;
      if (out.includes('"listening"')) done(Number(/"port":(\d+)/.exec(out)?.[1] ?? port));
    });
    void ended.then(() => failed(Error(`The relay ended: ${out}`)));
  });
  return {
    port: await listening, started, ended, out: () => out,
    // Each question has a number, because two may be on their way at once.
    usage: () => new Promise<Usage>(done => {
      const id = ++asked;
      const hear = (used: Usage) => {
        if (used.id !== id) return;
        child.off("message", hear);
        done(used);
      };
      child.on("message", hear);
      child.send(id);
    }),
    // As a host does it.
    stop() {
      child.kill("SIGTERM");
      return ended;
    }
  };
}
export type Program = Awaited<ReturnType<typeof startProgram>>;

// ---- The two ends

// The clocks and timers of this computer, faster if asked for.
export function realTime(speed = 1) {
  const from = Date.now();
  return {
    clocks: { wall: () => from + (Date.now() - from) * speed, steady: () => performance.now() * speed },
    timers: { set: (run: () => void, ms: number): unknown => setTimeout(run, ms / speed), clear: (handle: unknown) => clearTimeout(handle as NodeJS.Timeout | undefined) }
  };
}
export type Time = ReturnType<typeof realTime>;
// Whole messages of WebSockets, seen from the relay.
export type Count = Record<"in" | "out", { frames: number; bytes: number }>;
export const noCount = (): Count => ({ in: { frames: 0, bytes: 0 }, out: { frames: 0, bytes: 0 } });
const add = (to: Count["in"], { length }: { length: number }) => { to.frames++; to.bytes += length; };

export type ServiceMore = {
  // Bytes of text in the view.
  view?: number;
  // The first view of a page is not asked for, so the channel sends the beats and not the door.
  waits?(browser: string): boolean;
  count?: Count;
};
export function startService(t: Owner, router: Router, people: readonly Browser[], time: Time, more: ServiceMore = {}) {
  const log: (RemoteEvent & { at: number })[] = [];
  let door!: RelayDoor;
  const sessions = new Map<string, NonNullable<ReturnType<RelayDoor["begin"]>>>();
  const { count = noCount() } = more;
  const seams = { host: "127.0.0.1", port: router.port, ca: router.cert };
  const dial = dialRelay(readAddress(`wss://${name}`), time, seams);
  const remote = createRemote({
    relay: `wss://${name}`, roomKey: room.seed, serviceKey: serviceSeed, knocks: people.map(who => who.entry), ...time,
    log: event => { log.push({ ...event, at: performance.now() }); },
    takesDoor(take) { door = take({ mayAct: () => false, ...plainDoor }); },
    arrived(line, { browser }) {
      // One session for each browser, as the sign-in keeps it.
      const session = sessions.get(browser) ?? door.begin({ id: browser, expires: time.clocks.wall() + 3_600_000 });
      if (session) sessions.set(browser, session);
      const connection = session && door.open({ get waiting() { return line.waiting; }, send: text => line.send(text), close: () => line.finish(), cut: () => line.cut() }, session);
      if (!connection) return null;
      if (!more.waits?.(browser)) line.firstView(connection.start);
      return { early: () => true, onText: text => connection.receive(text), closed: () => connection.closed() };
    }
  }, {
    dial: (claim, tell) => dial(claim, {
      ...tell,
      opened: carrier => tell.opened({ ...carrier, send(bytes, left) { add(count.in, bytes); carrier.send(bytes, left); } }),
      message(bytes) { add(count.out, bytes ?? []); tell.message(bytes); }
    })
  });
  const host = createDoors(time as unknown as ReturnType<typeof twoClocks>);
  if (more.view) host.state.change({ name: "v".repeat(more.view) });
  remote.takeDoor(host.access.relay);
  t.after(() => remote.stop());
  remote.start();
  return { remote, log, state: host.state, online: () => until(() => remote.state === "connected", "the service is connected") };
}

const privateStart = Buffer.from("302e020100300506032b656e04220420", "hex");
const bytesOf = (data: Uint8Array) => Uint8Array.from(data) as Bytes;
async function recordOf({ key, knock }: Browser): Promise<BrowserRecord> {
  const raw = key.export({ format: "der", type: "pkcs8" }).subarray(-32);
  return {
    keys: { privateKey: await crypto.subtle.importKey("pkcs8", Buffer.concat([privateStart, raw]), { name: "X25519" }, false, ["deriveBits"]), publicKey: bytesOf(publicOf(key)) },
    servicePublic: bytesOf(publicOf(exchangeKey(serviceSeed))), workspace: room.workspace, knock: knock.toString("base64url"), browser: "0123456789abcdef0123456789abcdef"
  };
}
// The live source of the page with its own way back after an end, over a WebSocket of `ws`.
export async function openTab(t: Owner, router: Router, who: Browser, time: Time, count = noCount()) {
  const seen: (Connection & { at: number })[] = [];
  const views: string[] = [];
  const record = await recordOf(who);
  const page = { querySelectorAll: (query: string) => [{ getAttribute: () => query.includes("agentrelay-relay") ? `wss://${name}` : room.workspace }] } as unknown as Document;
  const source = openRemote({
    receive(frame) {
      if (frame.type === "snapshot") views.push(frame.view.name);
      return "ok";
    },
    current: () => null, subscribe: () => () => {}, clear() {}
  }, undefined, {
    framed: () => false, able: () => true, page: () => page, record: async () => record, open: openBrowserEnd, ...time, random: Math.random, onWake: () => () => {},
    socket(address, names) {
      assert.equal(address, `wss://${name}`);
      // The types of ws do not name servername.
      const network = { ca: router.cert, servername: name };
      const socket = new WebSocket(`wss://127.0.0.1:${router.port}/`, names, { headers: { Host: name, Origin: `https://${name}` }, perMessageDeflate: false, ...network });
      t.after(() => socket.terminate());
      socket.on("error", () => {});
      socket.on("message", data => add(count.out, data as Buffer));
      const send = socket.send.bind(socket) as (bytes: Uint8Array) => void;
      return Object.assign(socket, { send(bytes: Uint8Array) { add(count.in, bytes); send(bytes); } }) as unknown as globalThis.WebSocket;
    }
  });
  source.watchConnection(next => { seen.push({ ...next, at: performance.now() }); });
  t.after(() => source.close());
  const online = () => seen.at(-1)!.state === "online";
  return { source, seen, views, get online() { return online(); }, live: () => until(online, `the page of ${who.name} is live, not ${JSON.stringify(seen.at(-1))}`) };
}
export type Tab = Awaited<ReturnType<typeof openTab>>;

export async function until(ready: () => boolean, what: string, ms = 20_000) {
  const from = performance.now();
  while (!ready()) {
    assert.ok(performance.now() - from < ms, what);
    await new Promise(done => setTimeout(done, 5));
  }
}
