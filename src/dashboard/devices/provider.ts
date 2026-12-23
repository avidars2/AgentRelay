import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Capability, DenialCode, Machine, Outcome } from "../../../dashboard/src/contracts.js";
import type { DeviceProvider } from "../../../dashboard/src/live/contracts/service.js";
import { localAddress } from "../../lan-peer.js";
import { platformCredentialStore, type CredentialStore } from "./credentials.js";
import {
  deviceIdentity, newIdentitySecret, newPinSecret, seal, sealed, shortFingerprint, type DeviceIdentity
} from "./identity.js";
import { Links, machineName, type Presented } from "./links.js";
import { DeviceRecords } from "./records.js";

// Event names and machine ids only. Never a secret, an address or a name.
export type DeviceLog = { event: string; machine?: string };
// The shape of discover() in lan-discovery.ts. A candidate is a route to
// try. Whoever answers there still shows up as unpaired.
export type Discover = (address: string, port: number | undefined, show: (data: object) => void) => () => void;
export type DeviceOptions = {
  db: DatabaseSync;
  // This machine as other operators will see it.
  self: { name: string; platform: Machine["platform"] };
  // Private IPv4 of the interface to listen and dial on.
  address: string;
  credentials?: CredentialStore;
  clock?: () => number;
  // Holds one reconnect deadline at most. Returns its cancel function.
  schedule?: (run: () => void, delayMs: number) => () => void;
  discover?: Discover;
  log?: (entry: DeviceLog) => void;
};
export type DeviceService = DeviceProvider & {
  // Reads the credential store, then listens and reconnects. May be called
  // again after it failed closed.
  start(): Promise<void>;
  close(): void;
  port(): number | null;
  // Tries a route that the operator supplied. Grants nothing.
  dial(host: string, port: number): boolean;
  // Text transport for a connected paired machine. True is not a receipt.
  send(machineId: string, body: unknown): boolean;
  onMessage(listener: (machineId: string, body: unknown) => void): () => void;
};

type Row = {
  id: string;
  name: string;
  platform: Machine["platform"];
  trust: Machine["trust"];
  // Full public key fingerprints. Null while nothing is approved or shown.
  fingerprint: string | null;
  presented: string | null;
  seal: string | null;
  host: string | null;
  port: number | null;
  lastContact: number | null;
  discovered: boolean;
};

const maxTrusted = 32;
const maxUnpaired = 16;
const maxCandidates = 32;
// Visible changes that peers without trust may cause in one minute.
const presentationsPerMinute = 12;
const maxRetryMs = 300_000;
const starting = "Device trust is still starting.";
const stopped = "Device trust has stopped.";
const storeTrouble = "The credential store of this computer did not answer. " +
  "Unlock this computer, then restart AgentRelay to change trust.";
const networkTrouble = "This computer could not open its network address for other machines.";
const startTrouble = "Device trust could not start on this computer.";

const intent = z.object({
  kind: z.literal("device"),
  operationId: z.string().min(1).max(100),
  machineId: z.string().min(1).max(64),
  action: z.enum(["trust", "accept_change", "revoke", "forget"]),
  fingerprint: z.string().max(64).nullable()
});
const candidate = z.object({
  event: z.literal("candidate"), host: z.string().max(15), port: z.int().min(1).max(65535)
});
const denied = (code: DenialCode, message: string): Outcome => ({ status: "denied", code, message });
const pinName = (self: string, machine: string) => `peer.${self}.${machine}`;

function timer(run: () => void, delayMs: number) {
  const handle = setTimeout(run, delayMs).unref();
  return () => clearTimeout(handle);
}

export function createDeviceProvider(options: DeviceOptions): DeviceService {
  return new Devices(options);
}

class Devices implements DeviceService {
  private readonly records: DeviceRecords;
  private readonly credentials: CredentialStore;
  private readonly clock: () => number;
  private readonly schedule: NonNullable<DeviceOptions["schedule"]>;
  private readonly log: NonNullable<DeviceOptions["log"]>;
  private readonly self: { machine: string; name: string; platform: Machine["platform"] };
  private readonly since: number;
  private readonly rows = new Map<string, Row>();
  // Paired machines whose seal matched the credential store.
  private readonly pins = new Set<string>();
  private readonly retries = new Map<string, { failures: number; due: number }>();
  private readonly candidates = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly receivers = new Set<(machineId: string, body: unknown) => void>();
  private state: "idle" | "starting" | "running" | "closed" = "idle";
  private reason: string | null = starting;
  private identity?: DeviceIdentity;
  private links?: Links;
  private savedPort: number | null;
  private stops: (() => void)[] = [];
  private pending?: { due: number; cancel: () => void };
  private window = { start: 0, used: 0 };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DeviceOptions) {
    if (!localAddress(options.address)) throw Error("Private IPv4 address required");
    // Peers drop a greeting with a name they would not show.
    if (!machineName.safeParse(options.self.name).success) throw Error("Invalid machine name");
    this.credentials = options.credentials ?? platformCredentialStore();
    this.clock = options.clock ?? Date.now;
    this.schedule = options.schedule ?? timer;
    this.log = options.log ?? (() => {});
    this.records = new DeviceRecords(options.db);
    const { machine, port } = this.records.self();
    this.self = { machine, name: options.self.name, platform: options.self.platform };
    this.savedPort = port;
    this.since = this.clock();
    for (const { machine: id, ...stored } of this.records.machines()) {
      this.rows.set(id, { id, ...stored, presented: null, discovered: false });
    }
  }

  start() {
    // In line with operator actions, so none of them sees a half-read store.
    const done = this.queue.then(() => this.begin()).catch(() => this.halt(startTrouble));
    this.queue = done;
    return done;
  }

  private async begin() {
    if (this.state !== "idle") return;
    this.state = "starting";
    this.reason = starting;
    const support = this.credentials.capability();
    if (!support.available) return this.halt(support.reason);
    let identity: DeviceIdentity;
    try {
      const name = "identity." + this.self.machine;
      let secret = await this.credentials.get(name);
      if (!secret) {
        await this.credentials.set(name, secret = newIdentitySecret());
        this.log({ event: "identity_created" });
      }
      identity = await deviceIdentity(secret);
      for (const row of this.rows.values()) {
        if (row.trust !== "paired" || !row.fingerprint) continue;
        const pin = await this.credentials.get(pinName(this.self.machine, row.id));
        if (pin && sealed(row.seal, seal(pin, this.self.machine, row.id, row.fingerprint))) {
          this.pins.add(row.id);
          continue;
        }
        // Without its sealed pin a machine needs a fresh comparison.
        Object.assign(row, { trust: "changed", seal: null });
        this.store(row);
        this.log({ event: "unverified", machine: row.id });
      }
    } catch {
      return this.halt(storeTrouble);
    }
    const links = new Links(identity, this.self, this.options.address, this.clock, {
      present: peer => this.present(peer),
      up: machine => this.linked(machine, true),
      down: machine => this.linked(machine, false),
      message: (machine, body) => this.received(machine, body),
      replay: machine => this.log({ event: "replay", machine })
    });
    let port: number;
    try {
      // Peers remember the port, so use the same one again when it is free.
      port = await links.listen(this.savedPort ?? 0).catch(() => links.listen(0));
    } catch {
      return this.halt(networkTrouble);
    }
    try {
      if (this.state !== "starting") return links.close();
      if (port !== this.savedPort) this.records.listenedOn(this.savedPort = port);
    } catch {
      links.close();
      return this.halt(startTrouble);
    }
    this.identity = identity;
    this.links = links;
    this.state = "running";
    this.reason = null;
    this.log({ event: "started" });
    if (this.options.discover) {
      try {
        const show = (data: object) => this.hint(data);
        this.stops = [this.options.discover(this.options.address, port, show),
          this.options.discover(this.options.address, undefined, show)];
      } catch {
        this.log({ event: "discovery_unavailable" });
      }
    }
    for (const row of this.rows.values()) this.attempt(row);
    this.notify();
  }

  // Only a start can fail closed. A running or stopped service keeps its state.
  private halt(reason: string) {
    if (this.state !== "starting") return;
    this.pins.clear();
    this.state = "idle";
    this.reason = reason;
    this.log({ event: "unavailable" });
    this.notify();
  }

  close() {
    if (this.state === "closed") return;
    try {
      const now = this.clock();
      for (const row of this.rows.values()) {
        if (!this.links?.connected(row.id)) continue;
        row.lastContact = now;
        this.store(row);
      }
    } catch {
      // The shared handle may already be closed. Nothing else depends on this.
    }
    this.state = "closed";
    this.reason = stopped;
    this.pending?.cancel();
    for (const stop of this.stops) stop();
    this.links?.close();
    this.listeners.clear();
    this.receivers.clear();
  }

  capability(): Capability {
    return this.reason === null ? { available: true } : { available: false, reason: this.reason };
  }

  port() {
    return this.state === "running" ? this.savedPort : null;
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  onMessage(listener: (machineId: string, body: unknown) => void) {
    this.receivers.add(listener);
    return () => { this.receivers.delete(listener); };
  }

  private notify() {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A listener must not break trust handling.
      }
    }
  }

  list(): Machine[] {
    const links = this.state === "running" ? this.links : undefined;
    const own: Machine = {
      id: this.self.machine, name: this.self.name, platform: this.self.platform, host: true, discovered: false,
      trust: "paired", connected: true, route: "This machine", lastContact: this.since,
      fingerprint: this.identity ? shortFingerprint(this.identity.fingerprint) : null, presentedFingerprint: null
    };
    return [own, ...[...this.rows.values()].map((row): Machine => ({
      id: row.id, name: row.name, platform: row.platform, host: false, discovered: row.discovered, trust: row.trust,
      // Unknown while this computer is not listening or dialing at all.
      connected: links ? links.connected(row.id) : null,
      route: row.host ? "Local network" : null, lastContact: row.lastContact,
      fingerprint: row.fingerprint && shortFingerprint(row.fingerprint),
      presentedFingerprint: row.presented && shortFingerprint(row.presented)
    }))];
  }

  send(machineId: string, body: unknown) {
    return this.state === "running" && this.links!.send(machineId, body);
  }

  dial(host: string, port: number) {
    if (this.state !== "running" || this.reaches(host, port)) return false;
    return this.links!.dial(host, port);
  }

  private reaches(host: string, port: number) {
    return [...this.rows.values()].some(row =>
      row.host === host && row.port === port && this.links?.connected(row.id));
  }

  private store(row: Row) {
    if (row.trust === "unpaired" || !row.fingerprint) return;
    this.records.save({
      machine: row.id, name: row.name, platform: row.platform, trust: row.trust, fingerprint: row.fingerprint,
      seal: row.seal, host: row.host, port: row.port, lastContact: row.lastContact
    });
  }

  // Limits what machines without trust can make this service do.
  private admit() {
    const now = this.clock();
    if (now - this.window.start >= 60_000) this.window = { start: now, used: 0 };
    return this.window.used++ < presentationsPerMinute;
  }

  private present(peer: Presented): "trusted" | "pending" {
    const found = peer.dialed && this.candidates.has(peer.host + ":" + peer.port);
    const row = this.rows.get(peer.machine);
    if (row?.trust === "paired" && this.pins.has(row.id) && row.fingerprint === peer.fingerprint) {
      const next = { name: peer.name, platform: peer.platform, host: peer.host, port: peer.port ?? row.port };
      const visible = next.name !== row.name || next.platform !== row.platform || (found && !row.discovered);
      const moved = next.host !== row.host || next.port !== row.port;
      Object.assign(row, next, { discovered: row.discovered || found });
      if (visible || moved) this.store(row);
      if (visible) this.notify();
      return "trusted";
    }
    if (row?.trust === "revoked") return "pending";
    const shown = { name: peer.name, platform: peer.platform, presented: peer.fingerprint };
    if (!row) {
      if (!this.admit()) return "pending";
      const unpaired = [...this.rows.values()].filter(item => item.trust === "unpaired");
      if (unpaired.length >= maxUnpaired) this.rows.delete(unpaired[0]!.id);
      this.rows.set(peer.machine, {
        id: peer.machine, ...shown, trust: "unpaired", fingerprint: null, seal: null,
        host: peer.host, port: peer.port, lastContact: null, discovered: found
      });
      this.log({ event: "presented", machine: peer.machine });
    } else if (row.trust === "paired") {
      // A known machine with another key. Its old connection ends and
      // nothing connects under either key until the operator decides.
      if (!this.admit()) return "pending";
      const wasLinked = this.links!.drop(row.id);
      this.pins.delete(row.id);
      Object.assign(row, { trust: "changed", seal: null, presented: peer.fingerprint },
        wasLinked ? { lastContact: this.clock() } : {});
      this.store(row);
      this.log({ event: "changed", machine: row.id });
    } else {
      const next = row.trust === "unpaired"
        ? { ...shown, host: peer.host, port: peer.port, discovered: row.discovered || found }
        : { presented: peer.fingerprint };
      const visible = Object.entries(next).some(([key, value]) =>
        key !== "host" && key !== "port" && row[key as keyof Row] !== value);
      if (!visible) {
        Object.assign(row, next);
        return "pending";
      }
      if (!this.admit()) return "pending";
      Object.assign(row, next);
    }
    this.notify();
    return "pending";
  }

  private linked(machine: string, up: boolean) {
    const row = this.rows.get(machine);
    if (!row) return;
    row.lastContact = this.clock();
    this.store(row);
    this.log({ event: up ? "connected" : "disconnected", machine });
    if (up) {
      this.retries.delete(machine);
      this.arm();
    } else {
      this.retry(machine, 0);
    }
    this.notify();
  }

  private received(machine: string, body: unknown) {
    const row = this.rows.get(machine);
    if (row) row.lastContact = this.clock();
    for (const receiver of [...this.receivers]) {
      try {
        receiver(machine, body);
      } catch {
        // A receiver must not break the link.
      }
    }
  }

  private hint(data: object) {
    const route = candidate.safeParse(data);
    if (!route.success) return;
    const { host, port } = route.data;
    const key = host + ":" + port;
    if (this.state !== "running" || !localAddress(host) ||
        (host === this.options.address && port === this.savedPort) ||
        (!this.candidates.has(key) && this.candidates.size >= maxCandidates)) return;
    this.candidates.add(key);
    this.dial(host, port);
  }

  // Reconnecting restores only the encrypted link to a machine that is
  // already paired. It never touches tasks, grants or working sessions.
  // A changed machine is dialed as well, only so that both operators see
  // the current keys. It stays refused until one of them decides.
  private wanted(row: Row) {
    return this.state === "running" && row.host !== null && row.port !== null &&
      !this.links!.connected(row.id) &&
      (row.trust === "changed" || (row.trust === "paired" && this.pins.has(row.id)));
  }

  private attempt(row: Row) {
    if (!this.wanted(row)) return;
    const missed = (linked: boolean) => { if (!linked) this.retry(row.id); };
    if (!this.links!.dial(row.host!, row.port!, missed)) this.retry(row.id);
  }

  private retry(machine: string, failures = (this.retries.get(machine)?.failures ?? 0) + 1) {
    const row = this.rows.get(machine);
    if (!row || !this.wanted(row)) return;
    this.retries.set(machine, { failures, due: this.clock() + Math.min(1000 * 2 ** failures, maxRetryMs) });
    this.arm();
  }

  private arm() {
    this.pending?.cancel();
    this.pending = undefined;
    let due = Infinity;
    for (const [machine, plan] of this.retries) {
      const row = this.rows.get(machine);
      if (!row || !this.wanted(row)) this.retries.delete(machine);
      else due = Math.min(due, plan.due);
    }
    if (due === Infinity) return;
    const cancel = this.schedule(() => {
      this.pending = undefined;
      for (const [machine, plan] of [...this.retries]) {
        if (plan.due > due) continue;
        // Keep the failure count, so a dial that fails again waits longer.
        plan.due = Infinity;
        const row = this.rows.get(machine);
        if (row) this.attempt(row);
      }
      this.arm();
    }, Math.max(0, due - this.clock()));
    this.pending = { due, cancel };
  }

  act(input: unknown): Promise<Outcome> {
    // One at a time. A retry with the same operation waits for the first.
    const result = this.queue.then(() => this.perform(input)).catch((): Outcome => ({
      status: "unknown", message: "The device service could not finish. Look at the machine before trying again."
    }));
    this.queue = result;
    return result;
  }

  private async perform(input: unknown): Promise<Outcome> {
    const parsed = intent.safeParse(input);
    if (!parsed.success) return denied("invalid", "This action is not valid.");
    if (this.state === "closed") return denied("unavailable", stopped);
    const { operationId, machineId, action, fingerprint } = parsed.data;
    const request = JSON.stringify([machineId, action, fingerprint]);
    const receipt = this.records.receipt(operationId);
    if (receipt) {
      return receipt.request === request
        ? { status: "confirmed", duplicate: true, version: receipt.version, summary: receipt.summary }
        : denied("op_conflict", "This action was already used for something else. Start it again.");
    }
    if (machineId === this.self.machine) {
      return denied("forbidden", `${this.self.name} runs this workspace, so its trust cannot change here.`);
    }
    const row = this.rows.get(machineId);
    if (!row) return denied("unknown_target", "That machine is not in this workspace.");
    const pin = pinName(this.self.machine, row.id);
    const confirm = (summary: string, change: () => void, after: () => void): Outcome => {
      let version: number;
      try {
        version = this.records.confirm(operationId, request, summary, this.clock(), change);
      } catch {
        return denied("failed", "The change could not be saved. Nothing changed.");
      }
      after();
      this.notify();
      return { status: "confirmed", duplicate: false, version, summary };
    };

    if (action === "trust" || action === "accept_change") {
      const waiting = action === "trust" ? "unpaired" : "changed";
      if (row.trust !== waiting) {
        return denied("unavailable", action === "trust"
          ? `${row.name} is not waiting to be trusted.` : `The identity of ${row.name} did not change.`);
      }
      if (this.state !== "running") return denied("unavailable", this.reason ?? starting);
      const approved = row.presented;
      if (!approved) return denied("unavailable", `${row.name} does not show a fingerprint now.`);
      if (!fingerprint) {
        return denied("confirmation_required", `Compare the fingerprint of ${row.name} on both screens first.`);
      }
      const mismatch = () => denied("conflict", `The fingerprint does not match what ${row.name} shows. Do not trust it.`);
      if (fingerprint !== shortFingerprint(approved)) return mismatch();
      if (action === "trust" &&
          [...this.rows.values()].filter(item => item.trust !== "unpaired").length >= maxTrusted) {
        return denied("capacity", "This workspace already keeps the most machines it can. Forget one first.");
      }
      const secret = newPinSecret();
      try {
        await this.credentials.set(pin, secret);
      } catch {
        this.reason = storeTrouble;
        this.notify();
        return denied("unavailable", storeTrouble + " Nothing changed.");
      }
      const recovered = this.reason !== null;
      this.reason = null;
      // The machine may have shown another key while the store was busy.
      if (this.rows.get(row.id) !== row || row.trust !== waiting || row.presented !== approved) {
        if (recovered) this.notify();
        return mismatch();
      }
      const next = { trust: "paired" as const, fingerprint: approved, presented: null,
        seal: seal(secret, this.self.machine, row.id, approved) };
      return confirm(action === "trust"
        ? `Trusted ${row.name}. Its agents still need a working session.`
        : `Accepted the new identity of ${row.name}. Its agents still need a working session.`,
      () => this.store({ ...row, ...next }),
      () => {
        Object.assign(row, next);
        this.pins.add(row.id);
        this.retries.delete(row.id);
        this.log({ event: action === "trust" ? "trusted" : "accepted", machine: row.id });
        this.attempt(row);
      });
    }

    if (action === "revoke") {
      if (row.trust !== "paired" && row.trust !== "changed") return denied("unavailable", `${row.name} is not trusted.`);
      const next = { trust: "revoked" as const, seal: null, presented: null,
        lastContact: this.links?.connected(row.id) ? this.clock() : row.lastContact };
      const outcome = confirm(`Removed trust in ${row.name} and disconnected it.`,
        () => this.store({ ...row, ...next }),
        () => {
          // The open connection ends in the same step as the saved decision.
          this.links?.drop(row.id);
          Object.assign(row, next);
          this.pins.delete(row.id);
          this.arm();
          this.log({ event: "revoked", machine: row.id });
        });
      // The cleared seal already ends trust. forget removes the secret again.
      if (outcome.status === "confirmed") {
        await this.credentials.delete(pin).catch(() => this.log({ event: "secret_kept", machine: row.id }));
      }
      return outcome;
    }

    if (row.trust !== "revoked" && row.trust !== "unpaired") {
      return denied("conflict", `Remove trust in ${row.name} before you forget it.`);
    }
    if (row.trust === "revoked") {
      try {
        await this.credentials.delete(pin);
      } catch {
        return denied("unavailable",
          `The stored secret of ${row.name} could not be removed, so it stays revoked. Try again.`);
      }
    }
    return confirm(`Forgot ${row.name}. It must be paired again to return.`,
      () => this.records.remove(row.id),
      () => {
        this.rows.delete(row.id);
        this.log({ event: "forgotten", machine: row.id });
      });
  }
}
