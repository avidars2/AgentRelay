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

// How many actions without a proof of their own may come from remote browsers. Each takes one from its
// browser and one from all of them together. atOnce is the most that is saved up, and one comes back after everyMs.
export type FreeActions = Readonly<Record<"browser" | "together", Readonly<{ atOnce: number; everyMs: number }>>>;
export const freeActions: FreeActions = Object.freeze({
  browser: Object.freeze({ atOnce: 10, everyMs: 12_000 }),
  together: Object.freeze({ atOnce: 15, everyMs: 6_000 })
});
const spent = (who: string): Answer => Object.freeze({ status: 429, body: Object.freeze({ status: "denied", code: "failed",
  message: `${who} sent many actions in a short time. This attempt did nothing. Wait a moment, then try again. Freeze all still works.` }) });
export const tooOften = Object.freeze({ browser: spent("This browser"), together: spent("Your remote browsers") });

// The freeze of everything takes nothing, and neither does an action that the operator proved by itself.
// One that an earlier proof covers does, or a browser could freeze and resume without end.
function isFree(body: Body, proof: Proof | Covering | null) {
  const action = "value" in body ? body.value as { kind?: unknown; enabled?: unknown } | null : null;
  if (action?.kind === "freeze" && action.enabled === true) return false;
  // Whatever is no proof counts too, and the rule refuses it.
  return typeof proof !== "object" || proof === null || "covering" in proof;
}

// What is left, in milliseconds of the steady clock. A clock that goes back, stands still or gives no
// number adds nothing. In memory, so a start fills everything.
function createAllowance({ browser: one, together }: FreeActions, steady: () => number, most: number, isIn: (id: string) => boolean) {
  // at: when it was filled last. Null until the clock has given a number.
  type Left = { ms: number; at: number | null };
  const full = ({ atOnce, everyMs }: FreeActions["browser"]) => atOnce * everyMs;
  const all: Left = { ms: full(together), at: null };
  // By the id of the browser. Its connections, tabs and sign-ins share one entry.
  const browsers = new Map<string, Left>();
  function fill(left: Left, kind: FreeActions["browser"], now: number) {
    if (!Number.isFinite(now) || (left.at !== null && now <= left.at)) return;
    left.ms = Math.min(full(kind), left.ms + now - (left.at ?? now));
    left.at = now;
  }
  // There are never more entries than browsers that can be enrolled. For one more, that of a browser
  // that is not signed in goes first. Only for an action that goes on, or a refused one would give
  // another browser its allowance back.
  function makeRoom() {
    if (browsers.size < most) return;
    const [gone] = [...browsers].sort(([a, x], [b, y]) => Number(isIn(a)) - Number(isIn(b)) || y.ms - x.ms)[0]!;
    browsers.delete(gone);
  }
  // Null: it may go on. If one of the two is empty, neither is charged.
  return ({ id }: Session): Answer | null => {
    const now = steady();
    // An entry that is full says nothing, so it goes, also that of a removed browser.
    for (const [key, left] of browsers) {
      fill(left, one, now);
      if (left.ms >= full(one)) browsers.delete(key);
    }
    fill(all, together, now);
    const mine = browsers.get(id) ?? { ms: full(one), at: Number.isFinite(now) ? now : null };
    if (mine.ms < one.everyMs) return tooOften.browser;
    if (all.ms < together.everyMs) return tooOften.together;
    mine.ms -= one.everyMs;
    all.ms -= together.everyMs;
    if (!browsers.has(id)) makeRoom();
    browsers.set(id, mine);
    return null;
  };
}

// The view, the actions and the operator sessions for every transport. Knows
// nothing of HTTP. Each session belongs to one transport.
export function createAccess(options: {
  state: StateProvider; actions: ActionProvider; clock: () => number; steady: () => number; timers: Timers; bounds: AccessBounds;
  // Absent: freeActions above. Only a test gives others.
  free?: FreeActions;
}) {
  const { state, actions, clock, steady, timers, bounds, free = freeActions } = options;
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
    const { history, ...requests } = createRequests({ holds, mayAct, why, sent, state, actions, timers, actionMs: bounds.actionMs });
    const allowance = transport === "local" ? null : createAllowance(free, steady, bounds.relaySessions, id => sessions.isIn(transport, id));
    // Every action of this transport comes through here, from a frame and from browsers.ts. The rule is
    // asked and everything is recorded after it.
    const submit: Door["submit"] = async (session, body, onGone, proof) => {
      if (allowance && isFree(body, proof)) {
        // Answered here. If the clock said otherwise a moment later, the action would run and take nothing.
        if (!holds(session)) return { status: 401, body: { error: "session" }, last: true };
        const none = allowance(session);
        if (none) return none;
      }
      return requests.submit(session, body, onGone, proof);
    };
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
