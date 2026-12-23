import type { CoordinationTransport, SessionLink, Timers } from "./messages/coordination.js";
import type { RouteRefusal, TextTransport } from "./messages/transport.js";

const ended: RouteRefusal = { state: "unsupported",
  reason: "The working session of this agent has ended. Extend it or start a new one, then connect its text session again." };
// Longer waits overflow a timer. It then only looks again.
const longestWait = 2_147_483_647;

// Text sessions of agents that may work now. A text session never outlives the
// working session of its agent: it closes when that one is revoked or ends.
export function createTextLinks({ transport, endOf, clock, timers }: {
  transport: CoordinationTransport;
  // When the active working session of an agent ends. Null when it has none.
  endOf(agent: string): number | null;
  clock: () => number;
  timers: Timers;
}) {
  const open = new Map<string, SessionLink>();
  let timer: unknown;

  function arm() {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    const ends = [...open.keys()].map(agent => endOf(agent) ?? 0);
    if (ends.length) timer = timers.set(sweep, Math.min(longestWait, Math.max(0, Math.min(...ends) - clock())));
  }

  // Call after each commit that may have ended a session, outside a transaction.
  function sweep() {
    for (const [agent, link] of [...open]) {
      if (endOf(agent) !== null) continue;
      open.delete(agent);
      // The text under way is recorded as unknown. One failure keeps no other link open.
      try { link.close(); } catch { /* The link is closed for text either way. */ }
    }
    arm();
  }

  // The timer can be late, so each text asks again before it leaves.
  const isOver = (agent: string) => open.has(agent) && endOf(agent) === null;
  const guarded: TextTransport = {
    refusal: agent => isOver(agent) ? ended : transport.refusal(agent),
    senderRefusal: transport.senderRefusal,
    submit: text => isOver(text.agent) ? ended : transport.submit(text),
    freeze: transport.freeze,
    subscribe: transport.subscribe
  };

  return {
    // For the message provider, instead of the transport itself.
    transport: guarded,
    sweep,
    // Binds an agent with an active working session to its managed text session.
    attach(agent: string, send: (packet: object) => boolean): SessionLink {
      if (endOf(agent) === null) throw Error("A text session needs an active working session");
      const link = transport.attach(agent, send);
      open.set(agent, link);
      arm();
      return { ...link, receive(packet) {
        // The timer can be late here too. An answer after the end does not count.
        if (open.get(agent) === link && isOver(agent)) return sweep();
        link.receive(packet);
      }, close() {
        if (open.get(agent) === link) open.delete(agent);
        link.close();
        arm();
      } };
    },
    close() {
      for (const link of open.values()) {
        try { link.close(); } catch { /* A restart reports its text as unknown. */ }
      }
      open.clear();
      arm();
      transport.close();
    }
  };
}
