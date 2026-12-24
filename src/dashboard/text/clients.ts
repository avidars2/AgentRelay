// The text calls of a connector on the private socket. docs/ar12/frames.md is
// the contract. The sender is always the agent whose key was proven on the
// connection. Text is data: it is stored and handed over, and never run.
import type { Address, Claims as ShownClaims, Role, Tier } from "../../../dashboard/src/contracts.js";
import { MessageRefused, TextRefused, type MessageService, type Outbound, type Timers } from "../messages/index.js";
import { nextPrimary } from "../messages/input.js";
import { hasCredential } from "../messages/redact.js";
import {
  callFrame, callLimits, idOfCall, textBytes, type Answer, type Call, type CallOf, type Claims, type HandedText,
  type RefusalCode, type Result, type Stop, type StopCode, type WaitEnd
} from "./client-frames.js";
import type { ClientTransport } from "./client-transport.js";
import { limiter } from "./frames.js";
import type { Kinds } from "./router.js";
import type { Grant, TextRules } from "./rules.js";

export type Caller = { fingerprint: string; send(frame: Answer): boolean; end(): void };

// Frames of one key in a minute, over all its connections.
const callsPerMinute = 120;
const reasons = {
  invalid: "The service does not accept this call as written.",
  hello_first: "Say hello first on this connection.",
  guest: "This key belongs to a managed text guest. It cannot use these calls.",
  rate: "Too many calls in this minute. Try again in a moment.",
  failed: "The service met a problem. Repeat the same call.",
  claim_fixed: "This connection already belongs to another chat.",
  no_session: "The operator has not started a working session for this agent yet.",
  expired: "The working session of this agent has ended. The operator can extend it.",
  frozen: "The operator froze everything. Text waits until it is resumed.",
  paused: "The operator paused this agent. Its text waits until it is resumed.",
  usage: "This agent reported that its usage is used up. Its text waits until it reports that there is some again.",
  untrusted: "The machine of this agent is not trusted now.",
  busy: "This connection already has an open wait of this kind.",
  unknown_agent: "There is no such agent in this workspace, or its access was revoked.",
  unknown_task: "There is no such task that this agent may read.",
  unknown_message: "No such text was handed over to this agent.",
  self: "The recipient is this agent itself. Choose somebody else.",
  credential: "This text looks like it holds a password or token. Remove it, then send again.",
  op_conflict: "This opId was already used for another text."
} satisfies Partial<Record<RefusalCode, string>>;

const taskElsewhere = "The reader is a chat on another machine, which cannot read a task of this one. Send the text without the task.";

class Refused extends Error {
  constructor(readonly code: RefusalCode, message: string) { super(message); }
}
const refuse = (code: keyof typeof reasons): never => { throw new Refused(code, reasons[code]); };
const endOf = (code: StopCode): WaitEnd => code === "expired" || code === "frozen" ? code : "held";

type Wait = { id: number; handover: boolean; agent: string; until: number; timer?: unknown; finish(end: WaitEnd): void };
type Connection = {
  claims: Claims | null;
  // Its agent, as last seen. Only for text that waits. Each call asks again.
  agent: string | null;
  waits: Wait[];
  // Waiting texts that a wait without handover has already told of.
  told: Set<string>;
};

export function createClientCalls({ messages, transport, rules, kinds, stopOf, isGuest, mayRead, changed, nameOf, lastOf, clock, timers }: {
  messages: MessageService;
  transport: ClientTransport;
  rules: TextRules;
  kinds: Kinds;
  // Why this agent gets no text and can send none now, or null.
  stopOf(agent: string): Stop | null;
  // Whether this connection is a managed guest.
  isGuest(caller: Caller): boolean;
  // Whether the agent of this key may read this task.
  mayRead(key: string, task: string): boolean;
  // An agent takes text from now on, or shown() or shared() have changed.
  changed(): void;
  nameOf(agent: string): string | null;
  // The last role and tier of an agent whose access was revoked.
  lastOf(agent: string): { role: Role; tier: Tier } | null;
  clock: () => number;
  timers: Timers;
}) {
  const connections = new Map<Caller, Connection>();
  // By key, so that a new connection does not start a new minute.
  const rates = new Map<string, { since: number; admit(): boolean }>();

  function admitFrame(key: string) {
    let rate = rates.get(key);
    if (!rate || clock() - rate.since >= 60_000) {
      for (const [old, { since }] of rates) if (clock() - since >= 60_000) rates.delete(old);
      rate = { since: clock(), admit: limiter(callsPerMinute, clock) };
      rates.set(key, rate);
    }
    return rate.admit();
  }

  const running = (grant: Grant | null) => grant && grant.expires > clock() ? grant : null;
  function goesOn(agent: string) {
    const stop = stopOf(agent);
    if (stop) refuse(stop.code);
  }

  // Follows the session of a connection, and lets its text wait from then on.
  function follow(connection: Connection, grant: Grant | null) {
    const agent = running(grant)?.session ?? null;
    if (agent === connection.agent) return;
    connection.agent = agent;
    connection.told.clear();
    if (agent === null) return;
    const isNew = kinds.of(agent) === null;
    if (kinds.settle(agent, "client")) transport.open(agent);
    if (isNew) changed();
  }

  // The chat that a claim names for waking, or null. A client may not tell upper
  // case from lower case in these ids, so neither does this.
  const targetOf = (claims: Claims | null) => claims?.wake.route === "claude-code" ? `claude-code ${claims.wake.session.toLowerCase()}`
    : claims?.wake.route === "codex" ? `codex ${claims.wake.thread.toLowerCase()}` : null;

  // For the operator, by key. No id of a chat, because the page needs none.
  const shown = (): ReadonlyMap<string, ShownClaims> => new Map([...connections].flatMap(([{ fingerprint }, { claims }]) => claims
    ? [[fingerprint, { client: claims.client, version: claims.version ?? null, folder: claims.folder ?? null, wake: claims.wake.route }] as const] : []));
  // The chat that an agent named before its connection ended, in memory only. It
  // still counts while the session runs. Otherwise a false claim would stand
  // alone as soon as the true chat is away.
  const away = new Map<string, string>();
  function awayNow() {
    const now: [agent: string, target: string][] = [];
    for (const [agent, target] of away) {
      const grant = rules.grantOf(agent);
      if (!grant) away.delete(agent);
      else if (running(grant)) now.push([agent, target]);
    }
    return now;
  }

  // Agents that name the same chat as another agent. Nobody knows to which of
  // them it belongs.
  function shared(): ReadonlySet<string> {
    const owners = new Map<string, string[]>();
    for (const [agent, target] of awayNow()) owners.set(target, [...owners.get(target) ?? [], agent]);
    for (const { claims, agent } of connections.values()) {
      const target = targetOf(claims);
      if (target !== null && agent !== null) owners.set(target, [...owners.get(target) ?? [], agent]);
    }
    return new Set([...owners.values()].filter(agents => agents.length > 1).flat());
  }
  let announced = "[[],[]]";
  function announce() {
    const now = JSON.stringify([[...shown()], [...shared()]]);
    if (now === announced) return;
    announced = now;
    changed();
  }

  function handed(id: string, copy: boolean, repeat: boolean): HandedText {
    const { sender, kind, text, at, taskId, replyTo, ackRequested } = messages.read(id)!;
    const who = sender === "operator" ? null : rules.grantOf(sender) ?? lastOf(sender);
    return { message: id, from: { agent: sender, name: sender === "operator" ? null : nameOf(sender),
      role: who?.role ?? null, tier: who?.tier ?? null }, copy, repeat, kind, text, at, task: taskId, replyTo, ack: ackRequested };
  }

  // The texts of one answer, within its limits.
  function page() {
    const texts: HandedText[] = [];
    let bytes = 0;
    return { texts, add(text: HandedText) {
      const size = Buffer.byteLength(JSON.stringify(text)) + 1;
      if (texts.length >= callLimits.texts || (texts.length && bytes + size > textBytes)) return false;
      bytes += size;
      texts.push(text);
      return true;
    } };
  }
  const waitingCount = (agent: string) => messages.waitingFor(agent).length;
  // Texts of this answer count as handed over, although it has not left yet.
  const answered = (agent: string, texts: HandedText[]) =>
    ({ texts, waiting: waitingCount(agent), unacknowledged: messages.unconfirmedCount(agent) + texts.length });

  function hello(caller: Caller, connection: Connection, { op: _, call: __, id: ___, ...claims }: CallOf<"hello">): Result {
    const target = ({ wake }: Claims) => wake.route === "claude-code" ? `${wake.route} ${wake.session}`
      : wake.route === "codex" ? `${wake.route} ${wake.thread}` : null;
    const fixed = connection.claims && target(connection.claims);
    if (fixed && fixed !== target(claims)) refuse("claim_fixed");
    connection.claims = claims;
    follow(connection, rules.grantOfKey(caller.fingerprint));
    // What it says now replaces what it said before.
    if (connection.agent !== null) away.delete(connection.agent);
    announce();
    const { agent } = connection;
    const grant = agent === null ? null : rules.grantOf(agent);
    return { fingerprint: caller.fingerprint, limits: callLimits, agent: grant && { id: grant.session, name: nameOf(grant.session),
      role: grant.role, tier: grant.tier, expires: grant.expires } };
  }

  function agents(self: Grant): Result {
    return { agents: rules.others(self.session, clock()).map(({ session, role, leads }) => ({ id: session, name: nameOf(session),
      role, primary: leads === 1, mayWrite: ["client", "remote"].includes(kinds.of(session)!) && !rules.denial(self, role) })) };
  }

  // Who gets a text now. Throws the first rule that forbids it.
  function admit(self: Grant, to: Address): string[] {
    goesOn(self.session);
    if (to.kind === "group") return refuse("invalid");
    const grant = to.kind === "agent" ? rules.grantOf(to.id) ?? refuse("unknown_agent") : null;
    const recipient = to.kind === "role" ? rules.holder(to.role) ?? nextPrimary(to.role) : to.id;
    if (recipient === self.session) refuse("self");
    const denied = rules.denial(self, to.kind === "role" ? to.role : grant!.role);
    if (denied) throw new Refused(denied.code, denied.reason);
    return [recipient];
  }

  function write(self: Grant, { opId, text, ack }: Pick<CallOf<"send">, "opId" | "text" | "ack">,
    rest: { to: Address; taskId: string | null; replyTo: string | null }, recipients: () => string[]): Result {
    if ([text, opId, rest.taskId ?? ""].some(hasCredential)) refuse("credential");
    const { id, repeat, deliveries } = messages.write({ ...rest, operationId: opId, sender: self.session, text, ackRequested: ack,
      kind: rest.to.kind === "agent" && rest.to.id === "operator" ? "message" : "coordination" }, recipients);
    return { message: id, repeat, deliveries };
  }

  function sendText(caller: Caller, self: Grant, call: CallOf<"send">): Result {
    const to: Address = "agent" in call.to ? { kind: "agent", id: call.to.agent } : { kind: "role", role: call.to.role };
    return write(self, call, { to, taskId: call.task ?? null, replyTo: null }, () => {
      const recipients = admit(self, to);
      if (call.task !== undefined && !mayRead(caller.fingerprint, call.task)) refuse("unknown_task");
      if (call.task !== undefined && kinds.of(recipients[0]!) === "remote") throw new Refused("unknown_task", taskElsewhere);
      return recipients;
    });
  }

  function reply(self: Grant, call: CallOf<"reply">): Result {
    const first = messages.wasHanded(call.message, self.session) ? messages.read(call.message)! : refuse("unknown_message");
    const to: Address = { kind: "agent", id: first.sender };
    const result = write(self, call, { to, taskId: first.taskId, replyTo: first.id }, () => {
      if (first.sender !== "operator") return admit(self, to);
      goesOn(self.session);
      return ["operator"];
    });
    // Whoever answers a text has read it.
    messages.acknowledge(first.id, self.session);
    return result;
  }

  function acknowledge(self: Grant, { message }: CallOf<"acknowledge">): Result {
    if (!messages.wasHanded(message, self.session)) refuse("unknown_message");
    return { message, state: messages.acknowledge(message, self.session).state };
  }

  const answer = (caller: Caller, id: number, result: Result) => caller.send({ op: "text", id, ...result });

  // A call has one answer. Once it left, a store that fails cannot take it back,
  // and what it did not record is unknown.
  function storeAfter(sent: boolean, store: () => void) {
    try { store(); } catch (error) { if (!sent) throw error; }
  }

  // Opens the way for texts of this agent into one answer. taken() is told of
  // each text that comes after the first look.
  function collect(agent: string, taken = () => {}) {
    const { texts, add } = page();
    const asked = transport.ask(agent, { add(text: Outbound) {
      if (!add(handed(text.delivery.split(":")[0]!, text.copy, false))) return false;
      taken();
      return true;
    } });
    return { texts, offer: asked.offer,
      // Sends the answer first, then stores what became of its texts. A crash in
      // between leaves them unknown, never lost and never handed over twice.
      close(deliver: () => boolean) {
        asked.release();
        let sent = false;
        try { sent = deliver(); } finally { storeAfter(sent, () => transport.settle(asked.taken, sent)); }
      } };
  }

  function inbox(caller: Caller, self: Grant, { id, repeat, after }: CallOf<"inbox">) {
    const agent = self.session;
    goesOn(agent);
    if (repeat) {
      const { texts, add } = page();
      for (const item of messages.unconfirmed(agent, after ?? null, callLimits.texts)) if (!add(handed(item.id, item.copy, true))) break;
      const { waiting, unacknowledged } = answered(agent, []);
      if (answer(caller, id, { texts, waiting, unacknowledged })) {
        storeAfter(true, () => { for (const { message } of texts) messages.received(message, agent); });
      }
      return;
    }
    const open = collect(agent);
    let looked = false;
    try {
      open.offer();
      looked = true;
    } finally {
      open.close(() => looked && answer(caller, id, answered(agent, open.texts)));
    }
  }

  function wait(caller: Caller, connection: Connection, self: Grant, { id, ms, handover, again }: CallOf<"wait">) {
    const agent = self.session;
    goesOn(agent);
    if (connection.waits.some(open => open.handover === handover)) refuse("busy");
    const entry: Wait = { id, handover, agent, until: clock() + ms, finish: () => {} };
    const over = () => {
      if (entry.timer !== undefined) timers.clear(entry.timer);
      entry.timer = undefined;
      const at = connection.waits.indexOf(entry);
      if (at >= 0) connection.waits.splice(at, 1);
      return at >= 0;
    };
    connection.waits.push(entry);
    if (!handover) {
      entry.finish = end => { if (over()) answer(caller, id, { end, waiting: waitingCount(agent) }); };
      if (again) connection.told.clear();
      return look(connection, entry) || arm(entry);
    }
    let first = true;
    // Only once the store has recorded that the text left.
    const open = collect(agent, () => { if (!first && open.texts.length === 1) queueMicrotask(() => finishSafely(entry, "texts")); });
    entry.finish = end => {
      if (over()) open.close(() => answer(caller, id, { end: open.texts.length ? "texts" : end, ...answered(agent, open.texts) }));
    };
    try {
      open.offer();
    } catch (error) {
      if (over()) open.close(() => false);
      throw error;
    }
    first = false;
    if (open.texts.length) entry.finish("texts");
    else arm(entry);
  }

  // Ends a wait without handover when a text waits that it has not told of.
  function look(connection: Connection, entry: Wait) {
    const waiting = messages.waitingFor(entry.agent);
    if (waiting.every(id => connection.told.has(id))) return false;
    connection.told = new Set(waiting);
    entry.finish("waiting");
    return true;
  }

  // Nobody asked for these, so nobody hears of a fault. The wait is over in
  // any case, and the text that it took is unknown.
  function finishSafely(entry: Wait, end: WaitEnd) {
    try { entry.finish(end); } catch { /* A late answer becomes unknown by itself. */ }
  }

  // One timer for each open wait: its own end, or that of the session.
  function arm(entry: Wait) {
    const expires = rules.grantOf(entry.agent)?.expires ?? 0;
    entry.timer = timers.set(() => {
      entry.timer = undefined;
      const stop = stopOf(entry.agent);
      if (stop) finishSafely(entry, endOf(stop.code));
      else if (clock() >= entry.until) finishSafely(entry, "time");
      // The session was extended.
      else arm(entry);
    }, Math.max(0, Math.min(entry.until, expires) - clock()));
  }

  function stop(connection: Connection, { wait }: CallOf<"stop">): Result {
    const open = connection.waits.filter(entry => wait === undefined || entry.id === wait);
    for (const entry of open) entry.finish("stopped");
    return { stopped: open.length > 0 };
  }

  // The answer, or nothing when the call answers itself.
  function run(caller: Caller, connection: Connection, call: Call): Result | void {
    const grant = rules.grantOfKey(caller.fingerprint);
    if (isGuest(caller) || (grant && kinds.of(grant.session) === "guest")) refuse("guest");
    if (call.call === "hello") return hello(caller, connection, call);
    if (!connection.claims) refuse("hello_first");
    if (call.call === "stop") return stop(connection, call);
    const self = running(grant) ?? refuse(grant ? "expired" : "no_session");
    follow(connection, grant);
    switch (call.call) {
      case "agents": return agents(self);
      case "send": return sendText(caller, self, call);
      case "inbox": return inbox(caller, self, call);
      case "wait": return void wait(caller, connection, self, call);
      case "reply": return reply(self, call);
      case "acknowledge": return acknowledge(self, call);
    }
  }

  function explain(error: unknown): Extract<Result, { error: unknown }> {
    if (error instanceof Refused) return { error: error.code, reason: error.message };
    if (error instanceof TextRefused) return { error: error.refusal, reason: error.message };
    if (error instanceof MessageRefused) {
      return error.code === "op_conflict" ? { error: "op_conflict", reason: reasons.op_conflict } : { error: "invalid", reason: error.message };
    }
    return { error: "failed", reason: reasons.failed };
  }

  const stopListening = transport.onWaiting(agent => {
    for (const connection of connections.values()) {
      if (connection.agent !== agent) continue;
      const entry = connection.waits.find(open => !open.handover);
      if (entry) look(connection, entry);
    }
  });

  return {
    // One call of an authenticated client. Throws for one that cannot be
    // answered, and the caller then ends the connection.
    receive(caller: Caller, input: object) {
      const id = idOfCall(input);
      let connection = connections.get(caller);
      if (!connection) {
        connection = { claims: null, agent: null, waits: [], told: new Set() };
        connections.set(caller, connection);
      }
      let result: Result | void;
      try {
        if (!admitFrame(caller.fingerprint)) refuse("rate");
        const call = callFrame.safeParse(input);
        result = run(caller, connection, call.success ? call.data : refuse("invalid"));
      } catch (error) {
        result = explain(error);
      }
      if (result) answer(caller, id, result);
    },

    // Whether this connection takes part as a client.
    has: (caller: Caller) => !!connections.get(caller)?.claims,

    // The connection is gone. Nothing is handed over for its waits.
    left(caller: Caller) {
      const connection = connections.get(caller);
      connections.delete(caller);
      const target = targetOf(connection?.claims ?? null);
      if (connection?.agent && target !== null) away.set(connection.agent, target);
      for (const entry of [...connection?.waits ?? []]) finishSafely(entry, "stopped");
      announce();
    },

    // Call after each commit that may have changed a session, a hold or the
    // freeze. Outside a transaction.
    sweep() {
      for (const [caller, connection] of [...connections]) {
        if (!connection.claims) continue;
        for (const entry of [...connection.waits]) {
          const held = stopOf(entry.agent);
          if (held) finishSafely(entry, endOf(held.code));
        }
        try { follow(connection, rules.grantOfKey(caller.fingerprint)); } catch { /* The next call follows it again. */ }
      }
      announce();
      // Texts that the rules of now forbid fail before anybody is told of them.
      try { messages.review(); } catch { /* Each handover asks the rules again. */ }
      transport.sweep();
    },

    // SEAM for #62. What a connected agent with a running session says about
    // itself, or null. Claims of that agent. Use them for this agent only. Null
    // also while another agent with a running session names the same chat, or did
    // when its connection ended: a wake for one could then start a turn of the
    // other. A restart of the service forgets who is away.
    claimsOf(agent: string): Claims | null {
      let own: Claims | null = null;
      const others = new Set(awayNow().filter(([session]) => session !== agent).map(([, target]) => target));
      for (const [caller, { claims }] of connections) {
        const session = claims && running(rules.grantOfKey(caller.fingerprint))?.session;
        if (!session) continue;
        const target = targetOf(claims);
        if (session === agent) own = claims;
        else if (target !== null) others.add(target);
      }
      const target = targetOf(own);
      return target !== null && others.has(target) ? null : own;
    },
    // For the view.
    shown, shared,

    close() {
      stopListening();
      for (const { waits } of connections.values()) for (const entry of [...waits]) finishSafely(entry, "stopped");
      connections.clear();
    }
  };
}
