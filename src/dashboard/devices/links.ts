import { once } from "node:events";
import { createServer as createListener, type Server as Listener, type Socket } from "node:net";
import { connect, createServer, type TLSSocket } from "node:tls";
import { z } from "zod";
import type { Machine } from "../../../dashboard/src/contracts.js";
import { localAddress } from "../../lan-peer.js";
import { receive, send } from "../../wire.js";
import { filesProtocol, peerFingerprint, protocol, type DeviceIdentity } from "./identity.js";

const frameBytes = 32_768;
const queuedBytes = 1_048_576;
// Shown to an operator before any trust exists. No control or format characters.
export const machineName = z.string().regex(/^[^\p{C}]{1,64}$/u);
const hello = z.strictObject({
  op: z.literal("hello"),
  machine: z.string().regex(/^[a-f0-9]{32}$/),
  name: machineName,
  platform: z.enum(["macOS", "Windows", "Linux"]).nullable(),
  // Where the peer listens, or 0. A hint for dialing back, never an identity.
  port: z.int().min(0).max(65535)
});
const frame = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("ready") }),
  z.strictObject({ op: z.literal("pending") }),
  // Sent on a quiet link. The other end must answer, or it is gone.
  z.strictObject({ op: z.literal("beat") }),
  z.strictObject({ op: z.literal("alive") }),
  z.strictObject({ op: z.literal("data"), sequence: z.int().positive(), body: z.unknown() })
]);

export type Self = { machine: string; name: string; platform: Machine["platform"] };
export type Presented = Omit<z.infer<typeof hello>, "op" | "port"> & {
  // Proven by the TLS handshake. Everything else is only claimed.
  fingerprint: string;
  host: string;
  port: number | null;
  dialed: boolean;
  // This side chose the route itself, not a hint from the network.
  solicited: boolean;
};
export type Refusal = "keyless" | "handshake" | "crowded";
export type Hooks = {
  // An address that a paired machine used last. Its connections have their
  // own places, which other addresses cannot take.
  expected(host: string): boolean;
  // A key that the operator approved and that still counts.
  known(fingerprint: string): boolean;
  refused(kind: Refusal): void;
  // Decides from stored trust alone. Called for every peer that says hello.
  present(peer: Presented): "trusted" | "pending";
  up(machine: string): void;
  down(machine: string): void;
  message(machine: string, body: unknown): void;
  replay(machine: string): void;
};
// A connection for one transfer. machine comes from the key that the handshake proved, never from a
// frame. agreed: the first frames were fine, so it is under the limits of the transfers from now on.
// Until then it has the time and the places of a connection that is not a link yet.
export type FileSocket = { machine: string; key: string; socket: TLSSocket; agreed(): void };
export type TakeFiles = (opened: FileSocket) => void;
type Link = {
  // The key that this link was proven with, and the address it was made to when this side dialed.
  key: string; route: { host: string; port: number } | null;
  // The connections for files that live only as long as this link. dials: those that this side made.
  files: Set<TLSSocket>; dials: number;
  socket: TLSSocket; dialed: boolean; since: number; up: boolean; sent: number; received: number;
  // Runs out when the other end says nothing. asked: a beat is unanswered.
  quiet?: NodeJS.Timeout; asked: boolean;
};
// One open connection, from accept or dial until it is closed.
type Slot = {
  socket: Socket;
  late: NodeJS.Timeout;
  // Whose places it uses while it is not a link. Null when it uses none.
  group: string | null;
  // Shares the places for addresses that no paired machine is known to use.
  shared: boolean;
  // When it was opened, in milliseconds of a clock that never goes back.
  since: number;
};
// Two machines that dial each other do so within this time of one another.
const crossingMs = 10_000;
// From accept or dial to a link. A silent or slow peer cannot hold a connection open.
const settleMs = 5000;
// Inbound connections that are not a link yet: from one address or for one
// approved key, and from all unknown addresses together.
const maxPerGroup = 4;
const maxShared = 16;
// A handshake with an approved key looks like any other until it ends. So no
// other address can end one that is this young, and more than maxShared may
// be open for that long.
const handshakeMs = 2000;
const maxYoung = 256;
const maxDials = 96;
// Connections for files that this side made to one machine, open or on their way: two transfers, and one that
// takes the place of a connection that the other end knows is gone.
const maxFileDials = 3;

type Place = Pick<Slot, "group" | "shared" | "since">;
// The connection that must go after this one was added. An address over its
// own limit loses its oldest. When the shared places run out, the address
// that holds the most gives one up, but only one that had its time for a
// handshake. Only when all of maxYoung are younger is the added one refused.
export function crowdedOut<T extends Place>(places: Iterable<T>, { group: added }: T, now: number): T | undefined {
  const waiting = [...places].filter(place => place.group !== null);
  const of = (group: string | null) => waiting.filter(place => place.group === group);
  if (of(added).length > maxPerGroup) return of(added)[0];
  const shared = waiting.filter(place => place.shared);
  if (shared.length <= maxShared) return undefined;
  const settled = shared.filter(place => now - place.since >= handshakeMs);
  if (!settled.length) return shared.length > maxYoung ? shared.at(-1) : undefined;
  return settled.reduce((most, next) => of(next.group).length > of(most.group).length ? next : most);
}

// Mutually pinned TLS 1.3 connections to trusted machines. A machine counts
// as connected only after both ends have said that they trust the other.
export class Links {
  private server?: Listener;
  private port = 0;
  private closed = false;
  private readonly links = new Map<string, Link>();
  private readonly live = new Set<string>();
  private readonly dialing = new Set<string>();
  // Oldest first.
  private readonly slots = new Set<Slot>();

  constructor(
    private readonly identity: DeviceIdentity,
    private readonly self: Self,
    private readonly address: string,
    private readonly clock: () => number,
    private readonly hooks: Hooks,
    private readonly idleMs = 60_000,
    // Without it no connection for files is offered or taken.
    private readonly takeFiles?: TakeFiles
  ) {
    if (!localAddress(address)) throw Error("Private IPv4 address required");
  }

  private options(names: string[]) {
    // No certificate authority is involved. present() compares the proven
    // public key with the pin before any application frame is accepted.
    return {
      key: this.identity.key, cert: this.identity.cert,
      minVersion: "TLSv1.3" as const, maxVersion: "TLSv1.3" as const,
      ALPNProtocols: names, rejectUnauthorized: false
    };
  }

  async listen(port: number) {
    // TLS runs behind a plain listener, so a connection is counted and has
    // its deadline before it has sent anything.
    const arriving = new Map<string, Slot>();
    const route = (socket: Socket) => socket.remoteAddress + ":" + socket.remotePort;
    const secure = createServer({ ...this.options(this.takeFiles ? [protocol, filesProtocol] : [protocol]), requestCert: true, handshakeTimeout: settleMs }, socket => {
      const slot = arriving.get(route(socket));
      if (slot && this.takeFiles && socket.alpnProtocol === filesProtocol) this.attachFiles(socket, slot, null, this.takeFiles);
      else if (slot) this.attach(socket, slot, null);
      else socket.destroy();
    });
    secure.on("tlsClientError", (_, socket) => {
      if (!this.closed) this.hooks.refused("handshake");
      socket.destroy();
    });
    const server = createListener(socket => {
      const host = socket.remoteAddress ?? "";
      socket.on("error", () => socket.destroy());
      if (this.closed || !localAddress(host)) return socket.destroy();
      const key = route(socket);
      const slot = this.track(socket, "host " + host, !this.hooks.expected(host));
      arriving.set(key, slot);
      socket.once("close", () => { if (arriving.get(key) === slot) arriving.delete(key); });
      this.makeRoom(slot);
      if (!socket.destroyed) secure.emit("connection", socket);
    });
    server.listen(port, this.address);
    try {
      await once(server, "listening");
    } catch (error) {
      server.close();
      throw error;
    }
    // Running out of file handles, for example. The next accept may work.
    server.on("error", () => {});
    const bound = server.address();
    if (!bound || typeof bound === "string") throw Error("No listener");
    this.server = server;
    return this.port = bound.port;
  }

  // False when that route is already in use. settle runs once when the
  // connection is gone and tells whether it ever carried a link.
  dial(host: string, port: number, solicited = true, settle: (linked: boolean) => void = () => {}) {
    const route = host + ":" + port;
    if (this.closed || this.dialing.has(route) || this.dialing.size >= maxDials || !localAddress(host) ||
        !Number.isInteger(port) || port < 1 || port > 65535) return false;
    this.dialing.add(route);
    // As in LanPeer, the chosen interface is also the source address.
    const target = { ...this.options([protocol]), host, port, localAddress: this.address };
    const socket = connect(target);
    const state = { linked: false };
    const slot = this.track(socket, null, false);
    socket.on("error", () => socket.destroy());
    socket.once("secureConnect", () => this.attach(socket, slot, { host, port, solicited, state }));
    socket.once("close", () => {
      this.dialing.delete(route);
      if (!this.closed) settle(state.linked);
    });
    return true;
  }

  // Whether this side dialed the link that is up, so it can dial for files too. Null without a link.
  filesRoute(machine: string): "dial" | "wait" | null {
    const link = this.links.get(machine);
    return !link?.up ? null : link.route ? "dial" : "wait";
  }

  // To the address of the present link and nowhere else. Not in dialing, or the link could not come back
  // while this one is open. Null when it did not come about or the other end is somebody else.
  dialFiles(machine: string): Promise<FileSocket | null> {
    const link = this.links.get(machine), route = link?.route;
    if (this.closed || !link?.up || !route || link.dials >= maxFileDials) return Promise.resolve(null);
    link.dials++;
    return new Promise(done => {
      const target = { ...this.options([filesProtocol]), ...route, localAddress: this.address };
      const socket = connect(target);
      const slot = this.track(socket, null, false);
      socket.on("error", () => socket.destroy());
      socket.once("secureConnect", () => this.attachFiles(socket, slot, machine, done));
      socket.once("close", () => { link.dials--; done(null); });
    });
  }

  // Nothing is read here. Whoever is not the machine of a link that is up now, with the key of that link, is gone
  // before a frame could be read. The operator sees no machine and no warning of it, only the counts of refused ones.
  private attachFiles(socket: TLSSocket, slot: Slot, expected: string | null, take: TakeFiles) {
    slot.socket = socket;
    const key = peerFingerprint(socket);
    const [machine, link] = [...this.links].find(([, { key: held, up }]) => up && held === key) ?? [];
    if (this.closed || !key || !machine || !link || expected !== null && machine !== expected || !this.hooks.known(key) ||
        socket.alpnProtocol !== filesProtocol || !localAddress(socket.remoteAddress ?? "")) return socket.destroy();
    if (slot.group) {
      // Places of their own, so they never push out the link itself.
      Object.assign(slot, { group: "files " + key, shared: false });
      this.makeRoom(slot);
      if (socket.destroyed) return;
    }
    link.files.add(socket);
    socket.once("close", () => { link.files.delete(socket); });
    take({ machine, key, socket, agreed: () => {
      clearTimeout(slot.late);
      slot.group = null;
    } });
  }

  // A connection for files never outlives the link that vouched for it.
  private end(link: Link) {
    link.socket.destroy();
    for (const socket of [...link.files]) socket.destroy();
  }

  private track(socket: Socket, group: string | null, shared: boolean) {
    const slot: Slot = { socket, group, shared, since: performance.now(), late: setTimeout(() => slot.socket.destroy(), settleMs).unref() };
    this.slots.add(slot);
    socket.once("close", () => {
      clearTimeout(slot.late);
      this.slots.delete(slot);
    });
    return slot;
  }

  private makeRoom(slot: Slot) {
    for (;;) {
      const out = crowdedOut(this.slots, slot, performance.now());
      if (!out) return;
      this.slots.delete(out);
      this.hooks.refused("crowded");
      out.socket.destroy();
    }
  }

  private attach(socket: TLSSocket, slot: Slot,
    dialed: { host: string; port: number; solicited: boolean; state: { linked: boolean } } | null) {
    slot.socket = socket;
    const fingerprint = peerFingerprint(socket);
    const host = socket.remoteAddress ?? "";
    if (!fingerprint && !this.closed) this.hooks.refused("keyless");
    if (this.closed || !fingerprint || fingerprint === this.identity.fingerprint ||
        socket.alpnProtocol !== protocol || !localAddress(host)) return socket.destroy();
    if (slot.group && this.hooks.known(fingerprint)) {
      // An approved key is proven. Strangers no longer compete for its place.
      Object.assign(slot, { group: "key " + fingerprint, shared: false });
      this.makeRoom(slot);
      if (socket.destroyed) return;
    }
    let machine = "";
    let link: Link | undefined;
    let refused = false;
    socket.once("close", () => {
      if (!link) return;
      clearTimeout(link.quiet);
      this.end(link);
      if (this.links.get(machine) !== link) return;
      this.links.delete(machine);
      if (this.live.delete(machine) && !this.closed) this.hooks.down(machine);
    });
    receive(socket, raw => {
      if (refused) return;
      if (!link) {
        const { op: _, port, ...peer } = hello.parse(raw);
        if (peer.machine === this.self.machine) return socket.destroy();
        const verdict = this.hooks.present({ ...peer, fingerprint, host, dialed: !!dialed,
          solicited: !!dialed?.solicited, port: dialed?.port ?? (port || null) });
        if (verdict === "trusted") link = this.adopt(peer.machine, socket, fingerprint, dialed);
        if (!link) {
          refused = true;
          send(socket, { op: "pending" });
          return socket.end();
        }
        machine = peer.machine;
        slot.group = null;
        return send(socket, { op: "ready" });
      }
      // A revoked or replaced link takes nothing more from its socket.
      if (this.links.get(machine) !== link) return socket.destroy();
      const next = frame.parse(raw);
      link.asked = false;
      link.quiet?.refresh();
      if (!link.up) {
        if (next.op !== "ready") return socket.destroy();
        link.up = true;
        if (dialed) dialed.state.linked = true;
        clearTimeout(slot.late);
        this.watch(link);
        socket.setKeepAlive(true, 30_000);
        if (!this.live.has(machine)) {
          this.live.add(machine);
          this.hooks.up(machine);
        }
        return;
      }
      if (next.op === "beat") return void this.write(link, '{"op":"alive"}');
      if (next.op === "alive") return;
      if (next.op !== "data") return socket.destroy();
      if (next.sequence !== link.received + 1) {
        this.hooks.replay(machine);
        return socket.destroy();
      }
      link.received = next.sequence;
      this.hooks.message(machine, next.body);
    }, frameBytes);
    send(socket, { op: "hello", ...this.self, port: this.port });
  }

  private adopt(machine: string, socket: TLSSocket, key: string, to: { host: string; port: number } | null): Link | undefined {
    const dialed = to !== null;
    const current = this.links.get(machine);
    // When both ends dial at once, both keep the connection that the
    // smaller machine id opened. Otherwise the peer has lost the older
    // connection, so the newer one wins.
    if (current && current.dialed !== dialed && dialed !== (this.self.machine < machine) &&
        this.clock() - current.since < crossingMs) return undefined;
    const link: Link = { key, route: to && { host: to.host, port: to.port }, files: new Set(), dials: 0,
      socket, dialed, since: this.clock(), up: false, sent: 0, received: 0, asked: false };
    this.links.set(machine, link);
    if (current) this.end(current);
    return link;
  }

  // Only frames from the other end count, so writing into a dead connection
  // does not keep it open.
  private watch(link: Link) {
    link.quiet = setTimeout(() => {
      if (link.asked || !this.write(link, '{"op":"beat"}')) return link.socket.destroy();
      link.asked = true;
      link.quiet?.refresh();
    }, this.idleMs).unref();
  }

  private write(link: Link, text: string) {
    if (link.socket.writableLength > queuedBytes) {
      link.socket.destroy();
      return false;
    }
    link.socket.write(text + "\n");
    return true;
  }

  // True means written to an open link. It is not a delivery receipt.
  send(machine: string, body: unknown) {
    const link = this.links.get(machine);
    if (!link?.up || link.socket.destroyed) return false;
    let text: string | undefined;
    try {
      text = JSON.stringify({ op: "data", sequence: link.sent + 1, body });
    } catch {
      return false;
    }
    if (!text || Buffer.byteLength(text) >= frameBytes) return false;
    if (!this.write(link, text)) return false;
    link.sent++;
    return true;
  }

  connected(machine: string) {
    return this.live.has(machine);
  }

  // Also while the other end has not answered yet. Its key is proven.
  holds(machine: string) {
    return this.links.has(machine);
  }

  // Ends trust in an open connection at once. Reports nothing back.
  drop(machine: string) {
    const link = this.links.get(machine);
    this.links.delete(machine);
    if (link) this.end(link);
    return this.live.delete(machine);
  }

  close() {
    this.closed = true;
    this.server?.close();
    // Nothing waits for the other end to let go.
    for (const slot of [...this.slots]) slot.socket.destroy();
  }
}
