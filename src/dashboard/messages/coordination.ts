import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Coordinator, limits, type CoordinationEvent } from "../../coordination.js";
import type { Outbound, RouteRefusal, Submission, TextTransport, TransportEvent } from "./transport.js";

// What the owner of the connection to one guest calls. receive() throws on a
// protocol violation, like Coordinator.receive, so the caller drops the link.
// After close() or a second attach() the old link does nothing.
export type SessionLink = {
  receive(packet: unknown): void;
  disconnected(): void;
  status(): ReturnType<Coordinator["status"]>;
  // While there is a reason, this agent gets no text and no repeat of one. An
  // answer to a text that it already has still counts.
  hold(reason: string | null): void;
  close(): void;
};
export type CoordinationTransport = TextTransport & {
  // Binds an agent to one managed text session. send carries a packet to its
  // guest. A second session for the same agent replaces the first.
  attach(agent: string, send: (packet: object) => boolean): SessionLink;
  // Clears every timer. Nothing is repeated after it.
  close(): void;
};
export type Timers = { set(run: () => void, ms: number): unknown; clear(timer: unknown): void };
const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: timer => clearTimeout(timer as NodeJS.Timeout)
};
// A machine link can lose a packet without any sign of it, for example while
// two connections cross. So a request without an answer is repeated after each
// of these waits, always with the same identity. A guest that has it already
// answers from its record or stays silent, and never takes a second turn.
const repeatAfter = [5_000, 10_000, 20_000, 40_000, 80_000];

// id is new for every attach, so no request identity ever repeats. spentWorker
// is a worker that already took turns from another session of this service.
// expired: its text under way became too old to repeat. The coordinator can only
// repeat it or stay busy with it, so the session takes no more text.
type Session = { id: string; coordinator: Coordinator; spentWorker?: boolean; expired?: boolean;
  held?: string | null; repeats: number; timer?: unknown;
  flight?: { id: number; request: string; expires: number } };

const reasons = {
  none: "No managed text session is connected for this agent. AgentRelay sends messages only through one.",
  stopped: "The text session of this agent stopped after an unknown outcome and takes no more messages. " +
    "Start a new text session, then send again.",
  author: "The text session cannot show who wrote a message. It carries only the operator's own messages.",
  shape: `The text session carries up to ${limits.input} characters with no white space at either end.`,
  spent: `This text session has used all ${limits.turns} turns. ` +
    "Start a new text session, then send again.",
  known: "This text session already took messages before the service restarted or its link was replaced. " +
    "A new message could be mistaken for an earlier one. Start a new text session, then send again.",
  offline: "The machine of this agent is not connected. It is sent after it reconnects.",
  frozen: "Everything is frozen. It is sent after you resume.",
  busy: "The text session is answering an earlier message. This one waits its turn.",
  refused: "The text session refused this message.",
  dropped: "The connection ended before the answer arrived. The same request is repeated if the machine " +
    "reconnects before the message is too old. It is not sent as a new message.",
  expired: "The machine could take this message again only when it was too old, so it was " +
    "not repeated. It is not known whether the message was read.",
  ended: "The text session of this agent ended because its last message became too old to repeat. " +
    "Start a new text session, then send again.",
  model: "The model session failed during this turn. It is not known whether it read the message. " +
    "It was not sent again.",
  broken: "The text session stopped before the answer arrived. It is not known whether the message was read. " +
    "It was not sent again.",
  closed: "The text session closed before the answer arrived. It is not known whether the message was read. " +
    "It was not sent again."
};

// Routes text through the AR6 coordinator. Text only: a request is the four
// fields owner, id, kind "ask" and text. Its identity for replay is owner and
// id, so a lost reply is repeated by the coordinator, never sent as a new turn.
// Turn ids start at 1 for each coordinator. A worker that survives a restart is
// past them: it would refuse a new text or answer it with an old answer. So the
// workers that took a turn are stored, and none is used by a second session.
// The clock is the one of the message provider, which sets when a text expires.
export function createCoordinationTransport(
  { db, clock = Date.now, timers = systemTimers }: { db: DatabaseSync; clock?: () => number; timers?: Timers }
): CoordinationTransport {
  db.exec("CREATE TABLE IF NOT EXISTS dash_message_workers (owner TEXT PRIMARY KEY) WITHOUT ROWID");
  const findWorker = db.prepare("SELECT 1 FROM dash_message_workers WHERE owner = ?");
  const addWorker = db.prepare("INSERT OR IGNORE INTO dash_message_workers (owner) VALUES (?)");
  const sessions = new Map<string, Session>();
  const listeners = new Set<(event: TransportEvent) => void>();
  const queue: TransportEvent[] = [];
  let frozen = false;

  // Events leave only after the coordinator has returned, in order.
  function flush() {
    const problems: unknown[] = [];
    for (let event; (event = queue.shift());) {
      for (const listener of [...listeners]) {
        try { listener(event); } catch (error) { problems.push(error); }
      }
    }
    if (problems.length) throw problems[0];
  }

  // The text under way has no known outcome now. Waiting texts get a new reason.
  function lose(agent: string, session: Session, reason: string) {
    if (session.flight) queue.push({ type: "outcome", request: session.flight.request, state: "unknown", reason });
    queue.push({ type: "route", agent });
  }

  // Every packet of the coordinator leaves here. A flight exists only once its
  // text has left, so an ask that finds one is a repeat after a reconnect or resume.
  function pass(agent: string, session: Session, packet: object, send: (packet: object) => boolean) {
    if (session.flight && clock() > session.flight.expires) session.expired = true;
    if (session.expired) return false;
    repeatLater(agent, session);
    return send(packet);
  }

  function stopRepeating(session: Session) {
    if (session.timer !== undefined) timers.clear(session.timer);
    session.timer = undefined;
  }

  function repeatLater(agent: string, session: Session) {
    stopRepeating(session);
    // After the last repeat only its age is left to end a text without an answer. The
    // guest may be connected all the time, so nothing else would look at that.
    const wait = repeatAfter[session.repeats] ?? (session.flight && Math.max(1, session.flight.expires + 1 - clock()));
    if (wait === undefined) return;
    session.timer = timers.set(() => {
      session.timer = undefined;
      // A resume or a reconnect repeats it by itself.
      if (!session.flight || frozen || session.held || !session.coordinator.status().online) return;
      session.repeats++;
      try {
        // The coordinator repeats its pending request when it is told to go on.
        session.coordinator.freeze(false);
        settle(agent, session);
        flush();
      } catch { /* Nobody waits for a timer. A later answer still counts. */ }
    }, wait);
  }

  // After the coordinator returned: reports a repeat that was held back.
  function settle(agent: string, session: Session) {
    if (!session.expired || !session.flight) return;
    lose(agent, session, reasons.expired);
    session.flight = undefined;
  }

  function observe(agent: string, session: Session, event: CoordinationEvent) {
    session.repeats = 0;
    if (event.event === "online" && !event.resumed) {
      session.spentWorker = findWorker.get(session.coordinator.worker()!) !== undefined;
    }
    if (event.event !== "online" && event.id === session.flight?.id) {
      const { request } = session.flight;
      session.flight = undefined;
      stopRepeating(session);
      queue.push(event.event === "answer" ? { type: "outcome", request, state: "delivered", reply: event.text }
        : { type: "outcome", request, state: "unknown", reason: reasons.model });
    }
    // A failed turn stops the session. receive() reports that once it returns.
    if (event.event !== "unknown") queue.push({ type: "route", agent });
  }

  function refusal(agent: string): RouteRefusal | null {
    const session = sessions.get(agent);
    if (!session) return { state: "unsupported", reason: reasons.none };
    const { unknown, turns } = session.coordinator.status();
    if (unknown) return { state: "unsupported", reason: reasons.stopped };
    if (session.expired) return { state: "unsupported", reason: reasons.ended };
    if (session.spentWorker) return { state: "unsupported", reason: reasons.known };
    return turns >= limits.turns ? { state: "failed", reason: reasons.spent } : null;
  }

  // The session has no field for an author.
  function senderRefusal(sender: string): RouteRefusal | null {
    return sender === "operator" ? null : { state: "unsupported", reason: reasons.author };
  }

  return {
    refusal,
    senderRefusal,

    attach(agent, send) {
      const old = sessions.get(agent);
      const session: Session = { id: randomUUID(), repeats: 0,
        coordinator: new Coordinator(packet => pass(agent, session, packet, send), event => observe(agent, session, event)) };
      session.coordinator.freeze(frozen);
      sessions.set(agent, session);
      if (old) {
        old.coordinator.disconnected();
        lose(agent, old, reasons.closed);
        stopRepeating(old);
        old.flight = undefined;
      }
      flush();
      return {
        receive(packet) {
          if (sessions.get(agent) !== session || session.expired) return;
          const stopped = session.coordinator.status().unknown;
          try {
            session.coordinator.receive(packet);
          } finally {
            // A failed turn, an owner change or a broken packet stops the
            // session for good. Whatever was under way stays unknown.
            if (!stopped && session.coordinator.status().unknown) {
              lose(agent, session, reasons.broken);
              session.flight = undefined;
            }
            settle(agent, session);
            flush();
          }
        },
        disconnected() {
          session.coordinator.disconnected();
          if (sessions.get(agent) === session) lose(agent, session, reasons.dropped);
          flush();
        },
        status: () => session.coordinator.status(),
        hold(reason) {
          if (sessions.get(agent) !== session || (session.held ?? null) === reason) return;
          session.held = reason;
          session.repeats = 0;
          session.coordinator.freeze(frozen || reason !== null);
          settle(agent, session);
          // Waiting texts get the new reason, or leave now.
          queue.push({ type: "route", agent });
          flush();
        },
        close() {
          if (sessions.get(agent) !== session) return;
          sessions.delete(agent);
          session.coordinator.disconnected();
          lose(agent, session, reasons.closed);
          stopRepeating(session);
          session.flight = undefined;
          flush();
        }
      };
    },

    submit({ agent, sender, text, expires }: Outbound): Submission {
      const refused = refusal(agent) ?? senderRefusal(sender);
      if (refused) return refused;
      const session = sessions.get(agent)!;
      const { coordinator } = session;
      const status = coordinator.status();
      // The coordinator would trim it. Verbatim or not at all.
      if (text !== text.trim() || text.length > limits.input) return { state: "failed", reason: reasons.shape };
      const waits = !status.online ? reasons.offline
        : frozen ? reasons.frozen : session.held ? session.held : status.pending !== undefined ? reasons.busy : null;
      if (waits) return { state: "deferred", reason: waits };
      // Stored first, so a crash cannot leave a used worker unknown.
      if (status.turns === 0) addWorker.run(coordinator.worker()!);
      session.repeats = 0;
      try {
        coordinator.ask(text);
      } catch {
        // Decided below by what the coordinator holds now.
      }
      const id = coordinator.status().pending;
      const owner = coordinator.worker();
      if (id === undefined || !owner) return { state: "failed", reason: reasons.refused };
      session.flight = { id, request: `${session.id}:${owner}:${id}`, expires };
      return { state: "submitted", request: session.flight.request };
    },

    freeze(enabled) {
      frozen = enabled;
      for (const [agent, session] of sessions) {
        session.repeats = 0;
        session.coordinator.freeze(enabled || !!session.held);
        settle(agent, session);
      }
      flush();
    },

    close() {
      for (const session of sessions.values()) stopRepeating(session);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}
