import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Capability, DenialCode, HistoryPage, HistoryQuery, Intent, Machine, Outcome } from "../../../dashboard/src/contracts.js";
import type { DeviceProvider } from "../../../dashboard/src/live/contracts/service.js";
import { localAddress } from "../../lan-peer.js";
import { CredentialFailure, pinName, type CredentialStore } from "./credentials.js";
import {
  deviceIdentity, newIdentitySecret, newPinSecret, seal, sealed, shortFingerprint, type DeviceIdentity
} from "./identity.js";
import { Links, machineName, type FileSocket, type Presented, type Refusal, type TakeFiles } from "./links.js";
import { DeviceRecords, type Commit } from "./records.js";
import { isMilestone, openWarnings, type WarningEvent } from "./warnings.js";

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
  // No default, so only a caller that names the store of this computer reaches it.
  credentials: CredentialStore;
  clock?: () => number;
  // Holds one reconnect deadline at most. Returns its cancel function.
  schedule?: (run: () => void, delayMs: number) => () => void;
  discover?: Discover;
  log?: (entry: DeviceLog) => void;
  // How long a link may be quiet before the other end must answer.
  idleMs?: number;
  // Connections for files are offered, also before somebody takes them. Until then each one is closed unread.
  files?: boolean;
};
export type Settle = (version: string) => string;
// The approval is undone, and the operator gets the message.
export class NotSettled extends Error {}
// Connections turned away since the start, by reason. impostor: another key
// under the id of a machine whose link is open. revoked: by id or by key.
// key_in_use: the key of another stored machine.
export type Refusals = Record<Refusal | "impostor" | "revoked" | "key_in_use", number>;
export type DeviceService = Omit<DeviceProvider, "list" | "act"> & {
  // approve commits a decision that lets another key, or one that did not count
  // any more, into a known machine. Its caller ends the sessions of the key
  // before in the same transaction. A refused decision never calls it.
  // settle runs in the transaction of an approval with currentSettings, before the change of
  // the machine. What it returns is added to the summary. It throws NotSettled to refuse.
  act(intent: DeviceIntent, approve?: Commit, settle?: Settle): Promise<Outcome>;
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
  // Connections for files (AR7), each for one transfer. Whoever takes them says so once: before start(), or at any time when
  // the option files is set. With neither, this computer offers none.
  takeFiles(take: TakeFiles): void;
  // dial: this side made the present link, so it can make such a connection as well. wait: the other side has to.
  filesRoute(machineId: string): "dial" | "wait" | null;
  openFiles(machineId: string): Promise<FileSocket | null>;
  // The whole fingerprint of the approved key while it counts. Never for the page.
  keyOf(machineId: string): string | null;
  refusals(): Refusals;
  // Whether the approved key of this machine still counts and the credential
  // store confirmed it. A claim by another key does not change that.
  proven(machineId: string): boolean;
  // The mark that the operator gave this machine as his own computer, while its
  // approved key counts, or null. unmark ends it, inside a transaction of the caller.
  mark(machineId: string): string | null;
  unmark(machineId: string): void;
  // Whether that mark is stored, also while nothing says that the key counts, as
  // without --lan. Only for the page: such a mark allows nothing.
  marked(machineId: string): boolean;
  // Records what another computer of the operator changed here, for the history.
  note(machineId: string, summary: string): void;
  list(): DeviceMachine[];
  // What happened to identity warnings, newest first.
  history(query: HistoryQuery): HistoryPage;
};
// Another key claimed the id of a machine with trust. It stays from the first
// claim until the operator accepts a key or removes trust, also when the
// approved key is back. It is a notice next to the state and blocks nothing.
// fingerprint is that of the other key.
export type IdentityWarning = { attempts: number; firstAt: number; lastAt: number; fingerprint: string };
// warning names the identity warning that an accept_change answers, exactly as
// list() showed it. Required while one is open, and only then.
export type DeviceIntent = Extract<Intent, { kind: "device" }> & {
  warning?: Pick<IdentityWarning, "fingerprint" | "firstAt"> | undefined;
};
export type DeviceMachine = Machine & { identityWarning: IdentityWarning | null };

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
  rejected: string | null;
  cleanup: boolean;
  // Trust was removed, but SQLite did not take it. Refused until it does.
  blocked: boolean;
  claim: Claim | null;
  replaced: string[];
  // The claim has news that SQLite does not have.
  unsaved: boolean;
};
type Claim = { key: string; count: number; first: number; last: number };
type Request = z.infer<typeof intent> & { body: string };
// One operation in progress. withdrawn: trust in its machine was removed
// after it was asked for, so it must not approve anything any more.
type Running = { body: string; machine: string; action: string; calls: number; withdrawn: boolean };

const maxTrusted = 32;
const maxUnpaired = 16;
const maxReplaced = 32;
const maxCandidates = 32;
const maxCandidatesPerHost = 4;
const candidateMs = 120_000;
// How long a revoke waits to tell whether the stored secret is gone too.
const cleanupWaitMs = 1000;
// Visible changes that peers without trust may cause in one minute.
const presentationsPerMinute = 12;
const maxRetryMs = 300_000;
// Frames on a link move its last contact, and announce that, at most this often.
const contactMs = 1000;
const starting = "Device trust is still starting.";
const stopped = "Device trust has stopped.";
const storeTrouble = "The credential store of this computer did not answer. " +
  "Unlock this computer, then restart AgentRelay to change trust.";
const damagedTrouble = "The stored identity of this computer is damaged or cannot be decrypted. " +
  "Restart this computer first. If this stays, remove that entry from the credential store, restart AgentRelay and pair each machine again.";
const secretKept = " Whether its stored secret is gone is not known yet. AgentRelay tries again when you forget the machine, or when it starts with --lan.";
const networkTrouble = "This computer could not open its network address for other machines.";
const startTrouble = "Device trust could not start on this computer.";

const intent = z.object({
  kind: z.literal("device"),
  operationId: z.string().min(1).max(100),
  machineId: z.string().min(1).max(64),
  action: z.enum(["trust", "accept_change", "revoke", "forget", "own", "disown"]),
  fingerprint: z.string().max(64).nullable(),
  warning: z.strictObject({ fingerprint: z.string().max(64), firstAt: z.int() }).optional(),
  currentSettings: z.string().min(1).max(64).optional()
}).refine(({ action, currentSettings }) => !currentSettings || action === "accept_change");
const candidate = z.object({
  event: z.literal("candidate"), host: z.string().max(15), port: z.int().min(1).max(65535)
});
const denied = (code: DenialCode, message: string): Outcome => ({ status: "denied", code, message });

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
  private readonly warnings: ReturnType<typeof openWarnings>;
  private readonly rows = new Map<string, Row>();
  // Paired machines whose seal matched the credential store.
  private readonly pins = new Set<string>();
  private readonly retries = new Map<string, { failures: number; due: number }>();
  // Route to the time it was last announced.
  private readonly candidates = new Map<string, number>();
  private readonly running = new Map<string, Running>();
  private readonly cleanups = new Map<string, Promise<unknown>>();
  private readonly counts: Refusals =
    { impostor: 0, revoked: 0, key_in_use: 0, keyless: 0, handshake: 0, crowded: 0 };
  private readonly reported = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private readonly receivers = new Set<(machineId: string, body: unknown) => void>();
  private state: "idle" | "starting" | "running" | "closed" = "idle";
  private reason: string | null = starting;
  private identity?: DeviceIdentity;
  private links?: Links;
  private files?: TakeFiles;
  private savedPort: number | null;
  private stops: (() => void)[] = [];
  private pending?: { due: number; cancel: () => void };
  private window = { start: 0, used: 0 };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DeviceOptions) {
    // The type says so too, but a caller can still pass on an optional one.
    if (!options.credentials) throw Error("Credential store required");
    if (!localAddress(options.address)) throw Error("Private IPv4 address required");
    // Peers drop a greeting with a name they would not show.
    if (!machineName.safeParse(options.self.name).success) throw Error("Invalid machine name");
    this.credentials = options.credentials;
    this.clock = options.clock ?? Date.now;
    this.schedule = options.schedule ?? timer;
    this.log = entry => {
      try {
        options.log?.(entry);
      } catch {
        // Logging must not break trust handling or a socket callback.
      }
    };
    this.records = new DeviceRecords(options.db);
    this.warnings = openWarnings(options.db);
    const { machine, port } = this.records.self();
    this.self = { machine, name: options.self.name, platform: options.self.platform };
    this.savedPort = port;
    this.since = this.clock();
    for (const { machine: id, claimKey, claims, claimedFirst, claimedLast, replaced, ...stored } of this.records.machines()) {
      const claim = claimKey === null ? null
        : { key: claimKey, count: claims, first: claimedFirst ?? 0, last: claimedLast ?? 0 };
      this.rows.set(id, { id, ...stored, cleanup: stored.cleanup === 1, presented: null, discovered: false,
        blocked: false, claim, unsaved: false, replaced: replaced.split(" ").filter(Boolean) });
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
      if (secret === null) {
        await this.credentials.set(name, secret = newIdentitySecret());
        this.log({ event: "identity_created" });
      }
      identity = await deviceIdentity(secret).catch(() => { throw new CredentialFailure(true); });
      for (const row of this.rows.values()) {
        const { trust, seal: held } = row;
        if (row.blocked || !row.fingerprint || trust !== "paired") continue;
        const pin = await this.credentials.get(pinName(this.self.machine, row.id)).catch(error => {
          // One damaged entry costs the trust in one machine, not in all.
          if (error instanceof CredentialFailure && error.damaged) return null;
          throw error;
        });
        // Trust may have been removed while the store was busy.
        if (row.blocked || row.trust !== trust || row.seal !== held) continue;
        if (pin && sealed(row.seal, seal(pin, this.self.machine, row.id, row.fingerprint))) {
          this.pins.add(row.id);
          continue;
        }
        // Without its sealed pin a machine needs a fresh comparison.
        Object.assign(row, { trust: "changed", seal: null });
        this.save(row);
        this.log({ event: "unverified", machine: row.id });
      }
    } catch (error) {
      return this.halt(error instanceof CredentialFailure && error.damaged ? damagedTrouble : storeTrouble);
    }
    const links = new Links(identity, this.self, this.options.address, this.clock, {
      expected: host => [...this.rows.values()].some(row => row.host === host && this.approved(row)),
      known: fingerprint => [...this.rows.values()].some(row => row.fingerprint === fingerprint && this.approved(row)),
      refused: kind => this.refuse(kind),
      present: peer => this.present(peer),
      up: machine => this.linked(machine, true),
      down: machine => this.linked(machine, false),
      message: (machine, body) => this.received(machine, body),
      replay: machine => this.log({ event: "replay", machine })
    }, this.options.idleMs, this.options.files || this.files ? opened => { if (this.files) this.files(opened); else opened.socket.destroy(); } : undefined);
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
    this.cleanAll();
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
    const now = this.clock();
    const connected = new Set([...this.rows.keys()].filter(id => this.links?.connected(id)));
    // The sockets first. Nothing below may keep them.
    this.links?.close();
    for (const row of this.rows.values()) {
      if (connected.has(row.id)) row.lastContact = now;
      else if (!row.unsaved) continue;
      // A locked database would keep every further row waiting as well.
      if (!this.save(row)) break;
    }
    this.state = "closed";
    this.reason = stopped;
    this.pending?.cancel();
    for (const stop of this.stops) {
      try {
        stop();
      } catch {
        this.log({ event: "discovery_unavailable" });
      }
    }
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

  list(): DeviceMachine[] {
    const links = this.state === "running" ? this.links : undefined;
    const own: DeviceMachine = {
      id: this.self.machine, name: this.self.name, platform: this.self.platform, host: true, discovered: false,
      trust: "paired", connected: true, route: "This machine", lastContact: this.since,
      fingerprint: this.identity ? shortFingerprint(this.identity.fingerprint) : null, presentedFingerprint: null,
      identityWarning: null
    };
    return [own, ...[...this.rows.values()].map((row): DeviceMachine => ({
      id: row.id, name: row.name, platform: row.platform, host: false, discovered: row.discovered, trust: this.trust(row),
      // Unknown while this computer is not listening or dialing at all.
      connected: links ? links.connected(row.id) : null,
      route: row.host ? "Local network" : null, lastContact: row.lastContact,
      fingerprint: row.fingerprint && shortFingerprint(row.fingerprint),
      // Also the key of an earlier claim that nobody has decided about.
      presentedFingerprint: row.presented ? shortFingerprint(row.presented) : row.claim && shortFingerprint(row.claim.key),
      identityWarning: row.claim && { attempts: row.claim.count, firstAt: row.claim.first, lastAt: row.claim.last,
        fingerprint: shortFingerprint(row.claim.key) }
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
      seal: row.seal, host: row.host, port: row.port, lastContact: row.lastContact,
      rejected: row.rejected, cleanup: row.cleanup ? 1 : 0,
      claimKey: row.claim?.key ?? null, claims: row.claim?.count ?? 0,
      claimedFirst: row.claim?.first ?? null, claimedLast: row.claim?.last ?? null,
      replaced: row.replaced.join(" ")
    });
  }

  // For everything that is not an operator decision. A database that is
  // locked, full or closed must not end a socket callback with an exception.
  private save(row: Row) {
    try {
      this.store(row);
      row.unsaved = false;
      return true;
    } catch {
      this.log({ event: "not_saved", machine: row.id });
      return false;
    }
  }

  // The approved key of this machine still counts, and the credential store
  // confirmed the approval.
  private approved(row: Row) {
    return row.trust === "paired" && !row.blocked && this.pins.has(row.id);
  }

  // Another stored machine that this key belongs or belonged to, or that was
  // revoked with it.
  private holder(fingerprint: string, except: string) {
    return [...this.rows.values()].find(row => row.id !== except && row.trust !== "unpaired" &&
      (row.fingerprint === fingerprint || row.rejected === fingerprint || row.replaced.includes(fingerprint)));
  }

  // Every refusal counts. The log takes one line a minute for each reason.
  private refuse(kind: keyof Refusals, machine?: string): "pending" {
    this.counts[kind]++;
    const now = this.clock();
    if (now - (this.reported.get(kind) ?? -Infinity) >= 60_000) {
      this.reported.set(kind, now);
      this.log({ event: "refused_" + kind, ...(machine ? { machine } : {}) });
    }
    return "pending";
  }

  proven(machineId: string) {
    const row = this.rows.get(machineId);
    return !!row && this.approved(row);
  }

  keyOf(machineId: string) {
    const row = this.rows.get(machineId);
    return row && this.approved(row) ? row.fingerprint : null;
  }

  takeFiles(take: TakeFiles) {
    if (this.files) throw Error("Somebody takes them already");
    if (this.state !== "idle" && !this.options.files) throw Error("Before the start");
    this.files = take;
  }

  filesRoute(machineId: string) {
    return this.state === "running" ? this.links!.filesRoute(machineId) : null;
  }

  async openFiles(machineId: string) {
    return this.state === "running" ? this.links!.dialFiles(machineId) : null;
  }

  mark(machineId: string) {
    const row = this.rows.get(machineId);
    return row?.fingerprint && this.approved(row) ? this.records.mark(row.id, row.fingerprint) : null;
  }

  marked(machineId: string) {
    const row = this.rows.get(machineId);
    return !!row?.fingerprint && this.records.mark(row.id, row.fingerprint) !== null;
  }

  unmark(machineId: string) {
    this.records.clearMark(machineId);
  }

  note(machineId: string, summary: string) {
    this.warnings.note(this.clock(), machineId, summary);
  }

  refusals() {
    return { ...this.counts };
  }

  // What the operator sees. A claim by another key counts as a changed
  // identity only while no link with the approved key contradicts it.
  private trust(row: Row): Machine["trust"] {
    return row.trust === "paired" && row.claim && !this.links?.connected(row.id) ? "changed" : row.trust;
  }

  // Another key claims the id of a machine with trust. This only makes or
  // updates the warning. The first claim always shows. Later ones are always
  // counted in memory, but written and shown only as far as strangers may
  // cause changes, so a flood stays one row and a few writes a minute.
  // close() saves the rest.
  private claimed(row: Row, key: string, solicited: boolean) {
    const now = this.clock();
    const first = !row.claim;
    row.unsaved = true;
    const count = (row.claim?.count ?? 0) + 1;
    row.claim = { key: row.claim?.key ?? key, count, first: row.claim?.first ?? now, last: now };
    // At most a few of these for each warning, so they need no budget.
    if (first || isMilestone(count)) {
      try {
        this.warn(first ? "opened" : "repeated", { ...row, claim: { ...row.claim, key } });
      } catch {
        this.log({ event: "not_saved", machine: row.id });
      }
    }
    if (!first && !solicited && !this.admit()) return;
    row.claim.key = key;
    row.presented = key;
    this.save(row);
    if (first) this.log({ event: "identity_warning", machine: row.id });
    this.notify();
  }

  // Records what happened to the open warning of this machine, if it has one.
  private warn(event: WarningEvent, { id, name, fingerprint, claim }: Pick<Row, "id" | "name" | "fingerprint" | "claim">) {
    if (!claim || !fingerprint) return;
    this.warnings.record(event, this.clock(), { machine: id, name, approved: shortFingerprint(fingerprint),
      other: shortFingerprint(claim.key), attempts: claim.count });
  }

  history(query: HistoryQuery) {
    return this.warnings.history(query);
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
    if (row && this.approved(row) && row.fingerprint === peer.fingerprint) {
      // The link works, also after another key claimed this id. The warning
      // stays: a copy of the approved key must not end it.
      const next = { name: peer.name, platform: peer.platform, host: peer.host, port: peer.port ?? row.port };
      const visible = next.name !== row.name || next.platform !== row.platform || (found && !row.discovered);
      const moved = next.host !== row.host || next.port !== row.port;
      Object.assign(row, next, { discovered: row.discovered || found });
      if (row.claim) this.log({ event: "approved_key_returned", machine: row.id });
      const kept = !(visible || moved) || this.save(row);
      if (visible) this.notify();
      return kept ? "trusted" : "pending";
    }
    if (row?.trust === "revoked" || row?.blocked) {
      this.counts.revoked++;
      return "pending";
    }
    // The id is only claimed. The key decides who this is.
    const stranger = row && row.trust !== "unpaired" && row.fingerprint !== peer.fingerprint;
    if (stranger) this.claimed(row, peer.fingerprint, peer.solicited);
    const holder = this.holder(peer.fingerprint, peer.machine);
    if (holder) return this.refuse(holder.trust === "revoked" || holder.blocked ? "revoked" : "key_in_use", holder.id);
    if (row && this.links?.holds(row.id)) return this.refuse("impostor", row.id);
    if (stranger) return "pending";
    // Only what the network started counts. A stranger cannot use up the
    // turn of a machine that this side asked for.
    const admitted = () => peer.solicited || this.admit();
    const shown = { name: peer.name, platform: peer.platform, presented: peer.fingerprint };
    if (!row) {
      if (!admitted()) return "pending";
      const unpaired = [...this.rows.values()].filter(item => item.trust === "unpaired");
      if (unpaired.length >= maxUnpaired) this.rows.delete(unpaired[0]!.id);
      this.rows.set(peer.machine, {
        id: peer.machine, ...shown, trust: "unpaired", fingerprint: null, seal: null, host: peer.host, port: peer.port,
        lastContact: null, discovered: found, rejected: null, cleanup: false, blocked: false,
        claim: null, unsaved: false, replaced: []
      });
      this.log({ event: "presented", machine: peer.machine });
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
      if (!admitted()) return "pending";
      Object.assign(row, next);
    }
    this.notify();
    return "pending";
  }

  private linked(machine: string, up: boolean) {
    const row = this.rows.get(machine);
    if (!row) return;
    row.lastContact = this.clock();
    if (!this.save(row) && up) {
      // This one link fails closed. Later attempts wait longer each time.
      this.links!.drop(machine);
      return this.retry(machine);
    }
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
    const now = this.clock();
    // Also when the clock was set back.
    const moved = !!row && (row.lastContact === null || Math.abs(now - row.lastContact) >= contactMs);
    if (moved) row.lastContact = now;
    for (const receiver of [...this.receivers]) {
      try {
        receiver(machine, body);
      } catch {
        // A receiver must not break the link.
      }
    }
    // It is part of the view, and not every frame changes something else.
    if (moved) this.notify();
  }

  private hint(data: object) {
    const route = candidate.safeParse(data);
    if (!route.success) return;
    const { host, port } = route.data;
    const key = host + ":" + port;
    if (this.state !== "running" || !localAddress(host) ||
        (host === this.options.address && port === this.savedPort)) return;
    const now = this.clock();
    for (const [known, seen] of this.candidates) {
      if (now - seen >= candidateMs) this.candidates.delete(known);
    }
    const known = [...this.candidates.keys()];
    if (!this.candidates.has(key) && (known.length >= maxCandidates ||
        known.filter(item => item.startsWith(host + ":")).length >= maxCandidatesPerHost)) return;
    this.candidates.set(key, now);
    if (!this.reaches(host, port)) this.links!.dial(host, port, false);
  }

  // Reconnecting restores only the encrypted link to a machine that is
  // already paired. It never touches tasks, grants or working sessions.
  // A changed machine is dialed as well. With its approved key it returns.
  // With another key it only shows that key and waits for the operator.
  private wanted(row: Row) {
    return this.state === "running" && row.host !== null && row.port !== null &&
      !this.links!.connected(row.id) &&
      !row.blocked && (row.trust === "changed" || this.approved(row));
  }

  private attempt(row: Row) {
    if (!this.wanted(row)) return;
    const missed = (linked: boolean) => { if (!linked) this.retry(row.id); };
    if (!this.links!.dial(row.host!, row.port!, true, missed)) this.retry(row.id);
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

  async act(input: unknown, approve?: Commit, settle?: Settle): Promise<Outcome> {
    const parsed = intent.safeParse(input);
    if (!parsed.success) return denied("invalid", "This action is not valid.");
    const { operationId, machineId, action, fingerprint, warning, currentSettings } = parsed.data;
    const request: Request = { ...parsed.data, body: JSON.stringify([machineId, action, fingerprint,
      ...(warning ? [warning.fingerprint, warning.firstAt] : []), ...(currentSettings ? [currentSettings] : [])]) };
    const running = this.running.get(operationId) ??
      { body: request.body, machine: machineId, action, calls: 0, withdrawn: false };
    if (running.body !== request.body) return this.reused();
    this.running.set(operationId, running);
    running.calls++;
    try {
      // Removing trust never waits in line. The rest runs one at a time, and
      // a retry with the same operation waits for the first.
      if (action === "revoke") return await this.revoke(request);
      // Taking the mark away does not either, and it stops one that still waits.
      if (action === "disown") return this.disown(request, approve);
      const result = this.queue.then(() => this.perform(request, running, approve, settle));
      this.queue = result.catch(() => {});
      return await result;
    } catch {
      return { status: "unknown", message: "The device service could not finish. Look at the machine before trying again." };
    } finally {
      if (--running.calls === 0) this.running.delete(operationId);
    }
  }

  private reused() {
    return denied("op_conflict", "This action was already used for something else. Start it again.");
  }

  // What was decided before, or why nothing can be decided about this
  // machine, or the machine itself.
  private target({ operationId, machineId, body }: Request): { outcome: Outcome; row?: Row } | { row: Row; outcome?: undefined } {
    if (this.state === "closed") return { outcome: denied("unavailable", stopped) };
    const row = this.rows.get(machineId);
    let receipt;
    try {
      receipt = this.records.receipt(operationId);
    } catch {
      // Trust can be removed without knowing. Its confirmation is unique.
      if (row) return { row };
    }
    if (receipt) {
      return { row, outcome: receipt.request === body
        ? { status: "confirmed", duplicate: true, version: receipt.version, summary: receipt.summary } : this.reused() };
    }
    if (machineId === this.self.machine) {
      return { outcome: denied("forbidden", `${this.self.name} runs this workspace, so its trust cannot change here.`) };
    }
    return row ? { row } : { outcome: denied("unknown_target", "That machine is not in this workspace.") };
  }

  // after runs only when the change is saved.
  private confirm({ operationId, body }: Request, text: string, change: () => string | void, after: () => void,
    commit?: Commit): Outcome {
    let done: { version: number; summary: string };
    try {
      done = this.records.confirm(operationId, body, text, this.clock(), change, commit);
    } catch (error) {
      if (error instanceof NotSettled) return denied("stale", error.message);
      return denied("failed", "The change could not be saved. Nothing changed.");
    }
    after();
    this.notify();
    return { status: "confirmed", duplicate: false, ...done };
  }

  // The operator says that he alone controls this machine. It counts for the key
  // that he compared, and only while its trust does. What it allows is decided in
  // text/own.ts, and only once the other machine has the mark as well.
  private own(request: Request, row: Row): Outcome {
    if (!this.approved(row)) return denied("unavailable", `${row.name} is not trusted now. Pair it first.`);
    if (row.claim) return denied("conflict", `Another key claims to be ${row.name}. Decide about that first.`);
    if (!request.fingerprint) {
      return denied("confirmation_required", `Compare the fingerprint of ${row.name} on both screens first.`);
    }
    if (request.fingerprint !== shortFingerprint(row.fingerprint!)) {
      return denied("conflict", `The fingerprint does not match the approved one of ${row.name}. Nothing changed.`);
    }
    if (this.mark(row.id)) return denied("unavailable", `${row.name} is already marked as your own computer.`);
    return this.confirm(request, `Marked ${row.name} as your own computer. It counts once ${row.name} has the same mark for this one.`,
      () => this.records.setMark(row.id, row.fingerprint!), () => this.log({ event: "marked", machine: row.id }));
  }

  private disown(request: Request, approve?: Commit): Outcome {
    const { outcome: earlier, row } = this.target(request);
    if (earlier) return earlier;
    const waiting = [...this.running.values()].filter(item => item.machine === row.id && item.action === "own");
    for (const item of waiting) item.withdrawn = true;
    if (!waiting.length && (!row.fingerprint || !this.records.mark(row.id, row.fingerprint))) {
      return denied("unavailable", `${row.name} is not marked as your own computer.`);
    }
    return this.confirm(request, `${row.name} is not marked as your own computer any more. The rules for any paired machine hold again.`,
      () => this.records.clearMark(row.id), () => this.log({ event: "unmarked", machine: row.id }), approve);
  }

  // Everything that ends trust happens before the first await.
  private async revoke(request: Request): Promise<Outcome> {
    const { outcome: earlier, row } = this.target(request);
    if (earlier) return earlier.status === "confirmed" && row ? this.cleaned(row, earlier) : earlier;
    const approvals = [...this.running.values()].filter(item =>
      item.machine === row.id && (item.action === "trust" || item.action === "accept_change"));
    if (row.trust !== "paired" && row.trust !== "changed") {
      if (!approvals.length) return denied("unavailable", `${row.name} is not trusted.`);
      for (const approval of approvals) approval.withdrawn = true;
      this.log({ event: "withdrawn", machine: row.id });
      const summary = `Stopped the approval of ${row.name}. It is not trusted.`;
      const stopped = this.confirm(request, summary, () => {}, () => {});
      return stopped.status === "confirmed" ? stopped : denied("failed", summary + " This answer could not be saved.");
    }
    for (const approval of approvals) approval.withdrawn = true;
    // Both keys go. A key that another stored machine uses is not this one's.
    const other = row.presented ?? row.claim?.key ?? row.rejected;
    const next = { trust: "revoked" as const, seal: null, presented: null, claim: null, cleanup: true,
      rejected: other && !this.holder(other, row.id) ? other : null,
      lastContact: this.links?.connected(row.id) ? this.clock() : row.lastContact };
    // The link first. Even the database may keep this waiting.
    this.links?.drop(row.id);
    this.pins.delete(row.id);
    row.blocked = true;
    const outcome = this.confirm(request, this.links ? `Removed trust in ${row.name} and disconnected it.`
      : `Removed trust in ${row.name}. This computer has no connection to other machines now, so ${row.name} is not told. ` +
        "It is refused when it next tries to connect.",
      () => {
        this.store({ ...row, ...next });
        this.records.clearMark(row.id);
        this.warn("removed", row);
      },
      () => {
        Object.assign(row, next, { blocked: false });
        this.log({ event: "revoked", machine: row.id });
      });
    this.arm();
    // Without its secret the approval is also gone after a restart, whether
    // or not SQLite has the decision.
    row.cleanup = true;
    this.clean(row);
    if (outcome.status === "confirmed") return this.cleaned(row, outcome);
    this.log({ event: "not_saved", machine: row.id });
    this.notify();
    // The secret may still be stored as well, so the approval can count again after a start.
    return denied("failed", `Trust in ${row.name} was not removed, because this could not be saved. ` + (this.links
      ? `${row.name} is disconnected and stays refused while AgentRelay runs, but it stays paired and may connect again after a restart.`
      : `${row.name} stays paired and may connect again when AgentRelay starts with --lan.`) + " Remove trust again.");
  }

  // In line with the other store calls, so it cannot remove the secret of a
  // later approval.
  private clean(row: Row) {
    const job = this.queue.then(async () => {
      if (this.rows.get(row.id) !== row || !row.cleanup || (row.trust !== "revoked" && !row.blocked)) return;
      try {
        await this.credentials.delete(pinName(this.self.machine, row.id));
      } catch {
        return this.log({ event: "secret_kept", machine: row.id });
      }
      row.cleanup = false;
      this.save(row);
    }).catch(() => {});
    this.queue = job;
    this.cleanups.set(row.id, job);
    void job.then(() => { if (this.cleanups.get(row.id) === job) this.cleanups.delete(row.id); });
  }

  private cleanAll() {
    for (const row of this.rows.values()) if (row.cleanup) this.clean(row);
  }

  // Trust has ended. This only adds whether the secret is known to be gone.
  private async cleaned(row: Row, outcome: Extract<Outcome, { status: "confirmed" }>): Promise<Outcome> {
    const job = this.cleanups.get(row.id);
    if (job) {
      let late: NodeJS.Timeout | undefined;
      await Promise.race([job, new Promise(done => { late = setTimeout(done, cleanupWaitMs); })]);
      clearTimeout(late);
    }
    return row.trust === "revoked" && row.cleanup ? { ...outcome, summary: outcome.summary + secretKept } : outcome;
  }

  // The store has a new pin secret, but the approval it was for did not
  // happen. An older approval must match the new secret or end.
  private async abandon(row: Row, secret: string) {
    if (this.approved(row)) {
      row.seal = seal(secret, this.self.machine, row.id, row.fingerprint!);
      this.save(row);
    } else {
      await this.credentials.delete(pinName(this.self.machine, row.id))
        .catch(() => this.log({ event: "secret_kept", machine: row.id }));
    }
  }

  private async perform(request: Request, running: Running, approve?: Commit, settle?: Settle): Promise<Outcome> {
    const { outcome: earlier, row } = this.target(request);
    if (earlier) return earlier;
    if (request.action === "forget") return this.forget(request, row);
    const { action, fingerprint, warning, currentSettings } = request;
    const withdrawn = () => denied("conflict", `Trust in ${row.name} was removed in the meantime. Nothing was approved.`);
    if (action === "own") {
      return running.withdrawn ? denied("conflict", `The mark of ${row.name} was removed in the meantime. Nothing changed.`) : this.own(request, row);
    }
    if (running.withdrawn) return withdrawn();
    const waiting = () => action === "trust" ? row.trust === "unpaired"
      : row.trust === "changed" || (row.trust === "paired" && row.claim !== null);
    // A decision made on an older display. The operator has to look again.
    const stale = () => denied("stale", `The identity of ${row.name} was decided on or changed in the meantime. ` +
      "Nothing changed. Look at the machine and decide again.");
    // An open warning must be named. Otherwise an older display could settle it.
    const answered = () => action === "trust" || !row.claim ? !warning : warning !== undefined &&
      row.claim.first === warning.firstAt && shortFingerprint(row.claim.key) === warning.fingerprint;
    if (action === "accept_change" && row.trust === "paired" && !row.claim) return stale();
    if (action === "accept_change" && row.replaced.some(key => shortFingerprint(key) === fingerprint)) {
      return denied("stale", `${row.name} no longer uses that key. You replaced it, so it cannot be accepted again. ` +
        "Nothing changed. To go back to it, remove trust, forget the machine and pair it again.");
    }
    if (!answered()) return stale();
    if (!waiting()) {
      return denied("unavailable", action === "trust"
        ? `${row.name} is not waiting to be trusted.` : `The identity of ${row.name} did not change.`);
    }
    // With an open warning this keeps the recorded key or accepts another one. Another key
    // always opens one, so without it only the recorded key can be approved here.
    if (currentSettings && (!settle || row.claim)) {
      return denied("invalid", "The current settings can be chosen only when the same key is approved again. Nothing changed.");
    }
    // The operator keeps the recorded key. Only the warning ends: nothing is
    // approved, also not an approval that could not be verified. So this needs
    // neither the credential store nor the machine and works at any time.
    if (action === "accept_change" && row.claim && fingerprint === shortFingerprint(row.fingerprint!)) {
      // The recorded key may be shown now and wait to be approved again.
      const kept = { presented: row.presented === row.fingerprint ? row.presented : null, claim: null };
      const rest = this.approved(row) ? "" : row.trust === "changed" ? " It still has to be approved again before it can connect."
        : " Whether its approval still counts is not known, because the credential store was not read.";
      return this.confirm(request, `Kept the ${this.approved(row) ? "approved" : "recorded"} identity of ${row.name}. The other key stays refused.${rest}`,
        () => {
          this.store({ ...row, ...kept });
          this.warn("kept", row);
        },
        () => {
          Object.assign(row, kept, { unsaved: false });
          this.log({ event: "kept", machine: row.id });
        });
    }
    if (this.state !== "running") return denied("unavailable", this.reason ?? starting);
    const approved = row.presented;
    if (!approved) return denied("unavailable", `${row.name} does not show a fingerprint now.`);
    if (!fingerprint) {
      return denied("confirmation_required", `Compare the fingerprint of ${row.name} on both screens first.`);
    }
    const mismatch = () => denied("conflict", `The fingerprint does not match what ${row.name} shows. Do not trust it.`);
    if (fingerprint !== shortFingerprint(approved)) return mismatch();
    const taken = () => {
      const holder = this.holder(approved, row.id);
      return holder && denied("conflict", holder.trust === "revoked" || holder.blocked
        ? `${row.name} uses the key of ${holder.name}, which you removed. Forget ${holder.name} first if you want to pair it again.`
        : `${row.name} uses the key of ${holder.name}, which is already stored. Do not trust it.`);
    };
    const conflict = taken();
    if (conflict) return conflict;
    if (action === "trust" &&
        [...this.rows.values()].filter(item => item.trust !== "unpaired").length >= maxTrusted) {
      return denied("capacity", "This workspace already keeps the most machines it can. Forget one first.");
    }
    const replaced = action === "trust" || row.fingerprint === approved ? row.replaced
      : [...row.replaced, row.fingerprint!];
    if (replaced.length > maxReplaced) {
      return denied("capacity", `The key of ${row.name} changed too often. Remove trust, forget it and pair it again.`);
    }
    const secret = newPinSecret();
    try {
      await this.credentials.set(pinName(this.self.machine, row.id), secret);
    } catch {
      if (this.state !== "running") return denied("unavailable", stopped);
      this.reason = storeTrouble;
      this.notify();
      return denied("unavailable", storeTrouble + " Nothing changed.");
    }
    // Anything may have happened while the store was busy.
    if (this.state === "running" && this.reason !== null) {
      this.reason = null;
      this.cleanAll();
      this.notify();
    }
    const refusal = this.state !== "running" ? denied("unavailable", stopped)
      : running.withdrawn ? withdrawn()
      : this.rows.get(row.id) !== row || row.presented !== approved || !waiting() ? mismatch()
      : !answered() ? stale()
      : taken();
    if (refusal) {
      await this.abandon(row, secret);
      return refusal;
    }
    const next = { trust: "paired" as const, fingerprint: approved, presented: null, rejected: null, cleanup: false, claim: null,
      blocked: false, replaced, seal: seal(secret, this.self.machine, row.id, approved) };
    // The recorded key can need its approval again. It is no new identity then.
    const done = action === "trust" ? `Trusted ${row.name}` : row.fingerprint === approved ? `Approved ${row.name} again`
      : `Accepted the new identity of ${row.name}`;
    const outcome = this.confirm(request, `${done}. Its agents still need a working session.`,
    () => {
      // First, because the store forgets what differs with this change. See text/own.ts.
      const said = currentSettings && settle ? settle(currentSettings) : "";
      this.store({ ...row, ...next });
      // The mark was given to an approval that ends here.
      this.records.clearMark(row.id);
      this.warn("accepted", row);
      return said;
    },
    () => {
      // A link that is open now was made with the key that this replaces.
      this.links?.drop(row.id);
      Object.assign(row, next, { unsaved: false });
      this.pins.add(row.id);
      this.retries.delete(row.id);
      this.log({ event: action === "trust" ? "trusted" : "accepted", machine: row.id });
      this.attempt(row);
    }, action === "accept_change" ? approve : undefined);
    if (outcome.status !== "confirmed") await this.abandon(row, secret);
    return outcome;
  }

  // The secret goes first. When the service stops in between, the machine is still
  // listed without trust and can be forgotten again. It is never gone from the list
  // while its secret may still be stored.
  private async forget(request: Request, row: Row): Promise<Outcome> {
    if (row.trust !== "revoked" && row.trust !== "unpaired") {
      return denied("conflict", `Remove trust in ${row.name} before you forget it.`);
    }
    if (row.trust === "revoked") {
      try {
        await this.credentials.delete(pinName(this.self.machine, row.id));
      } catch {
        try {
          this.warnings.notForgotten(this.clock(), row.id, row.name);
        } catch {
          this.log({ event: "not_saved", machine: row.id });
        }
        return denied("unavailable",
          `The stored secret of ${row.name} could not be removed, so it stays revoked. Try again.`);
      }
    }
    return this.confirm(request, row.trust === "revoked"
      ? `Forgot ${row.name}. The block on its key ends. The same key can ask again under any name and could then be approved again.`
      : `Forgot ${row.name}. It must be paired again to return.`,
      () => {
        this.records.remove(row.id);
        this.records.clearMark(row.id);
      },
      () => {
        this.rows.delete(row.id);
        this.log({ event: "forgotten", machine: row.id });
      });
  }
}
