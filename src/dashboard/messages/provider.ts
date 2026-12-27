import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  roles, type Capability, type Delivery, type HistoryPage, type HistoryQuery, type Intent, type Message, type Role, type WorkspaceView
} from "../../../dashboard/src/contracts.js";
import type { MessageProvider, SecretProof } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { mostNamed } from "../../../dashboard/src/shared/remote-parts.js";
import { openPlaces, placesFromAfar } from "./afar.js";
import {
  bounds, historyQuery, intent, isNextPrimary, MessageRefused, name, nextPrimary, parse, posted, recipientList, submission,
  transportEvent, type Posted
} from "./input.js";
import { mostWindowHours, none, openChains, textLimits, TextRefused, type Depth, type LimitName } from "./chain.js";
import {
  credentialRefusal, sameReaders, secretMoved, secretNeedsReader, secretOtherReaders, secretAtTheMachine, secretStaysHere, secretWaits
} from "../../../dashboard/src/shared/secret.js";
import { hasCredential, redact } from "./redact.js";
import { lapsed, openStore, originOf, ownOperation, type Addressed, type DeliveryRow, type MessageRow, type State, type WaitingRoute } from "./store.js";
import type { Barrier, TextTransport, TransportEvent } from "./transport.js";
import { operatorAt } from "../text/own-frames.js";
import { cursorOf, cursorSeq, idOf, seqOf, toEntry, toMessage, visible } from "./views.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(timer: unknown): void };
export type MessageOptions = {
  // The one shared handle. This module never opens its own.
  db: DatabaseSync;
  transport: TextTransport;
  // Freeze of the workspace at start. The task service stays its source.
  frozen: boolean;
  // The session that is the primary of a role now, from the task service: an
  // active grant with that role, or null. Asked again before each text for a role
  // leaves, so a role change that nobody reports still counts. The primary
  // orchestrator gets a copy of text between agents.
  primary: (role: Role) => string | null;
  // Whether this agent is on this computer for certain. A text that the operator
  // confirmed although it looks like it holds a secret goes to no other one. Absent:
  // to nobody.
  isHere?: (agent: string) => boolean;
  clock?: () => number;
  timers?: Timers;
};
// What became of a text that an agent wrote. repeat: it was recorded before.
export type Written = { id: string; repeat: boolean; deliveries: Delivery[] };
// ageMs: how long ago it was written. heard: the depth that its sender had
// reached elsewhere. reported: the same by the word of its machine alone.
export type Carried = { ageMs: number; heard: Depth; reported: number };
// What only some of the ways to store a text have. named: the readers that the operator
// confirmed a text for that looks like it holds a secret. provenAfar: he gave a proof for that in a
// remote browser. No field of the message says so.
type Extra = { carried?: Carried; named?: string[]; provenAfar?: boolean; mayRestart?: (message: string) => boolean };
// A stored text, for the transport that hands it over. As in the view, so only one
// that the operator confirmed is not masked.
export type Stored = Pick<Message, "id" | "sender" | "kind" | "text" | "at" | "taskId" | "replyTo" | "ackRequested" | "writtenOn"> & {
  // The operator wrote it in a remote browser. Such a text lifts no limit.
  fromAfar: boolean;
};
// A text that the operator wrote on another computer of his, as that one brought it.
export type OwnMessage = { machine: string; id: string; reader: string; text: string; replyTo: string | null; ackRequested: boolean; ageMs: number };

export type MessageService = MessageProvider & {
  // Everything here is frozen and nothing of it is half done. The task service stays the source.
  isFrozen(): boolean;
  // Text written by an agent, or a correction. Only server code may call this:
  // it derives the sender from an authenticated agent, never from a browser.
  // A correction replaces only text of lower authority or of its own sender.
  post(message: Posted, recipients: string[]): Delivery[];
  // The same for an agent that writes over its own channel. admit checks the
  // rules of this moment and names the recipients, or throws. It is asked only
  // for a text that is not recorded yet, so a repeat gets its record.
  // carried: for a text that another machine brought.
  write(message: Posted, admit: () => string[], carried?: Carried): Written;
  // The operator's text from another computer of his. It is recorded as his, with
  // that computer. mayRestart: whether this message lets the chains here start again,
  // asked only when there is one.
  writeOwn(text: OwnMessage, mayRestart: (message: string) => boolean): Written;
  // Fails a text that still waits for this agent, because its sender's machine
  // took it back. The copy for the orchestrator stays. False when it had left.
  recall(messageId: string, agent: string, reason: string): boolean;
  // How deep in a chain a stored text is, and the deepest that these agents were handed.
  depthOf(messageId: string): number;
  heardBy(agents: string[]): Depth;
  // This agent has written as many texts to agents as the one of these that wrote most.
  countOn(agent: string, earlier: string[]): void;
  // A stored text, or null. Whoever asks decides who may see it.
  read(messageId: string): Stored | null;
  // Whether this text was handed over to this agent.
  wasHanded(messageId: string, agent: string): boolean;
  // Texts that were handed over to this agent and not confirmed, oldest first,
  // from behind a message on. None that is too old to be repeated. One whose
  // handover was cut off was perhaps never seen, so the rules of now decide.
  unconfirmed(agent: string, after: string | null, limit: number): { id: string; copy: boolean }[];
  // How many there are, with those that the rules hold back.
  unconfirmedCount(agent: string): number;
  // It was handed over again, so its outcome is known now.
  received(messageId: string, agent: string): Delivery;
  // The texts that this agent could be handed now, oldest first. Nothing is offered.
  waitingFor(agent: string): string[];
  // Those of them that the operator wrote on the signed-in page of this computer. No text
  // that came over any other way is one, whatever name its sender has. One that he wrote
  // in a remote browser is here only once he has let it go, because these pass the limits on wakes.
  waitingFromOperator(agent: string): string[];
  // Those of them that he wrote on another computer of his.
  waitingFromOwn(agent: string): string[];
  // How many those are, for each agent that has any.
  waiting(): ReadonlyMap<string, number>;
  // The same, and when each text was written that waits for any reason, oldest
  // first, once for each reader and at most 500.
  // fromOwn: those of counts that he wrote on another computer of his.
  // fromAfar: the number that letWaitingPass() compares. Null: more than the action takes.
  // ending: how many waiting texts fail once the access of an agent is revoked. These
  // are the ones for this agent alone and the ones that it wrote. Text for a role and
  // copies wait for the next agent with that role.
  waitingTexts(): { counts: ReadonlyMap<string, number>; fromOwn: ReadonlyMap<string, number>; ending: ReadonlyMap<string, number>; since: number[]; fromAfar: number | null };
  // Call after a commit that may have changed a session, a route, a tier or a
  // pause. Fails waiting texts that can never be handed over now, and offers
  // those that nothing holds back any more.
  // gone: the access of this agent was revoked. What it could not write is no
  // news any more.
  review(gone?: (sender: string) => boolean): void;
  // The operator lets the agents go on. Every chain and count of texts between
  // agents starts again, as after an operator text to an agent and after a
  // resume of the workspace.
  letGoOn(): void;
  // Lets the messages that he wrote in a remote browser and that wait now pass the limits on
  // wakes. Those that he writes later do not. waiting: all that wait. With more than most of them
  // it lets none go. messages and chats: those that are new. Stored, and safe inside the
  // transaction of an action. The next change that is told wakes their chats.
  letWaitingPass(most: number): { waiting: number; messages: number; chats: number };
  // No chain is stopped for the next hours, from now on, and all counts start
  // again. null ends that at once. Only an operator channel may call this. Stored,
  // and safe inside the transaction of an action. The freeze action ends it too.
  letWork(hours: number | null): void;
  // How far agents may write without the operator, and whom a limit has stopped.
  chains(): NonNullable<WorkspaceView["chains"]>;
  // Stored. Only an operator channel may set it. It announces nothing, so that
  // it can be a part of the transaction of an action.
  setTextLimit(name: LimitName, value: number): void;
  // How many messages from remote browsers may wait for one chat. The value that counts, for all
  // who ask. The other one stores it, as setTextLimit does.
  remotePlaces(): NonNullable<WorkspaceView["remotePlaces"]>;
  setRemotePlaces(places: number): void;
  // How long a text may wait now, and the most that the operator can choose.
  textWait(): Pick<NonNullable<WorkspaceView["textWait"]>, "hours" | "mostHours">;
  // How many waiting texts would fail with this limit, counted up to 500.
  tooOldAfter(hours: number): number;
  // Call after the commit of setTextLimit("wait"). Texts that are too old now fail.
  followTextWait(): void;
  // How many texts of agents each agent did not take before they became too old.
  lapsed(): ReadonlyMap<string, number>;
  // What a recipient confirmed over an authenticated channel. Recorded while frozen too.
  acknowledge(messageId: string, agent: string): Delivery;
  accept(messageId: string, agent: string): Delivery;
  // A role has a new primary session: a prompt to look now. primary() decides
  // who that is. Text of the role that waits for anybody else moves to it. Text
  // that already left stays where it went. Returns how many moved.
  // from is null when nobody held the role just before.
  reassign(role: Role, from: string | null, to: string): number;
  // The name that the action layer uses for reassign. Same arguments and result.
  primaryChanged(role: Role, from: string | null, to: string): number;
  // The operator takes back a text. Works only while a delivery still waits;
  // recipients that it already left for keep it. Repeating it changes nothing.
  withdraw(messageId: string): Delivery[];
  // All messages kept, so a view can say how many it leaves out.
  count(): number;
  close(): void;
};

// A turn of the managed session may take 120 s. After this an answer is late.
export const answerTimeoutMs = 150_000;
const hourMs = 60 * 60_000;
// How old a text may be when it leaves or is repeated. One that still waits then
// fails. The operator sets it (textLimits.wait). This is the most that any
// machine can have.
export const longestHoldMs = textLimits.wait.most * hourMs;
// More waiting texts than this are not told apart by their age.
export const mostSince = 500;
// How the record names what send() stored. What post() and write() store begins with "post:".
const sentPrefix = "send:";
// The same for what he wrote in a remote browser. The action layer takes an id that begins
// with "relay:" from there and from nowhere else. See ActionOrigin.
// That it lifts no limit by itself is decided in one place for each: send() for the chains here,
// waitingFromOperator() for the limits on wakes, and submit() in text/chats.ts for the
// operator's other computer.
const isFromAfar = (operation: string) => operation.startsWith(`${sentPrefix}relay:`);
const reasons = {
  frozen: "Everything is frozen. It is sent after you resume.",
  sent: "Sent. No answer has arrived yet.",
  late: "No answer arrived in time. It is not known whether the message arrived. It was not sent again.",
  restarted: "The service restarted before an answer arrived. It is not known whether the message arrived. " +
    "It was not sent again.",
  broken: "The text transport stopped while it took this message. It is not known whether the message left. " +
    "It was not sent again.",
  lost: "This agent has no usable text session now. This message waits for a new one, " +
    "until it is older than a message may be.",
  old: lapsed,
  moving: "This role has another primary now. The message goes to that chat.",
  withdrawn: "Not sent. The operator withdrew this message.",
  // Otherwise two agents would keep giving each other turns nobody asked for.
  recorded: "Recorded only. An answer to an answer is not sent on.",
  crowded: "Too many messages already wait for this agent. Send again when some have left.",
  crowdedCopy: "The orchestrator has too many unread copies of messages of this agent, or of all agents. " +
    "Nothing was sent. Send again when it has read some."
};
// A confirmation only moves forward. Other states never confirm anything.
const progress: Partial<Record<State, number>> = { sent: 0, unknown: 0, delivered: 1, acknowledged: 2, accepted: 3 };
const defaultTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: timer => clearTimeout(timer as NodeJS.Timeout)
};

const vacant = (role: Role) => `No agent is the primary ${role} now. It is sent after you choose one.`;
const digestOf = (message: Posted, named?: readonly string[]) => createHash("sha256").update(JSON.stringify([message.sender, message.kind,
  message.to, message.text, message.taskId, message.replyTo, message.ackRequested, ...named ? ["confirmed", ...[...named].sort()] : []])).digest("hex");
const clean = (reason: string) => redact(reason).slice(0, bounds.reason);

export function createMessageProvider(options: MessageOptions): MessageService {
  const { db, transport, primary, isHere = () => false, clock = Date.now, timers = defaultTimers } = options;
  const store = openStore(db);
  const chains = openChains(db), places = openPlaces(db);
  const countOn = db.prepare(`INSERT INTO dash_chain_written SELECT ?1, MAX(texts) FROM dash_chain_written
    WHERE agent IN (SELECT value FROM json_each(?2)) HAVING MAX(texts) > 0
    ON CONFLICT(agent) DO UPDATE SET texts = max(texts, excluded.texts)`);
  const listeners = new Set<() => void>();
  // When the answer to a request that left in this process is late.
  const deadlines = new Map<string, number>();
  // Readers of texts that wait because of their senders.
  const heldFor = new Map<string, Set<string>>();
  const backlog: TransportEvent[] = [];
  let frozen = options.frozen;
  // The last freeze or resume did not come to its end.
  let halfDone = false;
  // The service can end between the freeze and this.
  if (frozen) chains.endWindow();
  else chains.closeOver(clock());
  let busy = false;
  let dirty = false;
  let timer: unknown;
  let armed: number | null = null;
  // When the oldest waiting text becomes too old.
  let stale: number | null = null;
  // The stored limit. A change counts from followTextWait on, so one that is
  // rolled back never counts.
  let holdMs = storedHold();

  // The process that sent these is gone, and with it the session that could repeat them.
  store.lose(reasons.restarted, clock());
  store.expire(clock() - holdMs, reasons.old, clock());
  stale = staleAt();
  arm();
  transport.freeze(frozen);
  const unsubscribe = transport.subscribe(event => {
    backlog.push(parse(transportEvent, event, "The transport event"));
    if (!busy) unit(() => undefined);
  });

  // One caller at a time. Events that arrive meanwhile wait, so an outcome is
  // never handled before its submission is stored. One notice for all of it.
  function unit<T>(work: () => T): T {
    if (busy) return work();
    busy = true;
    try {
      // First, so old texts never count as waiting or leave.
      if (stale !== null && clock() >= stale) {
        if (store.expire(clock() - holdMs, reasons.old, clock())) dirty = true;
        // The time became longer meanwhile. A timer must never fire for it again.
        else stale = staleAt();
      }
      const result = work();
      const problems: unknown[] = [];
      for (let event; (event = backlog.shift());) {
        // One event that cannot be stored must not hold back the others.
        try { handle(event); } catch (error) { problems.push(error); }
      }
      if (problems.length) throw problems[0];
      return result;
    } finally {
      busy = false;
      if (dirty) stale = staleAt();
      arm();
      if (dirty) {
        dirty = false;
        for (const listener of [...listeners]) {
          // A listener that throws must not undo or hide a recorded delivery.
          try { listener(); } catch { /* Its own problem. */ }
        }
      }
    }
  }

  // A text that left inside a transaction would be sent again after a rollback.
  function outsideTransaction() {
    if (db.isTransaction) {
      throw Error("Send text outside a database transaction. A sent text cannot be rolled back.");
    }
  }

  function storedHold() { return chains.limit("wait") * hourMs; }

  function staleAt() {
    const at = store.oldest();
    return at === null ? null : at + holdMs + 1;
  }

  // The only idle timer: the earliest late answer or text that waited too long.
  function arm() {
    const due = [...deadlines.values(), ...stale === null ? [] : [stale]];
    const next = due.length ? Math.min(...due) : null;
    if (next === armed) return;
    if (armed !== null) timers.clear(timer);
    armed = next;
    if (next !== null) timer = timers.set(expire, Math.max(0, next - clock()));
  }

  function expire() {
    armed = null;
    unit(() => {
      for (const [request, due] of deadlines) {
        if (due > clock()) continue;
        deadlines.delete(request);
        const row = store.byRequest(request);
        if (row?.state === "sent") move(row, "unknown", reasons.late);
      }
    });
  }

  function move(row: DeliveryRow, state: State, reason: string | null, request = row.request) {
    store.move(row, state, reason, request, clock());
    dirty = true;
  }

  // Gives waiting text of each role to its primary of this moment. While nobody
  // is primary it stays where it is. Returns how many moved for each new holder.
  // A confirmed text was confirmed for the holder of then. It never moves: every one
  // fails right here, also while frozen, so none can leave when the role comes back.
  function followRoles(only: Role[] = store.waitingRoles()) {
    const moved = new Map<string, number>();
    for (const role of only) {
      const to = primary(role);
      const holders = to === null ? [] : store.holders(to, role);
      if (to === null || !holders.length) continue;
      const at = clock();
      store.atomic(() => {
        // One holder at a time, so a text that waits for two of them moves once.
        for (const holder of holders) {
          for (const row of store.waiting(holder)) {
            if (row.role === role && isKept(row)) store.move(row, "failed", secretMoved, null, at);
          }
          moved.set(to, (moved.get(to) ?? 0) + store.handOver(holder, role, to, at));
          store.dropDouble(holder, role, "Not sent. The role moved to a chat that already has this message.", at);
        }
      });
      dirty = true;
    }
    return moved;
  }

  // Role text moves first, so it can also leave for an agent that is not named here.
  function offer(agents: string[]) {
    if (frozen) return;
    const holders = followRoles().keys();
    for (const agent of new Set([...agents, ...holders])) drain(agent);
  }

  // A text that the operator confirmed although it looks like it holds a secret.
  const isKept = (row: Pick<WaitingRoute, "sender" | "message">) => row.sender === "operator" && store.isConfirmed(row.message);
  // Why such a text can reach nobody any more: its role has another holder than the
  // one that was named, or that one is not on this computer.
  function strayed(row: Omit<WaitingRoute, "at">): Barrier | null {
    if (!isKept(row)) return null;
    const holder = row.role === null ? row.agent : primary(row.role);
    if (holder !== null && holder !== row.agent) return { state: "failed", reason: secretMoved };
    return isNextPrimary(row.agent) || isHere(row.agent) ? null : { state: "failed", reason: secretStaysHere };
  }

  // What the rules of this moment say about texts. Texts of one sender to one
  // reader share the answer, so ask for a new one whenever a rule may have changed.
  function barriers() {
    const known = new Map<string, Barrier | null>();
    return (row: Omit<WaitingRoute, "at">) => {
      const end = strayed(row);
      if (end) return end;
      const { sender, agent, copy, role, origin } = row;
      if (!transport.barrier) return null;
      const key = JSON.stringify([sender, agent, copy, role, origin]);
      if (!known.has(key)) known.set(key, transport.barrier({ sender, agent, copy: !!copy, role, ...origin === null ? {} : { origin } }));
      return known.get(key)!;
    };
  }
  function hold(agent: string, sender: string) {
    const senders = heldFor.get(agent);
    if (senders) senders.add(sender);
    else heldFor.set(agent, new Set([sender]));
  }
  // Whether this text could be handed to its reader now. Its role may have gone
  // to another session.
  const isOpen = (row: Omit<WaitingRoute, "at">, barrier: ReturnType<typeof barriers>) =>
    (row.role === null || primary(row.role) === row.agent) && !barrier(row);

  // Offers waiting texts of one agent in order, until the transport defers one.
  function drain(agent: string) {
    const barrier = barriers();
    for (const row of store.waiting(agent)) {
      // Not its text any more. It must not hold back the texts behind it.
      if (row.role !== null && primary(row.role) !== agent) continue;
      if (clock() - row.at > holdMs) {
        move(row, "failed", reasons.old);
        continue;
      }
      const barred = barrier(row);
      if (barred) {
        if (barred.state === "failed") move(row, "failed", clean(barred.reason));
        else hold(agent, row.sender);
        continue;
      }
      // Written first. A crash from here on leaves "sent", which a restart
      // reports as unknown. It can never be sent twice.
      store.move(row, "sent", reasons.sent, null, clock());
      try {
        const result = submission.parse(transport.submit({ delivery: `${idOf(row.message)}:${row.position}`,
          agent, sender: row.sender, copy: !!row.copy, text: row.body, expires: row.at + holdMs }));
        // No session carries text for this agent any more. Nothing left, so it still waits.
        const lost = result.state === "unsupported" && transport.refusal(agent)?.state === "unsupported";
        if (result.state === "deferred" || lost) {
          store.move(row, "queued", row.reason, null, row.changed);
          if (store.explain(lost ? reasons.lost : clean(result.reason), clock(), agent)) dirty = true;
          return;
        }
        if (result.state === "submitted") {
          move(row, "sent", reasons.sent, result.request);
          if (row.sender !== "operator") chains.heard(agent, row.message);
          deadlines.set(result.request, clock() + answerTimeoutMs);
        } else {
          move(row, result.state, clean(result.reason));
        }
      } catch {
        move(row, "unknown", reasons.broken);
        return;
      }
    }
  }

  function handle(event: TransportEvent) {
    if (event.type === "route") {
      if (!frozen) offer([event.agent]);
      else if (store.explain(reasons.frozen, clock(), event.agent)) dirty = true;
      return;
    }
    const row = store.byRequest(event.request);
    const from = row && progress[row.state];
    if (!row || from === undefined) return;
    if (event.state === "waiting" || event.state === "returned") {
      // Never back from a receipt.
      if (from > 0) return;
      deadlines.delete(event.request);
      if (event.state === "returned") return move(row, "queued", null, null);
      const reason = clean(event.reason);
      // Whoever holds it now has a limit of its own.
      deadlines.set(event.request, store.bySeq(row.message)!.at + longestHoldMs + answerTimeoutMs);
      if (row.state !== "sent" || row.reason !== reason) move(row, "sent", reason);
      return;
    }
    if (event.state === "failed" || event.state === "unknown") {
      const reason = clean(event.reason);
      // Never back from a confirmed receipt, and no notice for a repeat.
      if (from > 0 || (row.state === event.state && row.reason === reason)) return;
      deadlines.delete(event.request);
      move(row, event.state, reason);
      return;
    }
    if (progress[event.state]! <= from) return;
    const reply = event.state === "delivered" && event.reply !== null ? answer(row, event.reply) : null;
    // Together, so a receipt is never stored without the answer that came with it.
    store.atomic(() => {
      move(row, event.state, null);
      if (reply) write(reply);
    });
    deadlines.delete(event.request);
    if (reply) dispatch(reply);
  }

  // The reply is a message of its own, from the recipient to the first sender.
  function answer(row: DeliveryRow, reply: string) {
    const first = store.bySeq(row.message)!;
    const message: Posted = { operationId: `${row.message}:${row.agent}`, sender: row.agent, kind: "message",
      to: { kind: "agent", id: first.sender }, text: redact(reply), taskId: first.task, replyTo: idOf(first.seq),
      ackRequested: false };
    return prepare(message, `reply:${message.operationId}`, digestOf(message), [first.sender], first.reply_to !== null);
  }

  // The operator, the agents and the copies for the orchestrator have places of
  // their own, so nobody can take the last place of another. One agent gets only
  // a part of those for agents and for copies. What the operator writes away from this
  // machine has places apart: ten from other computers of his, and some from remote
  // browsers, because there it is the same person, not at the machine. He sets how many.
  function isFull(agent: string, sender: string, copy: number, away: "own" | "afar" | null = null) {
    const open = store.open(agent, sender);
    if (away) return away === "own" ? open.own >= bounds.own : open.afar >= places.now().places;
    if (copy) return open.copies >= bounds.waiting || open.senderCopies >= chains.limit("unread");
    if (sender === "operator") return open.operator >= bounds.waiting;
    return open.agents >= bounds.waiting || open.sender >= chains.limit("unread");
  }

  function plan(agent: string, sender: string, role: Role | null, copy: number, away: "own" | "afar" | null): Pick<DeliveryRow, "state" | "reason"> {
    // The service itself is the inbox of the operator.
    if (agent === "operator") return { state: "delivered", reason: null };
    if (isFull(agent, sender, copy, away)) return { state: "failed", reason: copy ? reasons.crowdedCopy : reasons.crowded };
    // A text for a role goes to its primary, so only the route of that one counts.
    const refusal = (role === null || primary(role) === agent ? transport.refusal(agent) : null)
      ?? transport.senderRefusal(sender, agent);
    return refusal ? { state: refusal.state, reason: clean(refusal.reason) }
      : { state: "queued", reason: frozen ? reasons.frozen : null };
  }

  // Asks the other modules before the transaction opens, because they may open
  // their own. With recordOnly no agent is given a turn for this message.
  function prepare(message: Posted, operation: string, digest: string, recipients: string[], recordOnly = false, depth: Depth | null = null, ageMs = 0,
    back: string | null = null, confirmed = false) {
    const { sender } = message;
    const lead = sender === "operator" ? null : primary("orchestrator");
    // Text between agents also goes to the orchestrator, unless it already has it.
    const copied = lead !== null && lead !== sender && !recipients.includes(lead)
      && recipients.some(agent => agent !== "operator");
    const role = message.to.kind === "role" ? message.to.role : null;
    const away = originOf(operation) !== null ? "own" : isFromAfar(operation) ? "afar" : null;
    const targets = [...recipients.map(agent => ({ agent, copy: 0 })), ...copied ? [{ agent: lead, copy: 1 }] : [],
      ...back === null ? [] : [{ agent: operatorAt(back), copy: 0 }]]
      .map(target => ({ ...target, ...recordOnly && target.agent !== "operator"
        ? { state: "withdrawn" as const, reason: reasons.recorded }
        : plan(target.agent, sender, target.copy ? "orchestrator" : role, target.copy, away) }));
    return { message, operation, digest, targets, leads: lead === sender, depth, ageMs, confirmed };
  }

  // Runs inside a transaction. The caller dispatches after it.
  function write({ message, operation, digest, targets, leads, depth, ageMs, confirmed }: ReturnType<typeof prepare>) {
    const at = clock();
    const seq = store.insertMessage({ operation, digest, sender: message.sender, kind: message.kind,
      address: JSON.stringify(message.to), body: message.text, at: at - ageMs, task: message.taskId,
      reply_to: message.replyTo === null ? null : seqOf(message.replyTo),
      ack: Number(message.ackRequested) });
    if (confirmed) store.confirmText(seq);
    targets.forEach((target, position) => store.insertDelivery({ ...target, message: seq, position, changed: at }));
    if (depth) {
      chains.add(seq, message.sender, depth);
      if (targets.some(target => target.copy)) chains.copyStored(message.sender);
    }
    if (message.kind === "correction" && store.supersede(seq, message.taskId!, message.sender, leads)) {
      store.withdraw(seq, `Not sent. Correction ${idOf(seq)} replaced this message.`, at);
    }
    dirty = true;
    return seq;
  }

  function dispatch({ targets }: ReturnType<typeof prepare>) {
    const agents = targets.filter(target => target.state === "queued").map(target => target.agent);
    if (agents.length) offer(agents);
  }

  // The recorded operation is looked up before any other check. A repeat
  // returns what was recorded then and sends nothing.
  function take(message: Posted, admit: () => string[], operation: string, extra: Extra = {}): Written {
    return unit(() => {
      outsideTransaction();
      const digest = digestOf(message, extra.named);
      const known = store.byOperation(operation);
      if (known && known.digest !== digest) {
        throw new MessageRefused("op_conflict", "That action identity was already used for another message.");
      }
      const seq = known?.seq ?? create(message, parse(recipientList, admit(), "The list of recipients"), operation, digest, extra);
      return { id: idOf(seq), repeat: !!known, deliveries: store.deliveriesIn([seq]).map(row => visible(current(row))) };
    });
  }

  function create(message: Posted, recipients: string[], operation: string, digest: string, { carried, named, provenAfar, mayRestart }: Extra) {
    const { ageMs, heard, reported } = carried ?? { ageMs: 0, heard: none, reported: 0 };
    const { to, sender } = message;
    const fits = to.kind === "agent" ? recipients.length === 1 && recipients[0] === to.id
      : to.kind === "role" ? recipients.length === 1 && (!isNextPrimary(recipients[0]!) || recipients[0] === nextPrimary(to.role))
      : new Set(to.ids).size === to.ids.length && recipients.every(agent => to.ids.includes(agent));
    if (!fits || new Set(recipients).size !== recipients.length) {
      throw new MessageRefused("invalid", "The recipients do not match the address.");
    }
    if (recipients.includes(sender)) throw new MessageRefused("invalid", "Choose somebody other than the sender.");
    if (message.kind === "correction" && message.taskId === null) {
      throw new MessageRefused("invalid", "A correction names the task that it corrects.");
    }
    // From a remote browser only with a proof for this very text, whatever the rule there says. A
    // confirmed text is shown in full.
    if (named && isFromAfar(operation) && provenAfar !== true) throw new MessageRefused("forbidden", secretAtTheMachine);
    // The operator can confirm his text, never a name that is stored next to it.
    const kept = !!named && sender === "operator" && hasCredential(message.text);
    if ([kept ? "" : message.text, message.taskId ?? "", message.operationId].some(hasCredential)) {
      throw new MessageRefused("invalid", credentialRefusal);
    }
    if (kept && recipients.some(agent => !isNextPrimary(agent) && !isHere(agent))) {
      throw new MessageRefused("forbidden", secretStaysHere);
    }
    if (kept && to.kind === "role" && primary(to.role) === null) throw new MessageRefused("unavailable", secretNeedsReader(to.role));
    // Also a retry: the readers of then can be others now.
    if (named && !sameReaders(named, recipients)) throw new MessageRefused("stale", secretOtherReaders);
    const first = message.replyTo === null ? undefined : store.bySeq(seqOf(message.replyTo));
    if (message.replyTo !== null && !first) {
      throw new MessageRefused("unknown_target", "The message that you answer is not in this workspace.");
    }
    // Only a text that another agent may read can keep a chain going.
    const readers = recipients.filter(agent => agent !== "operator");
    const depth = sender !== "operator" && readers.length ? nextDepth(message, heard, reported) : null;
    const toOperator = sender !== "operator" && !readers.length;
    if (toOperator) stopAt(chains.nextAnswer(message, clock()));
    // The answer to a text from another computer of the operator goes back there too.
    const back = toOperator && first?.sender === "operator" ? originOf(first.operation) : null;
    const prepared = prepare(message, operation, digest, recipients, false, depth, ageMs, back, kept);
    if (depth) refuseFull(prepared);
    const seq = store.atomic(() => {
      if (toOperator) chains.addAnswer(sender);
      return write(prepared);
    });
    if (kept) store.remember(seq);
    // The operator takes part again. A role that nobody holds is no agent yet. Where that
    // is counted, only a chain that has ended is worth it, and without a count there is no reset.
    if (sender === "operator" && readers.some(agent => !isNextPrimary(agent)) &&
      (mayRestart ? chains.isStopped() && mayRestart(idOf(seq)) : !chains.isEmpty())) letGoOn();
    dispatch(prepared);
    return seq;
  }

  function nextDepth(message: Posted, heard: Depth, reported: number): Depth {
    const next = chains.next(message, clock(), heard, reported);
    if ("depth" in next) return next;
    return stopAt(next);
  }
  function stopAt(end: { refused: TextRefused; news: boolean }): never;
  function stopAt(end: { refused: TextRefused; news: boolean } | null): void;
  function stopAt(end: { refused: TextRefused; news: boolean } | null) {
    if (!end) return;
    if (end.news) dirty = true;
    throw end.refused;
  }

  // Stores nothing for a text that no reader has a place for. Without its copy
  // the orchestrator would not know what the agents write, so then neither.
  function refuseFull({ message, targets }: ReturnType<typeof prepare>) {
    if (targets.some(target => target.reason === reasons.crowdedCopy)) {
      stopAt({ refused: new TextRefused("copy_full", reasons.crowdedCopy), news: chains.copyRefused(message, clock()) });
    }
    if (targets.every(target => target.copy || target.reason === reasons.crowded)) throw new TextRefused("reader_full", reasons.crowded);
  }

  function letGoOn() {
    if (chains.reset()) dirty = true;
  }

  function confirm(id: string, agent: string, state: "delivered" | "acknowledged" | "accepted") {
    return unit(() => {
      const seq = seqOf(id);
      const row = store.delivery(seq, agent);
      if (!row) throw new MessageRefused("unknown_target", "That message was not addressed to this agent.");
      const from = progress[row.state];
      if (from === undefined) {
        throw new MessageRefused("conflict", "That message did not reach this agent, so nothing can be confirmed.");
      }
      if (progress[state]! > from) {
        // The handover that was cut off may have ended before this was stored.
        if (row.state === "unknown") chains.heard(agent, seq);
        if (row.request !== null) deadlines.delete(row.request);
        move(row, state, null);
      }
      return visible(store.delivery(seq, agent)!);
    });
  }

  // A waiting text as it is at this moment. Nobody has to report that a role lost
  // its primary, and a timer can be late after the computer slept.
  function current(row: Addressed, barrier = barriers()): Addressed {
    if (row.state !== "queued") return row;
    if (clock() - row.at > holdMs) return { ...row, state: "failed", reason: reasons.old };
    const end = strayed(row);
    if (end) return { ...row, state: "failed", reason: clean(end.reason) };
    const holder = row.role === null ? row.agent : primary(row.role);
    if (holder !== row.agent) return { ...row, reason: holder !== null ? reasons.moving : isKept(row) ? secretWaits(row.role!) : vacant(row.role!) };
    const barred = barrier(row);
    if (!barred) return row;
    return { ...row, state: barred.state === "failed" ? "failed" : row.state, reason: clean(barred.reason) };
  }

  // The texts that could be handed to this agent now, oldest first.
  function openFor(agent: string) {
    const barrier = barriers();
    return store.waiting(agent).filter(row => clock() - row.at <= holdMs && isOpen(row, barrier));
  }

  // One query for the deliveries of a whole page, never one per message.
  function withDeliveries<T>(rows: MessageRow[], build: (row: MessageRow, deliveries: DeliveryRow[]) => T) {
    const barrier = barriers();
    const found = rows.length ? store.deliveriesIn(rows.map(row => row.seq)).map(row => current(row, barrier)) : [];
    return rows.map(row => build(row, found.filter(item => item.message === row.seq)));
  }

  // The operator wrote it on another computer of his.
  const isFromOwn = (row: Pick<WaitingRoute, "sender" | "origin">) => row.sender === "operator" && row.origin !== null;

  function waitingTexts() {
    const barrier = barriers();
    const counts = new Map<string, number>(), fromOwn = new Map<string, number>(), ending = new Map<string, number>();
    const stored = store.waitingRoutes();
    // Each message once. One that is too old counts until it has failed, as the action counts it.
    const afar = new Set(stored.filter(row => row.afar === 1).map(row => row.message)).size;
    // One that is too old does not wait any more, also when its timer is late.
    const rows = stored.filter(row => clock() - row.at <= holdMs);
    for (const row of rows) if (isOpen(row, barrier)) {
      for (const map of isFromOwn(row) ? [counts, fromOwn] : [counts]) map.set(row.agent, (map.get(row.agent) ?? 0) + 1);
    }
    for (const row of rows) if (!row.copy) for (const agent of row.role === null ? [row.agent, row.sender] : [row.sender]) {
      ending.set(agent, (ending.get(agent) ?? 0) + 1);
    }
    return { counts, fromOwn, ending, since: rows.map(row => row.at).sort((a, b) => a - b).slice(0, mostSince), fromAfar: afar <= mostNamed ? afar : null };
  }

  function reassign(role: Role, from: string | null, to: string) {
    return unit(() => {
      parse(z.enum(roles), role, "The role");
      if (parse(name.nullable(), from, "The old primary") === parse(name, to, "The new primary") || to === "operator") {
        throw new MessageRefused("invalid", "Choose another chat as the new primary.");
      }
      outsideTransaction();
      const moved = followRoles([role]);
      if (frozen) for (const holder of moved.keys()) store.explain(reasons.frozen, clock(), holder);
      // Also when nothing moved: the same agent may have its role back.
      offer([to, ...moved.keys()]);
      return [...moved.values()].reduce((sum, count) => sum + count, 0);
    });
  }

  return {
    list(limit: number): Message[] {
      return withDeliveries(store.newest(Math.min(limits.messages, Math.max(0, Math.trunc(limit) || 0))),
        toMessage);
    },

    capability(agentId: string): Capability {
      if (!name.safeParse(agentId).success) {
        return { available: false, reason: "That is not an agent of this workspace." };
      }
      const refusal = transport.refusal(agentId) ?? transport.senderRefusal("operator", agentId);
      return refusal ? { available: false, reason: refusal.reason } : { available: true };
    },

    // The sender is always the operator. Throws MessageRefused for a refusal.
    async send(input: Extract<Intent, { kind: "message" }>, recipients: string[], proof?: SecretProof): Promise<Delivery[]> {
      const { kind: _, expectedVersion: __, secretConfirmedFor, ...body } = parse(intent, input, "The message");
      const to = parse(recipientList, recipients, "The list of recipients");
      const operation = sentPrefix + body.operationId;
      return take({ ...body, sender: "operator", kind: "instruction" }, () => to, operation,
        { named: secretConfirmedFor, provenAfar: proof?.secretProven === true, ...isFromAfar(operation) && { mayRestart: () => false } }).deliveries;
    },

    post(input: Posted, recipients: string[]) {
      const message = parse(posted, input, "The message");
      const to = parse(recipientList, recipients, "The list of recipients");
      return take(message, () => to, `post:${message.sender}:${message.operationId}`).deliveries;
    },

    write(input: Posted, admit: () => string[], carried?: Carried) {
      const message = parse(posted, input, "The message");
      return take(message, admit, `post:${message.sender}:${message.operationId}`, { carried });
    },

    writeOwn({ machine, id, reader, text, replyTo, ackRequested, ageMs }: OwnMessage, mayRestart: (message: string) => boolean) {
      const message = parse(posted, { operationId: id, sender: "operator", kind: "instruction", to: { kind: "agent", id: reader }, text,
        taskId: null, replyTo, ackRequested }, "The message");
      return take(message, () => {
        if (isFull(reader, "operator", 0, "own")) throw new TextRefused("reader_full", reasons.crowded);
        return [reader];
      }, ownOperation(machine, id), { carried: { ageMs, heard: none, reported: 0 }, mayRestart });
    },

    recall(id: string, agent: string, reason: string) {
      return unit(() => {
        const row = store.delivery(seqOf(id), agent);
        if (row?.state !== "queued") return false;
        move(row, "failed", clean(reason));
        return true;
      });
    },
    depthOf: (id: string) => chains.depthOf(seqOf(id), clock()),
    countOn(agent: string, earlier: string[]) { countOn.run(agent, JSON.stringify(earlier)); },
    heardBy: (agents: string[]) => chains.heardBy(agents, clock()),

    read(id: string) {
      const row = store.bySeq(seqOf(id));
      if (!row) return null;
      const { to: _, deliveries: __, secretConfirmed: ___, ...text } = toMessage(row, []);
      return { ...text, fromAfar: isFromAfar(row.operation) };
    },

    wasHanded(id: string, agent: string) {
      const row = store.delivery(seqOf(id), agent);
      return !!row && progress[row.state] !== undefined;
    },

    unconfirmed(agent: string, after: string | null, limit: number) {
      const barrier = barriers();
      const found: { id: string; copy: boolean }[] = [];
      let from = after === null ? 0 : seqOf(after);
      for (let rows; found.length < limit && (rows = store.unconfirmed(agent, clock() - holdMs, from, limit)).length;) {
        from = rows.at(-1)!.message;
        for (const row of rows) {
          if (found.length < limit && (row.state !== "unknown" || isOpen(row, barrier))) found.push({ id: idOf(row.message), copy: !!row.copy });
        }
      }
      return found;
    },
    unconfirmedCount: (agent: string) => store.unconfirmedCount(agent, clock() - holdMs),
    received: (id: string, agent: string) => confirm(id, agent, "delivered"),
    waitingFor: (agent: string) => openFor(agent).map(row => idOf(row.message)),
    waitingFromOperator: (agent: string) => openFor(agent)
      .filter(row => row.sender === "operator" && row.operation.startsWith(sentPrefix) && (!isFromAfar(row.operation) || store.isLetGo(row.message))).map(row => idOf(row.message)),
    waitingFromOwn: (agent: string) => openFor(agent).filter(isFromOwn).map(row => idOf(row.message)),
    waiting: () => waitingTexts().counts,
    waitingTexts,

    review(gone = () => false) {
      unit(() => {
        outsideTransaction();
        for (const { sender } of chains.copiesFull()) if (gone(sender)) {
          chains.copyStored(sender);
          dirty = true;
        }
        const barrier = barriers();
        const free = new Set<string>();
        const held = new Map([...heldFor]);
        heldFor.clear();
        for (const row of store.waitingRoutes()) {
          const barred = barrier(row);
          if (barred?.state === "failed") {
            store.move(row, "failed", clean(barred.reason), null, clock());
            dirty = true;
          } else if (barred) hold(row.agent, row.sender);
          else if (held.get(row.agent)?.has(row.sender)) free.add(row.agent);
        }
        if (free.size) offer([...free]);
      });
    },

    // Told also when no chain was stopped: a message that was let go can wake its chat now.
    letGoOn: () => { unit(() => { letGoOn(); dirty = true; }); },
    letWaitingPass(most: number) {
      const found = store.fromAfar();
      if (found.waiting <= most) store.letGo();
      return found;
    },
    letWork(hours: number | null) {
      if (hours === null) chains.endWindow();
      else chains.startWindow(clock() + z.int().min(1).max(mostWindowHours).parse(hours) * hourMs);
    },
    chains() {
      // Only while it lasts. The orchestrator ends it by reading.
      const refused = chains.copiesFull();
      const lead = refused.length ? primary("orchestrator") : null;
      const copiesFull = lead === null ? [] : refused.filter(({ sender }) => isFull(lead, sender, 1));
      return { ...chains.report(clock()), copiesFull };
    },
    setTextLimit: (name: LimitName, value: number) => chains.setLimit(name, value),
    remotePlaces: () => ({ ...places.now(), most: placesFromAfar.most }),
    setRemotePlaces: places.set,
    textWait: () => ({ hours: holdMs / hourMs, mostHours: textLimits.wait.most }),
    // Without those that are too old already. No change of the time fails them.
    tooOldAfter(hours: number) {
      const now = clock();
      return Math.min(mostSince, Math.max(0, store.countBefore(now - hours * hourMs) - store.countBefore(now - holdMs)));
    },
    followTextWait() {
      outsideTransaction();
      // A unit fails first what is too old. So what had passed the old time stays
      // failed, also when its timer is late.
      unit(() => {
        holdMs = storedHold();
        stale = staleAt();
      });
      unit(() => undefined);
    },
    lapsed: () => new Map(store.lapsed().map(row => [row.agent, row.total])),

    acknowledge: (id, agent) => confirm(id, agent, "acknowledged"),
    accept: (id, agent) => confirm(id, agent, "accepted"),

    // Newest first. The cursor names the last row shown, so later messages
    // never repeat or skip a row.
    history(input: HistoryQuery): HistoryPage {
      const query = parse(historyQuery, input, "The history query");
      const limit = Math.min(limits.historyPage, Math.max(1, Math.trunc(query.limit ?? 20) || 20));
      const search = query.search?.trim().slice(0, 200);
      const rows = store.page({ before: cursorSeq(query.cursor), task: query.taskId || null,
        important: !!query.importantOnly, limit: limit + 1,
        search: search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null });
      return { entries: withDeliveries(rows.slice(0, limit), toEntry),
        next: rows.length > limit ? cursorOf(rows[limit - 1]!.seq) : null };
    },

    // Whether nothing leaves, and the last freeze came to its end.
    isFrozen: () => frozen && !halfDone,

    // Frozen: new text is recorded and waits, nothing leaves. Outcomes and
    // confirmations of text that already left are still recorded. Resuming
    // sends, so it is refused inside a transaction. Freezing never is: after a
    // rollback it only holds text until the next resume. keepChains: a resume from a
    // remote browser starts no chain again that a limit has stopped.
    freeze(enabled: boolean, keepChains = false) {
      unit(() => {
        if (!enabled) outsideTransaction();
        if (enabled === frozen && !halfDone) return;
        halfDone = true;
        frozen = enabled;
        try {
          transport.freeze(enabled);
          if (enabled) {
            if (store.explain(reasons.frozen, clock(), null)) dirty = true;
          } else {
            if (!keepChains) letGoOn();
            offer(store.waitingAgents());
          }
          halfDone = false;
        } catch (error) {
          // Whichever of the two failed: nothing leaves until one has worked. A repeat does it all.
          frozen = true;
          throw error;
        }
      });
    },

    reassign,
    primaryChanged: reassign,

    withdraw(messageId: string) {
      return unit(() => {
        outsideTransaction();
        const seq = seqOf(messageId);
        if (!store.bySeq(seq)) throw new MessageRefused("unknown_target", "That message is not in this workspace.");
        if (store.takeBack(seq, reasons.withdrawn, clock())) dirty = true;
        const rows = store.deliveriesIn([seq]);
        if (!rows.some(row => row.state === "withdrawn")) {
          throw new MessageRefused("conflict", "That message no longer waits, so it cannot be withdrawn.");
        }
        return rows.map(row => visible(current(row)));
      });
    },

    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    count: () => store.total(),

    close() {
      unsubscribe();
      listeners.clear();
      deadlines.clear();
      stale = null;
      arm();
    }
  };
}
