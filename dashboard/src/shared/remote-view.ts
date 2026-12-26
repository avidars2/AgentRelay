import type { Address, Agent, Capability, Delivery, HistoryEntry, HistoryPage, IntentKind, Outcome, WorkspaceView } from "../contracts.js";
import { machineOnly, remoteNeeds, type Move } from "./remote-role.js";
import { masked } from "./secret.js";

// What a remote browser gets (#50). Its page comes from the server of the relay, so whatever is
// sent could be read there by a page that somebody changed. Only fields that are listed here
// leave: no full path, and every free text masked.
//
// The mask protects against somebody who only reads. It knows shapes, so a secret without one
// passes, and so does a path that somebody wrote into a text. Whoever can write to an agent from
// the remote browser can ask it to spell a secret in another way, and that answer passes too. An
// id is sent as it is, and an agent can choose the id of a task.

type Plain = string | number | boolean;
type IsAny<T> = 0 extends 1 & T ? true : false;
// "send" is for numbers, switches and fixed words. A field that can hold any text is "masked", or
// "as it is" for an id, a key or a day. "last name" is for a folder. Whatever holds more than one
// value needs a list of its own.
type Rule<T> = IsAny<T> extends true ? never
  : [NonNullable<T>] extends [Plain] ? string extends NonNullable<T> ? "leave out" | "masked" | "as it is" | "last name" : "leave out" | "send"
  : [NonNullable<T>] extends [readonly (infer Item)[]] ? "leave out" | { readonly each: Rule<Item> }
  : "leave out" | { readonly fields: Sent<NonNullable<T>> };
// Of a union every field that any member has.
type Keys<T> = T extends unknown ? keyof T : never;
type At<T, K extends PropertyKey> = T extends unknown ? K extends keyof T ? T[K] : never : never;
// Every field has to be sorted, at any depth. A new one in the contract stops the build here.
export type Sent<T> = { readonly [K in Keys<T>]-?: Rule<At<T, K>> };

// The view of a remote browser is smaller than that of the machine in three ways. Each has one place:
// paths, hide and the search of remoteSent, all in this file.
// Every field of the contract that holds full paths.
const paths = { folder: "last name", wakeProgram: "leave out", codex: "leave out", runsFrom: "leave out" } as const;
// Every text that is not an id goes through this.
const hide = masked;

const address = { fields: { kind: "send", id: "as it is", role: "send", ids: { each: "as it is" } } } as const satisfies Rule<Address>;
// name: what the chat calls itself.
const claims = { fields: { client: "send", version: "masked", folder: paths.folder, name: "masked", wake: "send" } } as const satisfies Rule<Agent["claims"]>;
const deliveries = { each: { fields: { agent: "as it is", state: "send", reason: "masked" } } } as const satisfies Rule<Delivery[]>;

export const sentView = {
  id: "as it is", name: "masked", version: "send", policyVersion: "send", mode: "send", now: "send", frozen: "send",
  machines: { each: { fields: {
    id: "as it is", name: "masked", platform: "send", host: "send", discovered: "send", trust: "send", connected: "send", route: "masked",
    lastContact: "send", fingerprint: "as it is", presentedFingerprint: "as it is",
    identityWarning: { fields: { fingerprint: "as it is", attempts: "send", firstAt: "send", lastAt: "send" } },
    own: { fields: { here: "send", there: "send", counts: "send", agreed: "send", tasks: "send", frozen: "send",
      differing: { fields: { version: "as it is", chats: { each: { fields: { name: "masked",
        before: { fields: { tierA: "send", paused: "send" } }, now: { fields: { tier: "send", paused: "send" } } } } } } } } }
  } } },
  clients: { each: { fields: {
    id: "as it is", kind: "send", machine: "as it is", fingerprint: "as it is", connectedAt: "send", keptBefore: "send", pausedBefore: "send", claims
  } } },
  agents: { each: { fields: {
    id: "as it is", kind: "send", unlisted: "send", home: { fields: { tier: "send", paused: "send" } }, takesTasks: "send", keptHere: "send",
    worksAt: { each: { fields: { machine: "as it is", tasks: "send", running: "send", primary: "send", paused: "send" } } },
    name: "masked", fingerprint: "as it is", awaySince: "send", machine: "as it is", role: "send", primary: "send", tier: "send", state: "send",
    provider: "masked", model: "masked", usage: { fields: { used: "send", limit: "send", unit: "masked", resetsAt: "send" } }, reportsTo: "as it is",
    session: { fields: { expires: "send", paused: "send" } }, messaging: { fields: { available: "send", reason: "masked" } },
    textsWaiting: "send", textsFromOwn: "send", textsLapsed: "send", claims,
    // yours: that a message of the operator passes a limit on wakes. One from afar does not.
    reach: { fields: { way: "send", reason: "masked", yours: "leave out" } },
    wake: { fields: { enabled: "send", perHour: "send" } },
    wakes: { fields: { lastHour: "send",
      days: { each: { fields: { day: "as it is", route: "send", outcome: "send", count: "send", failed: "send" } } } } },
    wakeProgram: paths.wakeProgram, wakeShared: "send"
  } } },
  tasks: { each: { fields: {
    id: "as it is", version: "send", revision: "send", activeRevision: "send", title: "masked", instruction: "masked", alternative: "masked",
    work: "send", phase: "send", hold: "send", owner: "as it is", origin: "as it is", progress: "send", repository: "masked", milestone: "masked",
    priority: "send", requires: { each: "as it is" }, resources: { each: "masked" }, check: "send", report: "masked", evidence: "masked",
    pending: "send", overdue: "send", changedAt: "send"
  } } },
  approvals: { each: { fields: {
    id: "as it is", taskId: "as it is", taskVersion: "send", revision: "send", kind: "send", action: "masked", requester: "as it is",
    target: "masked", scope: { each: "masked" }, tier: "send", impact: "masked", requestedAt: "send"
  } } },
  messages: { each: { fields: {
    id: "as it is", sender: "as it is", kind: "send", to: address, text: "masked", at: "send", taskId: "as it is", replyTo: "as it is",
    ackRequested: "send", deliveries, writtenOn: "as it is", hadWake: "send", secretConfirmed: "send"
  } } },
  omitted: { fields: { tasks: "send", messages: "send" } },
  routes: { each: { fields: { from: "send", to: "send", tier: "send" } } },
  waking: { fields: {
    enabled: "send", perHour: "send", mostPerHour: "send", total: { fields: { perHour: "send", most: "send", lastHour: "send", roomAt: "send" } },
    inboxHold: { fields: { minutes: "send", least: "send", most: "send" } }, codex: paths.codex
  } },
  chains: { fields: {
    limit: "send", mostLimit: "send", perAgent: "send", mostPerAgent: "send",
    ended: { each: { fields: { at: "send", sender: "as it is", to: address, replyTo: "as it is", limit: "send", reported: "send" } } },
    copiesFull: { each: { fields: { at: "send", sender: "as it is", to: address, replyTo: "as it is", reported: "send" } } },
    unattended: { fields: { until: "send", mostHours: "send" } }
  } },
  textWait: { fields: { hours: "send", mostHours: "send", waitingSince: { each: "send" } } },
  own: { fields: { restarts: "send", mostRestarts: "send", roomAt: "send",
    routes: { each: { fields: { from: "send", to: "send", tier: "send", machine: "as it is" } } } } },
  rolePrompts: { fields: {
    prompts: { each: { fields: { role: "send", version: "send", prompt: "masked", promptIsDefault: "send", reminder: "masked", reminderIsDefault: "send", every: "send" } } },
    bounds: { fields: { prompt: "send", reminder: "send", mostEvery: "send" } }
  } },
  runsFrom: paths.runsFrom,
  // Made anew in forRemote().
  capabilities: "leave out", remote: "leave out"
} as const satisfies Sent<WorkspaceView>;

export const sentEntry = {
  id: "as it is", at: "send", actor: "as it is", category: "send", action: "masked", summary: "masked", taskId: "as it is", revision: "send",
  taskVersion: "send", evidence: "masked", deliveries, writtenOn: "as it is", important: "send"
} as const satisfies Sent<HistoryEntry>;

export const sentOutcome = {
  status: "send", duplicate: "send", version: "send", summary: "masked", code: "send", message: "masked"
} as const satisfies Sent<Outcome>;

// The same lists as the copying below reads them.
export type AnyRule = string | { readonly each: AnyRule } | { readonly fields: { readonly [name: string]: AnyRule } };

// A path that the view had to cut has lost its last name.
const cutPath = /… \[\d+ more characters are not shown\]$/;
// The usual home folders, in which the last name is the one of the person.
const homeFolder = /^(?:[a-z]:)?[\\/]+(?:users|home)[\\/]+[^\\/]+[\\/]*$/i;
const lastName = (path: string) => cutPath.test(path) || homeFolder.test(path) ? null
  // Masked before as well, because a slash can be a part of a token.
  : hide(hide(path).split(/[\\/]/).filter(Boolean).at(-1) ?? "") || null;

function copy(value: unknown, rule: AnyRule): unknown {
  if (value === null) return null;
  if (typeof rule === "string") {
    // Something else than the contract says stays here.
    if (typeof value === "object") return undefined;
    if (typeof value !== "string" || rule === "as it is") return value;
    // The mask never changes a fixed word. Should another text stand in its place, it is masked.
    return rule === "last name" ? lastName(value) : hide(value);
  }
  if (typeof value !== "object") return undefined;
  if ("each" in rule) return Array.isArray(value) ? value.map(item => copy(item, rule.each)) : undefined;
  const made: Record<string, unknown> = {};
  for (const [name, of] of Object.entries(rule.fields)) {
    if (of === "leave out" || !Object.hasOwn(value, name)) continue;
    const kept = copy((value as Record<string, unknown>)[name], of);
    if (kept !== undefined) made[name] = kept;
  }
  return made;
}

// The moves of each kind. A test compares it with moveOf().
export const movesOf = {
  freeze: ["freeze_on", "freeze_off"], decide: ["deny", "approve", "approve_hidden"], message: ["message", "message_elsewhere", "message_secret"],
  create: ["create"], deliver: ["deliver"], correct: ["correct"], cancel: ["cancel"], interrupt: ["interrupt"], verify: ["verify", "verify_hidden"],
  resolve: ["resolve", "resolve_hidden"], reconcile: ["reconcile"], handoff: ["handoff_same", "handoff_stopped", "handoff_looser", "handoff_unknown"], retire: ["retire"],
  grant: ["grant"], role: ["role_primary", "role_other"], replace: ["replace"], tier: ["tier_higher", "tier_lower"],
  route: ["route_looser", "route_stricter"], pause: ["pause_on", "pause_off"], session: ["later_end", "earlier_end", "session_unknown"],
  revoke: ["revoke"], wake: ["wake_less", "wake_more"], wake_all: ["wake_all_off", "wake_all_on"], wake_total: ["wake_total_less", "wake_total_more"],
  inbox_hold: ["inbox_hold"], forget_folder: ["forget_folder"], chain: ["chain_shorter", "chain_longer"], chain_resume: ["chain_resume"],
  own_restarts: ["own_restarts_less", "own_restarts_more"], unattended: ["unattended_off", "unattended_on"],
  write_limit: ["write_limit_less", "write_limit_more"], text_wait: ["text_wait"], role_prompt: ["role_prompt"], role_reminder: ["role_reminder"],
  device: ["device_revoke", "device_trust", "device_forget", "device_accept_change", "device_own", "device_disown"]
} as const satisfies Record<IntentKind, readonly [Move, ...Move[]]>;

// A kind of which every move is only at the machine is not available from afar, with the reason.
function capabilitiesOf(view: WorkspaceView): WorkspaceView["capabilities"] {
  const made: WorkspaceView["capabilities"] = {};
  for (const [kind, moves] of Object.entries(movesOf) as [IntentKind, readonly [Move, ...Move[]]][]) {
    const local: Capability | undefined = Object.hasOwn(view.capabilities, kind) ? view.capabilities[kind] : undefined;
    // Missing means unavailable, here as well.
    if (!local) continue;
    made[kind] = moves.every(move => remoteNeeds[move] === "machine") ? { available: false, reason: machineOnly(moves[0]) }
      : local.available === true ? { available: true } : { available: false, reason: hide(local.reason) };
  }
  return made;
}

// The view, a page of the history and the answer of an action, as a remote browser gets them.
export const forRemote = (view: WorkspaceView): WorkspaceView =>
  ({ ...copy(view, { fields: sentView }) as WorkspaceView, capabilities: capabilitiesOf(view), remote: remoteNeeds });
export const pageForRemote = (page: HistoryPage): HistoryPage =>
  ({ entries: page.entries.map(entry => copy(entry, { fields: sentEntry }) as HistoryEntry), next: page.next });
export const answerForRemote = (outcome: Outcome): Outcome => copy(outcome, { fields: sentOutcome }) as Outcome;
// All of it together, so that a door cannot be given only a part.
export const remoteSent = { view: forRemote, page: pageForRemote, answer: answerForRemote, search: false };
