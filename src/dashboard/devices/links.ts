import { once } from "node:events";
import { connect, createServer, type Server, type TLSSocket } from "node:tls";
import { z } from "zod";
import type { Machine } from "../../../dashboard/src/contracts.js";
import { localAddress } from "../../lan-peer.js";
import { receive, send } from "../../wire.js";
import { peerFingerprint, protocol, type DeviceIdentity } from "./identity.js";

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
  z.strictObject({ op: z.literal("data"), sequence: z.int().positive(), body: z.unknown() })
]);

export type Self = { machine: string; name: string; platform: Machine["platform"] };
export type Presented = Omit<z.infer<typeof hello>, "op" | "port"> & {
  // Proven by the TLS handshake. Everything else is only claimed.
  fingerprint: string;
  host: string;
  port: number | null;
  dialed: boolean;
};
export type Hooks = {
  // Decides from stored trust alone. Called for every peer that says hello.
  present(peer: Presented): "trusted" | "pending";
  up(machine: string): void;
  down(machine: string): void;
  message(machine: string, body: unknown): void;
  replay(machine: string): void;
};
type Link = { socket: TLSSocket; dialed: boolean; since: number; up: boolean; sent: number; received: number };
// Two machines that dial each other do so within this time of one another.
const crossingMs = 10_000;
// From the first byte to a link. A slow peer cannot hold a connection open.
const settleMs = 5000;

// Mutually pinned TLS 1.3 connections to trusted machines. A machine counts
// as connected only after both ends have said that they trust the other.
export class Links {
  private server?: Server;
  private port = 0;
  private closed = false;
  private readonly links = new Map<string, Link>();
  private readonly live = new Set<string>();
  private readonly dialing = new Set<string>();
  // Every open socket with the deadline for becoming a link.
  private readonly sockets = new Map<TLSSocket, NodeJS.Timeout>();

  constructor(
    private readonly identity: DeviceIdentity,
    private readonly self: Self,
    private readonly address: string,
    private readonly clock: () => number,
    private readonly hooks: Hooks
  ) {
    if (!localAddress(address)) throw Error("Private IPv4 address required");
  }

  private options() {
    // No certificate authority is involved. present() compares the proven
    // public key with the pin before any application frame is accepted.
    return {
      key: this.identity.key, cert: this.identity.cert,
      minVersion: "TLSv1.3" as const, maxVersion: "TLSv1.3" as const,
      ALPNProtocols: [protocol], rejectUnauthorized: false
    };
  }

  async listen(port: number) {
    const server = createServer({ ...this.options(), requestCert: true, handshakeTimeout: 5000 },
      socket => this.attach(socket, false, null));
    server.maxConnections = 16;
    server.listen(port, this.address);
    try {
      await once(server, "listening");
    } catch (error) {
      server.close();
      throw error;
    }
    server.on("error", () => {});
    const bound = server.address();
    if (!bound || typeof bound === "string") throw Error("No listener");
    this.server = server;
    return this.port = bound.port;
  }

  // False when that route is already in use. settle runs once when the
  // connection is gone and tells whether it ever carried a link.
  dial(host: string, port: number, settle: (linked: boolean) => void = () => {}) {
    const route = host + ":" + port;
    if (this.closed || this.dialing.has(route) || !localAddress(host) ||
        !Number.isInteger(port) || port < 1 || port > 65535) return false;
    this.dialing.add(route);
    // As in LanPeer, the chosen interface is also the source address.
    const target = { ...this.options(), host, port, localAddress: this.address };
    const socket = connect(target);
    const state = { linked: false };
    this.track(socket);
    socket.on("error", () => socket.destroy());
    socket.once("secureConnect", () => this.attach(socket, true, port, state));
    socket.once("close", () => {
      this.dialing.delete(route);
      if (!this.closed) settle(state.linked);
    });
    return true;
  }

  private track(socket: TLSSocket) {
    const late = setTimeout(() => socket.destroy(), settleMs).unref();
    this.sockets.set(socket, late);
    socket.once("close", () => {
      clearTimeout(late);
      this.sockets.delete(socket);
    });
  }

  private attach(socket: TLSSocket, dialed: boolean, dialedPort: number | null, state = { linked: false }) {
    const fingerprint = peerFingerprint(socket);
    const host = socket.remoteAddress ?? "";
    if (this.closed || !fingerprint || fingerprint === this.identity.fingerprint ||
        socket.alpnProtocol !== protocol || !localAddress(host)) return socket.destroy();
    if (!dialed) this.track(socket);
    let machine = "";
    let link: Link | undefined;
    let refused = false;
    socket.once("close", () => {
      if (!link || this.links.get(machine) !== link) return;
      this.links.delete(machine);
      if (this.live.delete(machine) && !this.closed) this.hooks.down(machine);
    });
    receive(socket, raw => {
      if (refused) return;
      if (!link) {
        const { op: _, port, ...peer } = hello.parse(raw);
        if (peer.machine === this.self.machine) return socket.destroy();
        const verdict = this.hooks.present({ ...peer, fingerprint, host, dialed, port: dialedPort ?? (port || null) });
        if (verdict === "trusted") link = this.adopt(peer.machine, socket, dialed);
        if (!link) {
          refused = true;
          send(socket, { op: "pending" });
          return socket.end();
        }
        machine = peer.machine;
        return send(socket, { op: "ready" });
      }
      // A revoked or replaced link takes nothing more from its socket.
      if (this.links.get(machine) !== link) return socket.destroy();
      const next = frame.parse(raw);
      if (!link.up) {
        if (next.op !== "ready") return socket.destroy();
        link.up = state.linked = true;
        clearTimeout(this.sockets.get(socket));
        socket.setKeepAlive(true, 30_000);
        if (!this.live.has(machine)) {
          this.live.add(machine);
          this.hooks.up(machine);
        }
        return;
      }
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

  private adopt(machine: string, socket: TLSSocket, dialed: boolean): Link | undefined {
    const current = this.links.get(machine);
    // When both ends dial at once, both keep the connection that the
    // smaller machine id opened. Otherwise the peer has lost the older
    // connection, so the newer one wins.
    if (current && current.dialed !== dialed && dialed !== (this.self.machine < machine) &&
        this.clock() - current.since < crossingMs) return undefined;
    const link = { socket, dialed, since: this.clock(), up: false, sent: 0, received: 0 };
    this.links.set(machine, link);
    current?.socket.destroy();
    return link;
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
    if (link.socket.writableLength > queuedBytes) {
      link.socket.destroy();
      return false;
    }
    link.sent++;
    link.socket.write(text + "\n");
    return true;
  }

  connected(machine: string) {
    return this.live.has(machine);
  }

  // Ends trust in an open connection at once. Reports nothing back.
  drop(machine: string) {
    const link = this.links.get(machine);
    this.links.delete(machine);
    link?.socket.destroy();
    return this.live.delete(machine);
  }

  close() {
    this.closed = true;
    this.server?.close();
    for (const socket of this.sockets.keys()) socket.destroy();
  }
}
