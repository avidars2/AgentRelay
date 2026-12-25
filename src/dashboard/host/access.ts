import type { ActionOrigin, ActionProvider, StateProvider, Transport } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { createChannels, type Channel, type Connection } from "./channels.js";
import { createRequests, parseBody, type Answer, type Body, type Timers } from "./requests.js";
import { createSessions, type Session } from "./sessions.js";

export type AccessBounds = {
  launchMs: number; sessionMs: number; maxSessions: number;
  maxClients: number; maxSessionClients: number; queueBytes: number; resyncMs: number; closeMs: number;
  actionMs: number; maxRunning: number;
};
export type DoorOptions = {
  // Whether actions and history may travel in frames. Off unless it is set.
  requests?: boolean;
  // How often a channel proves that it is alive. Absent: never.
  heartbeatMs?: number;
};
// What one transport can do for a session that it has found. The door knows the
// name of its transport, so no request can say that it came another way.
export type Door = {
  full(session: Session): boolean;
  // Null when the session is over or there is no room. The caller then ends the channel.
  open(channel: Channel, session: Session): Connection | null;
  submit(session: Session, body: Body, onGone: (stop: () => void) => void): Promise<Answer>;
  history(session: Session, query: string): Answer;
};
export type Access = Pick<ReturnType<typeof createAccess>, "sessions" | "door">;

// The view, the actions and the operator sessions for every transport. Knows
// nothing of HTTP. Each session ends once, for all transports together.
export function createAccess(options: {
  state: StateProvider; actions: ActionProvider; clock: () => number; timers: Timers; bounds: AccessBounds;
}) {
  const { state, actions, clock, timers, bounds } = options;
  // Subscribes to the state provider, which may fail.
  const channels = createChannels({ state, clock, timers, ...bounds });
  let deadline: unknown;
  let stopped = false;
  const sessions = createSessions({
    clock, launchMs: bounds.launchMs, sessionMs: bounds.sessionMs, limit: bounds.maxSessions,
    onEnd(session) {
      channels.end(session);
      schedule();
    }
  });
  // The one timer of an idle service: the moment the next session ends.
  function schedule() {
    timers.clear(deadline);
    const next = stopped ? null : sessions.nextExpiry();
    deadline = next === null ? undefined : timers.set(() => {
      sessions.expire();
      schedule();
    }, Math.max(0, next - clock()));
  }
  const requests = createRequests({ sessions, state, actions, timers, actionMs: bounds.actionMs });
  const taken = new Set<Transport>();

  return {
    // A new single-use launch token. Only for the operator at this computer.
    mint: sessions.mint,
    sessions: {
      exchange(token: string) {
        const made = sessions.exchange(token);
        if (made) schedule();
        return made;
      },
      find: sessions.find,
      holds: sessions.holds,
      // Signs a browser out, on every transport.
      end: sessions.end
    },
    // One door for each transport. A second one could pass its actions off as those of the first.
    door(transport: Transport, { requests: framed = false, heartbeatMs }: DoorOptions = {}): Door {
      if (taken.has(transport)) throw Error(`The transport ${transport} is already connected.`);
      taken.add(transport);
      const originOf = (session: Session): ActionOrigin => ({ transport, session: session.id });
      const submit: Door["submit"] = (session, body, onGone) => requests.submit(session, body, originOf(session), onGone);
      const ways = {
        transport, heartbeatMs,
        ...framed && { requests: {
          submit: (session: Session, body: string, onGone: (stop: () => void) => void) =>
            submit(session, parseBody(Buffer.from(body), limits.intentBytes), onGone),
          history: requests.history
        } }
      };
      const full = (session: Session) => channels.full(session, transport);
      return {
        full, submit, history: requests.history,
        open: (channel, session) => !sessions.holds(session) || full(session) ? null : channels.join(channel, session, ways)
      };
    },
    // Says goodbye to every channel and signs everybody out.
    stop() {
      stopped = true;
      timers.clear(deadline);
      channels.shutdown();
      sessions.clear();
    },
    // Cuts what is still open.
    cut: channels.terminate
  };
}
