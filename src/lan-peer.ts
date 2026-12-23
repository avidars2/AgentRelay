import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { isIPv4 } from "node:net";
import { connect, createServer, type TLSSocket, type Server } from "node:tls";
import { generate } from "selfsigned";
import { z } from "zod";
import { receive, send } from "./wire.js";

export function localAddress(address: string) {
  return isIPv4(address) &&
    /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
}

const protocol = "agentrelay-ar5";
const frame = z.strictObject({
  op: z.enum(["ping", "ack", "rejected"]),
  sequence: z.int().positive()
});

export async function identity() {
  const pair = await generate([{ name: "commonName", value: protocol }], {
    algorithm: "sha256", keySize: 2048,
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true },
      { name: "extKeyUsage", clientAuth: true, serverAuth: true }
    ]
  });
  return {
    key: pair.private, cert: pair.cert,
    pin: new X509Certificate(pair.cert).fingerprint256.replaceAll(":", "").toLowerCase()
  };
}

type Credentials = Awaited<ReturnType<typeof identity>>;
export type Coordination = {
  waitForPin: boolean;
  message: (data: unknown) => void;
};

type Notice = (event: string, sequence?: number) => void;

// One short-lived pairing. Losing the replay counters also discards the keys.
export class LanPeer {
  private server?: Server;
  private waiting?: TLSSocket;
  private socket?: TLSSocket;
  private dialing?: TLSSocket;
  private pin?: string;
  private revoked = new Set<string>();
  private confirmed = false;
  private sent = 0;
  private received = 0;
  private pending?: number;
  private route?: { host: string, port: number };
  private retry?: NodeJS.Timeout;
  private retries = 0;
  private lastContact?: number;
  private readonly end = setTimeout(() => this.close(), 7_200_000).unref();
  private closed = false;

  constructor(
    private readonly credentials: Credentials,
    private readonly address: string,
    private readonly notice: Notice,
    private readonly coordination?: Coordination
  ) {
    if (!localAddress(address)) throw Error("Private IPv4 address required");
  }

  private options() {
    // Trust is an exact operator-supplied leaf pin on both ends. Do not
    // expose a socket to application frames before attach checks the pin.
    return {
      key: this.credentials.key, cert: this.credentials.cert,
      minVersion: "TLSv1.3" as const, maxVersion: "TLSv1.3" as const,
      ALPNProtocols: [this.coordination ? "agentrelay-ar6" : protocol], rejectUnauthorized: false
    };
  }

  pair(pin: string) {
    if (this.closed || this.pin || this.revoked.has(pin) ||
        pin === this.credentials.pin || !/^[a-f0-9]{64}$/.test(pin)) {
      throw Error("Pairing denied");
    }
    if (this.waiting && this.peerPin(this.waiting) !== pin) {
      throw Error("Peer mismatch");
    }
    this.pin = pin;
    this.notice("paired");
    if (this.waiting) {
      const socket = this.waiting;
      this.waiting = undefined;
      this.attach(socket);
      socket.resume();
    }
  }

  async listen(port = 0) {
    if (this.closed || this.server || this.route) throw Error("Already started");
    const server = createServer({
      ...this.options(), requestCert: true, handshakeTimeout: 5000
    }, socket => this.attach(socket));
    this.server = server;
    server.maxConnections = 8;
    server.listen(port, this.address);
    await once(server, "listening");
    const bound = server.address();
    if (!bound || typeof bound === "string") throw Error("No listener");
    return bound.port;
  }

  dial(host: string, port: number) {
    if (this.closed || this.server || !this.pin || this.socket || this.dialing ||
        !localAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw Error("Invalid route");
    }
    clearTimeout(this.retry);
    this.route = { host, port };
    this.retries = 0;
    this.open();
  }

  private open() {
    if (!this.pin || !this.route || this.closed || this.socket || this.dialing) return;
    const options = { ...this.options(), ...this.route, localAddress: this.address };
    const socket = connect(options);
    this.dialing = socket;
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("secureConnect", () => {
      if (socket !== this.dialing) return socket.destroy();
      this.dialing = undefined;
      this.attach(socket);
    });
    socket.once("close", () => {
      if (socket !== this.dialing) return;
      this.dialing = undefined;
      this.notice("unreachable");
      this.reconnect();
    });
  }

  private reconnect() {
    if (!this.pin || !this.route || this.closed || this.retries >= 2) return;
    this.retries++;
    this.retry = setTimeout(() => this.open(), 500 * this.retries);
  }

  private peerPin(socket: TLSSocket) {
    return socket.getPeerCertificate()?.fingerprint256?.replaceAll(":", "").toLowerCase();
  }

  private attach(socket: TLSSocket) {
    const peer = this.peerPin(socket);
    const expected = this.coordination ? "agentrelay-ar6" : protocol;
    // Permit one pending handshake while the operator checks the other
    // display. No application data is read or written before approval.
    if (this.coordination?.waitForPin && this.server && !this.pin && !this.closed &&
        !this.waiting && peer && !this.revoked.has(peer) &&
        socket.alpnProtocol === expected && localAddress(socket.remoteAddress ?? "")) {
      socket.pause();
      this.waiting = socket;
      socket.setTimeout(300_000, () => socket.destroy());
      socket.on("error", () => socket.destroy());
      socket.once("close", () => {
        if (this.waiting === socket) this.waiting = undefined;
      });
      this.notice("awaiting_pin");
      return;
    }
    if (this.closed || !this.pin || this.pin !== peer || this.socket ||
        socket.alpnProtocol !== expected || !localAddress(socket.remoteAddress ?? "")) {
      this.notice("denied");
      socket.destroy();
      return;
    }
    this.socket = socket;
    socket.setTimeout(0);
    socket.once("close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.confirmed = false;
      this.pending = undefined;
      this.notice("disconnected");
      this.reconnect();
    });
    receive(socket, raw => {
      if (socket !== this.socket || this.pin !== peer) return socket.destroy();
      if (!this.confirmed) {
        z.strictObject({ op: z.literal("ready") }).parse(raw);
        this.confirmed = true;
        this.lastContact = Date.now();
        this.notice("tls13");
        return;
      }
      if (this.coordination) {
        this.coordination.message(raw);
        this.lastContact = Date.now();
        return;
      }
      const { op, sequence } = frame.parse(raw);
      this.lastContact = Date.now();
      this.retries = 0;
      if (op === "ping") {
        if (sequence <= this.received) {
          send(socket, { op: "rejected", sequence });
          this.notice("replay", sequence);
          return;
        }
        this.received = sequence;
        send(socket, { op: "ack", sequence });
        this.notice("received", sequence);
      } else {
        if (sequence !== this.pending) return socket.destroy();
        this.pending = undefined;
        this.notice(op, sequence);
      }
    }, this.coordination ? 32768 : 256);
    send(socket, { op: "ready" });
  }

  transmit(data: object) {
    if (!this.coordination || !this.confirmed || !this.socket || !this.pin ||
        this.socket.destroyed) return false;
    send(this.socket, data);
    return true;
  }

  ping(replay = false) {
    if (this.coordination) throw Error("Probe only");
    if (!this.confirmed || !this.socket || !this.pin || this.pending || (replay && !this.sent)) {
      throw Error("Cannot send");
    }
    if (!replay) this.sent++;
    this.pending = this.sent;
    send(this.socket, { op: "ping", sequence: this.sent });
  }

  drop() {
    this.socket?.destroy();
  }

  status() {
    return {
      paired: !!this.pin, connected: this.confirmed, lastContact: this.lastContact,
      route: this.route?.host ?? this.socket?.remoteAddress, received: this.received
    };
  }

  revoke() {
    if (this.pin) this.revoked.add(this.pin);
    this.waiting?.destroy();
    this.waiting = undefined;
    this.pin = undefined;
    this.route = undefined;
    clearTimeout(this.retry);
    this.dialing?.destroy();
    this.dialing = undefined;
    this.socket?.destroy();
    this.socket = undefined;
    this.confirmed = false;
    this.pending = undefined;
    this.sent = this.received = 0;
    this.lastContact = undefined;
    this.notice("revoked");
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.end);
    this.revoke();
    this.server?.close();
    this.notice("closed");
  }
}
