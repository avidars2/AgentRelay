// Two computers of one operator on this one: real keys, real TLS on loopback, real received folders below
// ignored/. The rest of the service is a stand-in, so a test decides what the rules say.
import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:net";
import type { TestContext } from "node:test";
import { connect, createServer, type TLSSocket } from "node:tls";
import type { TransferRow } from "../dashboard/src/shared/transfer.js";
import type { DeviceOptions, TakeFiles } from "../src/dashboard/devices/index.js";
import { deviceIdentity, filesProtocol, newIdentitySecret, protocol } from "../src/dashboard/devices/identity.js";
import { listParts } from "../src/dashboard/transfer/contract.js";
import type { Received } from "../src/dashboard/transfer/received.js";
import { createTalk, offeredOf, type Came, type Channel, type Host, type Out, type TalkOptions } from "../src/dashboard/transfer/talk.js";
import type { Frame, Offered } from "../src/dashboard/transfer/wire.js";
import { device, confirmed, gone, linked, loopback, scripted, station, trustScripted, until, type Station } from "./ar4-devices-kit.js";
import { ready } from "./ar7-received-kit.js";

export const long = { timeout: 60_000 };
export const chats = { from: "a".repeat(32), to: "b".repeat(32) };
export const plain = (...names: string[]): TransferRow[] => names.map(name => ({ kind: "file", parts: [name], bytes: 4 }));
export const out = (machine: string, rows: TransferRow[] = plain("river.png"), more: Partial<Out> = {}): Out => ({
  machine, id: crypto.randomUUID(), ...chats, kind: rows.length === 1 ? "file" : "files", first: rows[0]?.parts[0] ?? "Rock", rows, ...more });

type Fake = Pick<Received, "check" | "accept" | "drop" | "rest" | "fits" | "parts">;
// A received folder that takes everything at once, for tests that are about something else.
export function anyFolder(): Fake & { all: { id: string; machine: string; transfer: string; state: string }[]; rested: string[] } {
  const all: { id: string; machine: string; transfer: string; state: string }[] = [], rested: string[] = [];
  return {
    all, rested, parts: () => all as never, rest: id => { rested.push(id); }, fits: () => null,
    check: async () => ({ state: "ready", path: "/received", problem: null, near: [], cloud: false, reserve: 0, free: 1e12 }),
    accept: async ({ machine, transfer }) => { const id = crypto.randomUUID(); all.push({ id, machine, transfer, state: "open" }); return { ok: true, id }; },
    drop: async id => { all.splice(all.findIndex(part => part.id === id), 1); return { ok: true, strange: [] }; }
  };
}

export async function computer(t: TestContext, name: string, more: Partial<Omit<TalkOptions, "devices" | "host">> & { host?: Partial<Host>; device?: Partial<DeviceOptions> } = {}) {
  const self = station(t, name, more.device), { host: rules, device: _, received = anyFolder(), ...options } = more;
  const begun: { channel: Channel; offered: Offered; rows: TransferRow[] | null }[] = [];
  // came: what this computer stored, by machine and id. going: what goes out.
  const came = new Map<string, Came & { part: string }>(), going = new Map<string, { machine: string; key: string }>(), asked: string[] = [];
  const state = { counts: true };
  self.create();
  const host: Host = {
    counts: machine => state.counts && self.devices.proven(machine) && !!self.row(machine)?.connected,
    takes: () => null, may: (_, { id }) => { asked.push(id); return null; }, rests: async () => {}, leaves: () => null,
    came: (machine, id) => came.get(machine + id) ?? null, going: id => going.get(id) ?? null,
    add(machine, key, offered, _, part) {
      if (came.has(machine + offered.id)) return false;
      came.set(machine + offered.id, { key, offered, state: "paused", done: 0, digest: null, part });
      return true;
    },
    begin(channel, offered, rows) {
      begun.push({ channel, offered, rows });
      const mine = came.get(channel.machine + offered.id)!;
      mine.state = "running";
      channel.wire.closed.addEventListener("abort", () => { if (mine.state === "running") mine.state = "paused"; });
    },
    over: () => {}, overHeard: () => {},
    ...rules
  };
  // The keys of all connections that the links handed on. Whoever should not get so far is not in here.
  const handed: string[] = [], devices = Object.create(self.devices, { takeFiles: { value: (take: TakeFiles) => self.devices.takeFiles(opened => { handed.push(opened.key); take(opened); }) } }) as typeof self.devices;
  const talk = createTalk({ devices, received, host, ...options });
  t.after(() => talk.close());
  await self.devices.start();
  return Object.assign(self, { talk, handed, begun, came, going, asked, state, received,
    // As if the operator had allowed it.
    allow(what: Out) { going.set(what.id, { machine: what.machine, key: self.devices.keyOf(what.machine)! }); return what; } });
}
export type Computer = Awaited<ReturnType<typeof computer>>;

// b always makes the link, so a has to ask it to come.
export async function linkFrom(b: Station, a: Station) {
  assert.equal(b.devices.dial(loopback, a.devices.port()!), true);
  await until(() => a.row(b.id)?.presentedFingerprint && b.row(a.id)?.presentedFingerprint, "both keys");
  // The visit of a comes to nothing, because b does not trust it yet.
  confirmed(await a.devices.act(device(b.id, "trust", b.fingerprint)));
  await until(() => a.timers.waiting.size === 1, "the end of that visit");
  confirmed(await b.devices.act(device(a.id, "trust", a.fingerprint)));
  await linked(a, b);
}
export async function couple(t: TestContext, one: Parameters<typeof computer>[2] = {}, other: Parameters<typeof computer>[2] = {}) {
  const a = await computer(t, "Studio", one), b = await computer(t, "Laptop", other);
  await linkFrom(b, a);
  assert.deepEqual([a.devices.filesRoute(b.id), b.devices.filesRoute(a.id)], ["wait", "dial"]);
  return { a, b };
}

// Frames as a hostile computer writes them: any kind, any length, any text.
export function raw(body: string | Buffer, { kind = 1, length = Buffer.byteLength(body) } = {}) {
  const head = Buffer.alloc(5);
  head[0] = kind;
  head.writeUInt32BE(length, 1);
  return Buffer.concat([head, Buffer.from(body)]);
}
// A test says what it waited for, and does not wait until its own time is over.
async function soon<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([work, new Promise<never>((_, fail) => { timer = setTimeout(() => fail(Error("Waited too long for " + what)), 15_000); })]); } finally { clearTimeout(timer); }
}
export function talker(socket: TLSSocket) {
  let rest = Buffer.alloc(0);
  const heard: Frame[] = [], waiting: (() => void)[] = [];
  socket.on("error", () => {});
  socket.on("data", chunk => {
    rest = Buffer.concat([rest, chunk]);
    while (rest.length >= 5 && rest.length >= 5 + rest.readUInt32BE(1)) {
      const end = 5 + rest.readUInt32BE(1);
      heard.push(JSON.parse(rest.toString("utf8", 5, end)) as Frame);
      rest = rest.subarray(end);
    }
    for (const go of waiting.splice(0)) go();
  });
  const closed = gone(socket);
  let read = 0;
  const hear = async (): Promise<Frame | null> => {
    while (read >= heard.length) {
      if (socket.destroyed) return null;
      await soon(Promise.race([closed, new Promise<void>(done => waiting.push(done))]), "a word");
    }
    return heard[read++]!;
  };
  // The first frame that is not only a sign of work.
  const answer = () => soon((async () => { for (;;) { const next = await hear(); if (next?.op !== "working") return next; } })(), "an answer");
  const say = (...frames: object[]) => { for (const frame of frames) socket.write(raw(JSON.stringify(frame))); };
  return { socket, heard, hear, answer, say, get closed() { return soon(closed, "the end"); } };
}

// A connection for files that was made by hand with this key.
export async function filesTo(to: Computer, secret: string) {
  const identity = await deviceIdentity(secret);
  const socket = connect({ host: loopback, port: to.devices.port()!, key: identity.key, cert: identity.cert, minVersion: "TLSv1.3", ALPNProtocols: [filesProtocol], rejectUnauthorized: false });
  const talking = talker(socket);
  await Promise.race([once(socket, "secureConnect"), talking.closed]);
  return talking;
}

// A computer that the operator trusts and that does what it likes. It has its own key and speaks byte by byte.
export async function stranger(to: Computer, options: { secret?: string; machine?: string } = {}) {
  const peer = await scripted(to.devices.port()!, options);
  await trustScripted(to, peer);
  let link = await peer.open();
  const linkUp = async () => {
    assert.deepEqual(await link.hear(), { op: "ready" });
    link.say({ op: "ready" });
    await until(() => to.row(peer.machine)?.connected, "the link of the stranger");
  };
  await linkUp();
  let sequence = 0;
  const files = (secret = peer.secret) => filesTo(to, secret);
  return {
    ...peer, files, get link() { return link; },
    // A message over the link that is there anyway.
    tell: (body: object) => link.say({ op: "data", sequence: ++sequence, body }),
    async told(): Promise<Record<string, unknown>> { for (;;) { const next = await link.hear() as { op: string; body?: Record<string, unknown> } | null; if (!next) throw Error("The link ended"); if (next.op === "data") return next.body!; } },
    async relink() { link = await peer.open(); sequence = 0; await linkUp(); }
  };
}
export const offerOf = (rows: TransferRow[] = plain("river.png"), more: Partial<Offered> = {}): Offered => ({ ...offeredOf(out("", rows)), ...more });
export const lists = (rows: TransferRow[]) => listParts(rows).map(part => ({ op: "list", part }));

// A computer that this one dials. It keeps its port when another one with another key takes its place.
export async function server(t: TestContext, port = 0, secret = newIdentitySecret(), names = [protocol, filesProtocol]) {
  const identity = await deviceIdentity(secret), taken: TLSSocket[] = [];
  const listener = createServer({ key: identity.key, cert: identity.cert, minVersion: "TLSv1.3", requestCert: true, rejectUnauthorized: false, ALPNProtocols: names }, socket => {
    socket.on("error", () => {});
    taken.push(socket);
  });
  let connections = 0;
  (listener as Server).on("connection", () => { connections++; });
  listener.on("tlsClientError", () => {});
  listener.listen(port, loopback);
  await once(listener, "listening");
  t.after(() => { listener.close(); for (const socket of taken) socket.destroy(); });
  return { listener, taken, identity, secret, get port() { return (listener.address() as { port: number }).port; }, get connections() { return connections; } };
}
export { confirmed, device, ready, until };
