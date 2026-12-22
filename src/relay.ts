import type { Duplex } from "node:stream";
import { randomUUID } from "node:crypto";
import { Denied, failure, operation, workspace, type Result, type Role } from "./protocol.js";
import { Store } from "./store.js";
import { authenticate, challenge, receive, send } from "./wire.js";

type Peer = { fingerprint?: string; stream: Duplex; wake?: () => void; timer?: NodeJS.Timeout };

export class Relay {
  private peers = new Set<Peer>();
  private metrics = {
    connections: 0, registrations: 0, calls: 0, rejected: 0, duplicates: 0,
    waits: 0, expired: 0, cancelled: 0, waitMs: 0, claims: 0, contention: 0
  };
  readonly started = Date.now();
  constructor(private store: Store, private onOfflineSubmit?: () => void) {}

  pair(role: Role, fingerprint: string) {
    if (![...this.peers].some(p => p.fingerprint === fingerprint)) throw new Denied("not_connected");
    this.store.pair(role, fingerprint);
  }

  revoke(role: Role) {
    this.store.revoke(role);
    this.signal();
  }

  status() {
    const online = new Set<Role>();
    let waiting = 0;
    for (const peer of this.peers) {
      const session = peer.fingerprint && this.store.session(peer.fingerprint);
      if (session) online.add(session.role);
      if (peer.wake) waiting++;
    }
    const totals = this.store.counts();
    return { started: this.started, online: [...online], waiting, totals,
      metrics: { ...this.metrics, sql: this.store.sql, open: this.peers.size } };
  }

  private signal() {
    for (const peer of this.peers) peer.wake?.();
  }

  connect(stream: Duplex) {
    if (this.peers.size >= 16) return stream.destroy();
    const peer: Peer = { stream };
    this.peers.add(peer);
    this.metrics.connections++;
    const token = challenge();
    peer.timer = setTimeout(() => stream.destroy(), 5000);
    stream.once("close", () => {
      if (!this.peers.delete(peer)) return;
      clearTimeout(peer.timer);
      if (peer.wake) this.metrics.cancelled++;
      if (peer.fingerprint) {
        try { this.store.interrupted(peer.fingerprint); }
        catch { console.error("Could not mark interruption. Reconcile outstanding claims."); }
      }
    });
    receive(stream, frame => {
      if (!peer.fingerprint) {
        try { peer.fingerprint = authenticate(frame, token); }
        catch { this.metrics.rejected++; return stream.destroy(); }
        clearTimeout(peer.timer);
        this.metrics.registrations++;
        send(stream, { registered: true });
        return;
      }
      if (peer.wake) return stream.destroy();
      this.metrics.calls++;
      try { this.dispatch(peer, peer.fingerprint, frame); }
      catch (error) { this.metrics.rejected++; send(stream, failure(error)); }
    });
    send(stream, token);
  }

  private dispatch(peer: Peer, fingerprint: string, frame: unknown) {
    const parsed = operation.safeParse(frame);
    if (!parsed.success) throw new Denied("invalid");
    const op = parsed.data;
    const session = this.store.session(fingerprint);
    const respond = (value: Result) => send(peer.stream, value);
    if (op.op === "status") {
      const identity = { fingerprint, workspace, role: session?.role ?? "unpaired" };
      return respond(session ? { ...identity, expires: session.expires, ...this.status(),
        ...(session.role === "game" ? { newRequestId: randomUUID() } : {}) } : identity);
    }
    if (!session) throw new Denied("unpaired");
    if (op.op === "disconnect") throw new Denied("local_only");
    if (op.op === "inbox") return respond(this.store.inbox(session.role, op.id) ?? { empty: true });
    if (op.op === "wait") {
      this.metrics.waits++;
      const start = performance.now();
      const finish = (result: Result) => {
        clearTimeout(peer.timer);
        peer.wake = undefined;
        const waitedMs = Math.round(performance.now() - start);
        this.metrics.waitMs += waitedMs;
        respond({ ...result, waitedMs });
      };
      // Register and inspect synchronously, then recheck after committed changes.
      const check = (timeout = false) => {
        try {
          if (this.store.session(fingerprint)?.policy !== session.policy) return finish({ error: "unpaired" });
          const item = this.store.inbox(session.role, op.id);
          if (item) return finish(item);
          if (timeout) { this.metrics.expired++; finish({ timeout: true }); }
        } catch { finish({ error: "unavailable" }); }
      };
      peer.wake = () => check();
      peer.timer = setTimeout(() => check(true), Math.min(op.ms, session.expires - Date.now()));
      check();
      return;
    }
    const result = this.store.change(session, op);
    if (result.duplicate) this.metrics.duplicates++;
    if (op.op === "claim") {
      if (result.execute) this.metrics.claims++;
      else this.metrics.contention++;
    }
    respond(result);
    if (!result.duplicate) {
      this.signal();
      if (op.op === "submit" && this.onOfflineSubmit && !this.status().online.includes("unreal")) {
        this.onOfflineSubmit();
      }
    }
  }

  close() {
    for (const peer of this.peers) {
      clearTimeout(peer.timer);
      peer.stream.destroy();
    }
    this.peers.clear();
    this.store.close();
  }
}
