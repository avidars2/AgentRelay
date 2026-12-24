import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  roles, type Capability, type Delivery, type HistoryPage, type HistoryQuery, type Intent, type Message, type Role
} from "../../../dashboard/src/contracts.js";
import type { MessageProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import {
  bounds, historyQuery, intent, isNextPrimary, MessageRefused, name, nextPrimary, parse, posted, recipientList, submission,
  transportEvent, type Posted
} from "./input.js";
import { openChains } from "./chain.js";
import { hasCredential, redact } from "./redact.js";
import { openStore, type Addressed, type DeliveryRow, type MessageRow, type State } from "./store.js";
import type { TextTransport, TransportEvent } from "./transport.js";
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
  clock?: () => number;
  timers?: Timers;
};
// What became of a text that an agent wrote. repeat: it was recorded before.
export type Written = { id: string; repeat: boolean; deliveries: Delivery[] };
// A stored text, for the transport that hands it over. Masked like in the view.
export type Stored = Pick<Message, "id" | "sender" | "kind" | "text" | "at" | "taskId" | "replyTo" | "ackRequested">;

export type MessageService = MessageProvider & {
  // Text written by an agent, or a correction. Only server code may call this:
  // it derives the sender from an authenticated agent, never from a browser.
  // A correction replaces only text of lower authority or of its own sender.
  post(message: Posted, recipients: string[]): Delivery[];
  // The same for an agent that writes over its own channel. admit checks the
  // rules of this moment and names the recipients, or throws. It is asked only
  // for a text that is not recorded yet, so a repeat gets its record.
  write(message: Posted, admit: () => string[]): Written;
  // A stored text, or null. Whoever asks decides who may see it.
  read(messageId: string): Stored | null;
  // Whether this text was handed over to this agent.
  wasHanded(messageId: string, agent: string): boolean;
  // Texts that were handed over to this agent and not confirmed, oldest first,
  // and how many there are. None that is too old to be repeated.
  unconfirmed(agent: string, limit: number): { id: string; copy: boolean }[];
  unconfirmedCount(agent: string): number;
  // It was handed over again, so its outcome is known now.
  received(messageId: string, agent: string): Delivery;
  // The texts that wait for this agent now, oldest first. Nothing is offered.
  waitingFor(agent: string): { id: string; sender: string; copy: boolean }[];
  // How many texts wait, for each agent that any waits for.
  waiting(): ReadonlyMap<string, number>;
  // The operator did something. Chains of texts between agents start again.
  operatorActed(): void;
  // How many texts agents may write in a row without the operator. Stored.
  // Only an operator channel may set it.
  chainLimit(): number;
  setChainLimit(limit: number): void;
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
// How old a text may be when it leaves or is repeated: the default working
// session. One that still waits then fails.
export const maxHoldMs = 2 * 60 * 60_000;
const reasons = {
  frozen: "Everything is frozen. It is sent after you resume.",
  sent: "Sent. No answer has arrived yet.",
  late: "No answer arrived in time. It is not known whether the text arrived. It was not sent again.",
  restarted: "The service restarted before an answer arrived. It is not known whether the text arrived. " +
    "It was not sent again.",
  broken: "The text transport stopped while it took this text. It is not known whether the text left. " +
    "It was not sent again.",
  lost: "This agent has no usable text session now. This text waits for a new one, " +
    "at most two hours from when it was written.",
  old: "Not sent. It waited longer than two hours. Send it again if it still applies.",
  moving: "This role has another primary now. The text goes to that session.",
  withdrawn: "Not sent. The operator withdrew this text.",
  // Otherwise two agents would keep giving each other turns nobody asked for.
  recorded: "Recorded only. An answer to an answer is not sent on.",
  crowded: "Too many texts already wait for this agent. Send again when some have left."
};
// A confirmation only moves forward. Other states never confirm anything.
const progress: Partial<Record<State, number>> = { sent: 0, unknown: 0, delivered: 1, acknowledged: 2, accepted: 3 };
const defaultTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: timer => clearTimeout(timer as NodeJS.Timeout)
};

const vacant = (role: Role) => `No agent is the primary ${role} now. It is sent after you choose one.`;
const digestOf = (message: Posted) => createHash("sha256").update(JSON.stringify([message.sender, message.kind,
  message.to, message.text, message.taskId, message.replyTo, message.ackRequested])).digest("hex");
const clean = (reason: string) => redact(reason).slice(0, bounds.reason);

export function createMessageProvider(options: MessageOptions): MessageService {
  const { db, transport, primary, clock = Date.now, timers = defaultTimers } = options;
  const store = openStore(db);
  const chains = openChains(db);
  const listeners = new Set<() => void>();
  // When the answer to a request that left in this process is late.
  const deadlines = new Map<string, number>();
  const backlog: TransportEvent[] = [];
  let frozen = options.frozen;
  let busy = false;
  let dirty = false;
  let timer: unknown;
  let armed: number | null = null;
  // When the oldest waiting text becomes too old.
  let stale: number | null = null;

  // The process that sent these is gone, and with it the session that could repeat them.
  store.lose(reasons.restarted, clock());
  store.expire(clock() - maxHoldMs, reasons.old, clock());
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
      if (stale !== null && clock() >= stale && store.expire(clock() - maxHoldMs, reasons.old, clock())) dirty = true;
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

  function staleAt() {
    const at = store.oldest();
    return at === null ? null : at + maxHoldMs + 1;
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
          moved.set(to, (moved.get(to) ?? 0) + store.handOver(holder, role, to, at));
          store.dropDouble(holder, role, "Not sent. The role moved to a session that already has this text.", at);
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

  // Offers waiting texts of one agent in order, until the transport defers one.
  function drain(agent: string) {
    for (const row of store.waiting(agent)) {
      // Not its text any more. It must not hold back the texts behind it.
      if (row.role !== null && primary(row.role) !== agent) continue;
      if (clock() - row.at > maxHoldMs) {
        move(row, "failed", reasons.old);
        continue;
      }
      // Written first. A crash from here on leaves "sent", which a restart
      // reports as unknown. It can never be sent twice.
      store.move(row, "sent", reasons.sent, null, clock());
      try {
        const result = submission.parse(transport.submit({ delivery: `${idOf(row.message)}:${row.position}`,
          agent, sender: row.sender, copy: !!row.copy, text: row.body, expires: row.at + maxHoldMs }));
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

  function plan(agent: string, sender: string, role: Role | null): Pick<DeliveryRow, "state" | "reason"> {
    // The service itself is the inbox of the operator.
    if (agent === "operator") return { state: "delivered", reason: null };
    if (store.open(agent) >= bounds.waiting) return { state: "failed", reason: reasons.crowded };
    // A text for a role goes to its primary, so only the route of that one counts.
    const refusal = (role === null || primary(role) === agent ? transport.refusal(agent) : null)
      ?? transport.senderRefusal(sender, agent);
    return refusal ? { state: refusal.state, reason: clean(refusal.reason) }
      : { state: "queued", reason: frozen ? reasons.frozen : null };
  }

  // Asks the other modules before the transaction opens, because they may open
  // their own. With recordOnly no agent is given a turn for this message.
  function prepare(message: Posted, operation: string, digest: string, recipients: string[], recordOnly = false, depth = 0) {
    const { sender } = message;
    const lead = sender === "operator" ? null : primary("orchestrator");
    // Text between agents also goes to the orchestrator, unless it already has it.
    const copied = lead !== null && lead !== sender && !recipients.includes(lead)
      && recipients.some(agent => agent !== "operator");
    const role = message.to.kind === "role" ? message.to.role : null;
    const targets = [...recipients.map(agent => ({ agent, copy: 0 })), ...copied ? [{ agent: lead, copy: 1 }] : []]
      .map(target => ({ ...target, ...recordOnly && target.agent !== "operator"
        ? { state: "withdrawn" as const, reason: reasons.recorded }
        : plan(target.agent, sender, target.copy ? "orchestrator" : role) }));
    return { message, operation, digest, targets, leads: lead === sender, depth };
  }

  // Runs inside a transaction. The caller dispatches after it.
  function write({ message, operation, digest, targets, leads, depth }: ReturnType<typeof prepare>) {
    const at = clock();
    const seq = store.insertMessage({ operation, digest, sender: message.sender, kind: message.kind,
      address: JSON.stringify(message.to), body: message.text, at, task: message.taskId,
      reply_to: message.replyTo === null ? null : seqOf(message.replyTo),
      ack: Number(message.ackRequested) });
    targets.forEach((target, position) => store.insertDelivery({ ...target, message: seq, position, changed: at }));
    if (depth) chains.add(seq, depth);
    if (message.kind === "correction" && store.supersede(seq, message.taskId!, message.sender, leads)) {
      store.withdraw(seq, `Not sent. Correction ${idOf(seq)} replaced this text.`, at);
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
  function take(message: Posted, admit: () => string[], operation: string): Written {
    return unit(() => {
      outsideTransaction();
      const digest = digestOf(message);
      const known = store.byOperation(operation);
      if (known && known.digest !== digest) {
        throw new MessageRefused("op_conflict", "That action identity was already used for another message.");
      }
      const seq = known?.seq ?? create(message, parse(recipientList, admit(), "The list of recipients"), operation, digest);
      return { id: idOf(seq), repeat: !!known, deliveries: store.deliveriesIn([seq]).map(row => visible(current(row))) };
    });
  }

  function create(message: Posted, recipients: string[], operation: string, digest: string) {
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
    if ([message.text, message.taskId ?? "", message.operationId].some(hasCredential)) {
      throw new MessageRefused("invalid", "This text looks like it holds a credential. Remove it, then send again.");
    }
    if (message.replyTo !== null && !store.bySeq(seqOf(message.replyTo))) {
      throw new MessageRefused("unknown_target", "The message that you answer is not in this workspace.");
    }
    // Only a text that another agent may read can keep a chain going.
    const depth = sender !== "operator" && recipients.some(agent => agent !== "operator") ? chains.next(sender) : 0;
    const prepared = prepare(message, operation, digest, recipients, false, depth);
    const seq = store.atomic(() => write(prepared));
    dispatch(prepared);
    return seq;
  }

  function confirm(id: string, agent: string, state: "delivered" | "acknowledged" | "accepted") {
    return unit(() => {
      const seq = seqOf(id);
      const row = store.delivery(seq, agent);
      if (!row) throw new MessageRefused("unknown_target", "That message was not addressed to this agent.");
      const from = progress[row.state];
      if (from === undefined) {
        throw new MessageRefused("conflict", "That text did not reach this agent, so nothing can be confirmed.");
      }
      if (progress[state]! > from) {
        if (row.request !== null) deadlines.delete(row.request);
        move(row, state, null);
      }
      return visible(store.delivery(seq, agent)!);
    });
  }

  // A waiting text as it is at this moment. Nobody has to report that a role lost
  // its primary, and a timer can be late after the computer slept.
  function current(row: Addressed): Addressed {
    if (row.state !== "queued") return row;
    if (clock() - row.at > maxHoldMs) return { ...row, state: "failed", reason: reasons.old };
    const holder = row.role === null ? row.agent : primary(row.role);
    return holder === row.agent ? row : { ...row, reason: holder === null ? vacant(row.role!) : reasons.moving };
  }

  // One query for the deliveries of a whole page, never one per message.
  function withDeliveries<T>(rows: MessageRow[], build: (row: MessageRow, deliveries: DeliveryRow[]) => T) {
    const found = rows.length ? store.deliveriesIn(rows.map(row => row.seq)).map(current) : [];
    return rows.map(row => build(row, found.filter(item => item.message === row.seq)));
  }

  function reassign(role: Role, from: string | null, to: string) {
    return unit(() => {
      parse(z.enum(roles), role, "The role");
      if (parse(name.nullable(), from, "The old primary") === parse(name, to, "The new primary") || to === "operator") {
        throw new MessageRefused("invalid", "Choose another session as the new primary.");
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
      const refusal = transport.refusal(agentId);
      return refusal ? { available: false, reason: refusal.reason } : { available: true };
    },

    // The sender is always the operator. Throws MessageRefused for a refusal.
    async send(input: Extract<Intent, { kind: "message" }>, recipients: string[]): Promise<Delivery[]> {
      const { kind: _, expectedVersion: __, ...body } = parse(intent, input, "The message");
      const to = parse(recipientList, recipients, "The list of recipients");
      return take({ ...body, sender: "operator", kind: "instruction" }, () => to, `send:${body.operationId}`).deliveries;
    },

    post(input: Posted, recipients: string[]) {
      const message = parse(posted, input, "The message");
      const to = parse(recipientList, recipients, "The list of recipients");
      return take(message, () => to, `post:${message.sender}:${message.operationId}`).deliveries;
    },

    write(input: Posted, admit: () => string[]) {
      const message = parse(posted, input, "The message");
      return take(message, admit, `post:${message.sender}:${message.operationId}`);
    },

    read(id: string) {
      const row = store.bySeq(seqOf(id));
      if (!row) return null;
      const { to: _, deliveries: __, ...text } = toMessage(row, []);
      return text;
    },

    wasHanded(id: string, agent: string) {
      const row = store.delivery(seqOf(id), agent);
      return !!row && progress[row.state] !== undefined;
    },

    unconfirmed: (agent: string, limit: number) => store.unconfirmed(agent, clock() - maxHoldMs, limit)
      .map(row => ({ id: idOf(row.message), copy: !!row.copy })),
    unconfirmedCount: (agent: string) => store.unconfirmedCount(agent, clock() - maxHoldMs),
    received: (id: string, agent: string) => confirm(id, agent, "delivered"),
    waitingFor: (agent: string) => store.waiting(agent)
      .filter(row => current(row).state === "queued" && (row.role === null || primary(row.role) === agent))
      .map(row => ({ id: idOf(row.message), sender: row.sender, copy: !!row.copy })),
    waiting: () => new Map(store.waitingCounts().map(row => [row.agent, row.total])),

    operatorActed: () => chains.reset(),
    chainLimit: () => chains.limit(),
    setChainLimit: (limit: number) => chains.setLimit(limit),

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

    // Frozen: new text is recorded and waits, nothing leaves. Outcomes and
    // confirmations of text that already left are still recorded. Resuming
    // sends, so it is refused inside a transaction. Freezing never is: after a
    // rollback it only holds text until the next resume.
    freeze(enabled: boolean) {
      unit(() => {
        if (!enabled) outsideTransaction();
        if (enabled === frozen) return;
        frozen = enabled;
        transport.freeze(enabled);
        if (enabled) {
          if (store.explain(reasons.frozen, clock(), null)) dirty = true;
        } else {
          offer(store.waitingAgents());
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
          throw new MessageRefused("conflict", "That text no longer waits, so it cannot be withdrawn.");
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
