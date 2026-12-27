import { timerEnd, type End } from "../../dashboard/src/shared/session-end.js";
import type { CoordinationTransport, SessionLink, Timers } from "./messages/coordination.js";
import type { RouteRefusal, TextTransport } from "./messages/transport.js";

const ended: RouteRefusal = { state: "unsupported",
  reason: "The working session of this agent has ended. Extend it or start a new one, then connect its text session again." };
// Longer waits overflow a timer. It then only looks again.
const longestWait = 2_147_483_647;

// Text sessions of agents that may work now. A text session never outlives the
// working session of its agent: it closes when that one is revoked or ends.
export function createTextLinks({ transport, endOf, holdOf, clock, timers }: {
  transport: CoordinationTransport;
  // The active working session of an agent, or null when it has none.
  endOf(agent: string): { expires: End } | null;
  // Why an agent with an active session may take no turn now, or null.
  holdOf(agent: string): string | null;
  clock: () => number;
  timers: Timers;
}) {
  const open = new Map<string, SessionLink & { closed?: () => void }>();
  let timer: unknown;

  function arm() {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    const ends = [...open.keys()].map(agent => {
      const session = endOf(agent);
      return session ? timerEnd(session.expires) : 0;
    }).filter(end => end < Infinity);
    if (ends.length) timer = timers.set(sweep, Math.min(longestWait, Math.max(0, Math.min(...ends) - clock())));
  }

  // Call after each commit that may have ended, paused or resumed a session,
  // and when trust in a machine changed. Outside a transaction.
  function sweep() {
    for (const [agent, link] of [...open]) {
      if (endOf(agent) !== null) {
        try { link.hold(holdOf(agent)); } catch { /* Each text asks again before it leaves. */ }
        continue;
      }
      open.delete(agent);
      // The text under way is recorded as unknown. One failure keeps no other link open.
      try { link.close(); } catch { /* The link is closed for text either way. */ }
      link.closed?.();
    }
    arm();
  }

  // The timer can be late, so each text asks again before it leaves.
  const isOver = (agent: string) => open.has(agent) && endOf(agent) === null;
  const guarded: TextTransport = {
    refusal: agent => isOver(agent) ? ended : transport.refusal(agent),
    senderRefusal: transport.senderRefusal,
    submit(text) {
      if (isOver(text.agent)) return ended;
      const link = open.get(text.agent);
      const reason = link ? holdOf(text.agent) : null;
      if (!link || reason === null) return transport.submit(text);
      // So the next sweep that finds no reason lets the text leave. Only after the
      // caller has recorded that the text waits, because the hold is announced.
      queueMicrotask(() => {
        if (open.get(text.agent) !== link) return;
        try {
          link.hold(reason);
          // Does nothing, unless the reason has changed since.
          link.hold(holdOf(text.agent));
        } catch { /* Each text asks again before it leaves. */ }
      });
      return { state: "deferred", reason };
    },
    freeze: transport.freeze,
    subscribe: transport.subscribe
  };

  return {
    // For the message provider, instead of the transport itself.
    transport: guarded,
    sweep,
    // Binds an agent with an active working session to its managed text session.
    // closed runs when the end of that working session closed it.
    attach(agent: string, send: (packet: object) => boolean, closed?: () => void): SessionLink {
      if (endOf(agent) === null) throw Error("A text session needs an active working session");
      const link = { ...transport.attach(agent, send), closed };
      open.set(agent, link);
      link.hold(holdOf(agent));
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
