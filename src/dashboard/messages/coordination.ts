import type { Capability } from "../../../dashboard/src/contracts.js";
import { Coordinator, limits, type CoordinationEvent } from "../../coordination.js";
import type { Outbound, Submission, TextTransport, TransportEvent } from "./transport.js";

// What the owner of the connection to one guest calls. receive() throws on a
// protocol violation, like Coordinator.receive, so the caller drops the link.
export type SessionLink = {
  receive(packet: unknown): void;
  disconnected(): void;
  status(): ReturnType<Coordinator["status"]>;
  close(): void;
};
export type CoordinationTransport = TextTransport & {
  // Binds an agent to one managed text session. send carries a packet to its
  // guest. A second session for the same agent replaces the first.
  attach(agent: string, send: (packet: object) => boolean): SessionLink;
};

type Session = { coordinator: Coordinator; flight?: { id: number; request: string } };

const reasons = {
  none: "No managed text session is connected for this agent. AgentRelay sends text only through one.",
  stopped: "The text session of this agent stopped after an unknown outcome and takes no more text. " +
    "Start a new session, then send again.",
  author: "The text session cannot show who wrote a text. It carries only the operator's own text.",
  shape: `The text session carries up to ${limits.input} characters with no white space at either end.`,
  spent: `This text session has used all ${limits.turns} turns. It is sent after a new session starts.`,
  offline: "The machine of this agent is not connected. It is sent after it reconnects.",
  frozen: "Everything is frozen. It is sent after you resume.",
  busy: "The session is answering an earlier text. This one waits its turn.",
  refused: "The text session refused this text.",
  dropped: "The connection ended before the answer arrived. The same request is repeated after " +
    "reconnecting. It is not sent as a new text.",
  model: "The model session failed during this turn. It is not known whether it read the text. " +
    "It was not sent again.",
  broken: "The text session stopped before the answer arrived. It is not known whether the text was read. " +
    "It was not sent again.",
  closed: "The text session closed before the answer arrived. It is not known whether the text was read. " +
    "It was not sent again."
};

// Routes text through the AR6 coordinator. Text only: a request is the four
// fields owner, id, kind "ask" and text. Its identity for replay is owner and
// id, so a lost reply is repeated by the coordinator, never sent as a new turn.
export function createCoordinationTransport(): CoordinationTransport {
  const sessions = new Map<string, Session>();
  const listeners = new Set<(event: TransportEvent) => void>();
  const queue: TransportEvent[] = [];
  let frozen = false;

  // Events leave only after the coordinator has returned, in order.
  function flush() {
    for (let event; (event = queue.shift());) for (const listener of [...listeners]) listener(event);
  }

  // The text under way has no known outcome now. Waiting texts get a new reason.
  function lose(agent: string, session: Session, reason: string) {
    if (session.flight) queue.push({ type: "outcome", request: session.flight.request, state: "unknown", reason });
    queue.push({ type: "route", agent });
  }

  function observe(agent: string, session: Session, event: CoordinationEvent) {
    if (event.event !== "online" && event.id === session.flight?.id) {
      const { request } = session.flight;
      session.flight = undefined;
      queue.push(event.event === "answer" ? { type: "outcome", request, state: "delivered", reply: event.text }
        : { type: "outcome", request, state: "unknown", reason: reasons.model });
    }
    // A failed turn stops the session. receive() reports that once it returns.
    if (event.event !== "unknown") queue.push({ type: "route", agent });
  }

  return {
    attach(agent, send) {
      const old = sessions.get(agent);
      const session: Session = { coordinator: new Coordinator(send, event => observe(agent, session, event)) };
      session.coordinator.freeze(frozen);
      sessions.set(agent, session);
      if (old) {
        old.coordinator.disconnected();
        lose(agent, old, reasons.closed);
        old.flight = undefined;
      }
      flush();
      return {
        receive(packet) {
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
            flush();
          }
        },
        disconnected() {
          session.coordinator.disconnected();
          if (sessions.get(agent) === session) lose(agent, session, reasons.dropped);
          flush();
        },
        status: () => session.coordinator.status(),
        close() {
          if (sessions.get(agent) !== session) return;
          sessions.delete(agent);
          session.coordinator.disconnected();
          lose(agent, session, reasons.closed);
          session.flight = undefined;
          flush();
        }
      };
    },

    capability(agent): Capability {
      const session = sessions.get(agent);
      if (!session) return { available: false, reason: reasons.none };
      return session.coordinator.status().unknown ? { available: false, reason: reasons.stopped }
        : { available: true };
    },

    submit({ agent, sender, text }: Outbound): Submission {
      const session = sessions.get(agent);
      if (!session) return { state: "unsupported", reason: reasons.none };
      const { coordinator } = session;
      const status = coordinator.status();
      if (status.unknown) return { state: "unsupported", reason: reasons.stopped };
      if (sender !== "operator") return { state: "unsupported", reason: reasons.author };
      // The coordinator would trim it. Verbatim or not at all.
      if (text !== text.trim() || text.length > limits.input) return { state: "failed", reason: reasons.shape };
      const waits = status.turns >= limits.turns ? reasons.spent : !status.online ? reasons.offline
        : frozen ? reasons.frozen : status.pending !== undefined ? reasons.busy : null;
      if (waits) return { state: "deferred", reason: waits };
      try {
        coordinator.ask(text);
      } catch {
        // Decided below by what the coordinator holds now.
      }
      const id = coordinator.status().pending;
      const owner = coordinator.worker();
      if (id === undefined || !owner) return { state: "failed", reason: reasons.refused };
      session.flight = { id, request: `${owner}:${id}` };
      return { state: "submitted", request: session.flight.request };
    },

    freeze(enabled) {
      frozen = enabled;
      for (const { coordinator } of sessions.values()) coordinator.freeze(enabled);
      flush();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}
