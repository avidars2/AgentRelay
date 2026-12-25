import type { ActionProvider, StateProvider, Transport } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { createChannels, type Channel, type Connection } from "./channels.js";
import { createRequests, parseBody, type Answer, type Body, type Timers } from "./requests.js";
import { createSessions, type Session } from "./sessions.js";

export type AccessBounds = {
  launchMs: number; sessionMs: number; maxSessions: number;
  maxClients: number; maxSessionClients: number; queueBytes: number; resyncMs: number; closeMs: number;
  actionMs: number; maxRunning: number; maxHistory: number; historyMs: number;
};
export type DoorOptions = {
  // Whether actions and history may travel in frames. Off unless it is set.
  requests?: boolean;
  // How often a channel proves that it is alive. Absent: never.
  heartbeatMs?: number;
};
// What one transport can do for its own sessions. A session of another transport
// gets the answers of one that is over.
export type Door = {
  full(session: Session): boolean;
  // Null when the session is over or there is no room. The caller then ends the
  // channel. Otherwise it listens to its channel first and then calls start().
  open(channel: Channel, session: Session): Connection | null;
  submit(session: Session, body: Body, onGone: (stop: () => void) => void): Promise<Answer>;
  history(session: Session, query: string): Answer;
  // Signs a browser out, with all its channels.
  end(session: Session): void;
};
// What the host hands to another transport. It has no way to begin a session yet:
// #49 adds one for enrolled browsers. A launch link and its proof stay local.
export type Access = { door(transport: Exclude<Transport, "local">, options?: DoorOptions): Door };
// Longer waits overflow a timer, which then fires at once.
const longestWait = 2_147_483_647;

// The view, the actions and the operator sessions for every transport. Knows
// nothing of HTTP. Each session belongs to one transport.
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
  const taken = new Set<Transport>();

  return {
    // A new single-use launch token. Only for the operator at this computer.
    mint: sessions.mint,
    // The sign-in of the local page.
    exchange(token: string) {
      const made = stopped ? null : sessions.exchange(token);
      if (made) schedule();
      return made;
    },
    find: sessions.find,
    // Only tests reach it, through forTests of the host.
    beginRelayed() {
      const session = sessions.begin("relay");
      schedule();
      return session;
    },
    // One door for each transport. A second one could pass its actions off as those of the first.
    door(transport: Transport, { requests: framed = false, heartbeatMs }: DoorOptions = {}): Door {
      if (heartbeatMs !== undefined && !(Number.isInteger(heartbeatMs) && heartbeatMs > 0 && heartbeatMs <= longestWait)) {
        throw Error("The heartbeat must be a whole number of milliseconds above 0.");
      }
      if (taken.has(transport)) throw Error(`The transport ${transport} is already connected.`);
      taken.add(transport);
      // After a stop every door refuses everything.
      const holds = (session: Session) => !stopped && session.transport === transport && sessions.holds(session);
      const { submit, history } = createRequests({ holds, state, actions, timers, actionMs: bounds.actionMs });
      const ways = {
        transport, heartbeatMs,
        ...framed && { requests: {
          // Measured before it is copied.
          submit: (session: Session, body: string, onGone: (stop: () => void) => void) => submit(session,
            Buffer.byteLength(body) > limits.intentBytes ? { status: 413 } : parseBody(Buffer.from(body), limits.intentBytes), onGone),
          history
        } }
      };
      const full = (session: Session) => channels.full(session, transport);
      return {
        full, submit, history,
        open: (channel, session) => !holds(session) || full(session) ? null : channels.join(channel, session, ways),
        end(session) { if (holds(session)) sessions.end(session); }
      };
    },
    // Says goodbye to every channel and signs everybody out.
    stop() {
      stopped = true;
      timers.clear(deadline);
      channels.shutdown();
      sessions.clear();
    },
    // Resolves once every channel has closed or was cut.
    drained: channels.drained,
    // Cuts what is still open, of one transport or of all.
    cut: channels.terminate
  };
}
