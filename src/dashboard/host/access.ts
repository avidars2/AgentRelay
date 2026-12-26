import type { ActionProvider, StateProvider, Transport } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { createChannels, type Channel, type Connection, type Ways } from "./channels.js";
import {
  createRequests, parseBody, type Answer, type Body, type Covering, type MayAct, type Proof, type RemoteSent, type Timers, type Why
} from "./requests.js";
import { createSessions, type Session, type Wanted } from "./sessions.js";

export type AccessBounds = {
  launchMs: number; sessionMs: number; maxSessions: number;
  maxClients: number; maxSessionClients: number; queueBytes: number; resyncMs: number; closeMs: number;
  relaySessions: number; relaySessionClients: number; relaySessionMs: number;
  actionMs: number; maxRunning: number; maxHistory: number; historyMs: number;
};
export type DoorOptions = {
  // Decides about every action of this transport. There is no default.
  mayAct: MayAct;
  // What a refused action is told. Null: the general sentence.
  why: Why;
  // What a remote browser gets, see dashboard/src/shared/remote-view.ts. There is no default, or a
  // door that forgets it would send the view as it is.
  sent: RemoteSent;
  // Whether history may travel in frames. It belongs to viewing. Off unless it is set.
  history?: boolean;
  // How often a channel proves that it is alive. Absent: never.
  heartbeatMs?: number;
};
// The page at this computer gets the view, the history and the answers as they are.
type LocalOptions = Pick<DoorOptions, "mayAct"> & Partial<DoorOptions>;
// What one transport can do for its own sessions. A session of another transport
// gets the answers of one that is over.
export type Door = {
  full(session: Session): boolean;
  // Null when the session is over or there is no room. The caller then ends the
  // channel. Otherwise it listens to its channel first and then calls start().
  open(channel: Channel, session: Session): Connection | null;
  // proof comes from code of the service only. An action in a frame has no way to bring one.
  submit(session: Session, body: Body, onGone: (stop: () => void) => void, proof: Proof | Covering | null): Promise<Answer>;
  history(session: Session, query: string): Answer;
  // Signs a browser out, with all its channels.
  end(session: Session): void;
};
// The door of the relay also begins sessions, for browsers that the relay's side has
// recognised. A launch link and its proof stay local.
export type RelayDoor = Door & {
  // Null after a stop, when all places are taken, for an id in use and for an end that is
  // past or too far away. It never pushes out another session.
  begin(wanted: Wanted): Session | null;
  // Moves the end of a running session. Its channels stay. False when nothing changed.
  renew(session: Session, expires: number): boolean;
};
// Node fires a timer with a longer wait at once.
export const longestWait = 2_147_483_647;
// The part of a wait that one timer can do. Look again when it fires.
export const oneWait = (ms: number) => Math.min(longestWait, Math.max(0, Math.ceil(ms)));

// The view, the actions and the operator sessions for every transport. Knows
// nothing of HTTP. Each session belongs to one transport.
export function createAccess(options: {
  state: StateProvider; actions: ActionProvider; clock: () => number; steady: () => number; timers: Timers; bounds: AccessBounds;
}) {
  const { state, actions, clock, steady, timers, bounds } = options;
  // Subscribes to the state provider, which may fail.
  const channels = createChannels({ state, clock, timers, holds: session => sessions.holds(session), ...bounds });
  let deadline: unknown;
  let stopped = false;
  const sessions = createSessions({
    clock, steady, launchMs: bounds.launchMs, sessionMs: bounds.sessionMs, limit: bounds.maxSessions,
    relayLimit: bounds.relaySessions, relayMs: bounds.relaySessionMs,
    onEnd(session) {
      channels.end(session);
      schedule();
    }
  });
  // The one timer of an idle service: the moment the next session ends, or a part of the way there.
  function schedule() {
    timers.clear(deadline);
    const next = stopped ? null : sessions.nextEnd();
    deadline = next === null ? undefined : timers.set(() => {
      sessions.expire();
      schedule();
    }, oneWait(next));
  }
  const taken = new Set<Transport>();

  // One door for each transport. A second one could pass its actions off as those of the first.
  function door(transport: Transport, options: LocalOptions): Door {
    const { mayAct, why, sent, heartbeatMs } = options;
    if (heartbeatMs !== undefined && !(Number.isInteger(heartbeatMs) && heartbeatMs > 0 && heartbeatMs <= longestWait)) {
      throw Error("The heartbeat must be a whole number of milliseconds above 0.");
    }
    if (taken.has(transport)) throw Error(`The transport ${transport} is already connected.`);
    taken.add(transport);
    // After a stop every door refuses everything.
    const holds = (session: Session) => !stopped && session.transport === transport && sessions.holds(session);
    const { submit, history } = createRequests({ holds, mayAct, why, sent, state, actions, timers, actionMs: bounds.actionMs });
    const ways: Ways = {
      transport, heartbeatMs, view: sent?.view,
      // The local page sends its actions over HTTP. Measured before it is copied.
      ...transport !== "local" && { submit: (session, body, onGone) => submit(session,
        Buffer.byteLength(body) > limits.intentBytes ? { status: 413 } : parseBody(Buffer.from(body), limits.intentBytes), onGone, null) },
      ...options.history && { history }
    };
    const full = (session: Session) => channels.full(session, transport);
    return {
      full, submit, history,
      open: (channel, session) => !holds(session) || full(session) ? null : channels.join(channel, session, ways),
      end(session) { if (holds(session)) sessions.end(session); }
    };
  }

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
    // The door of the page at this computer.
    local: (mayAct: MayAct) => door("local", { mayAct }),
    relay(options: DoorOptions): RelayDoor {
      // Also when a cast got past the compiler. Without its view the door would send the one of the machine.
      const { why, sent } = options;
      if ([why, sent?.view, sent?.page, sent?.answer].some(part => typeof part !== "function")) throw Error("A door of the relay has to say what is sent and what a refusal is told.");
      return {
        ...door("relay", options),
        begin(wanted) {
          const session = stopped ? null : sessions.begin("relay", wanted);
          if (session) schedule();
          return session;
        },
        renew(session, expires) {
          if (stopped || session.transport !== "relay" || !sessions.renew(session, expires)) return false;
          schedule();
          return true;
        }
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
