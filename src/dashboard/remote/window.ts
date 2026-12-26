import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ProofNote } from "../../../dashboard/src/live/contracts/service.js";
import type { Session } from "../host/sessions.js";
import type { Ticket } from "./guard.js";
import { proofMinutes, type ProofMinutes } from "./minutes.js";
import type { RemoteState } from "./state.js";

// The time after a proof in which the same browser needs no other one for the actions that
// coveredMoves in remote-role.ts names. One for each browser, in memory only, so a restart ends
// all of them. It is bound to a random value that only the connection of the proof gets. The
// service keeps its hash. Nothing makes a window longer, and a use does not either.

export type Window = {
  readonly browser: string;
  // This very object, so whatever ends the session ends the window.
  readonly session: Session;
  // The proof that opened it. The receipt of each covered action names it.
  readonly note: ProofNote;
  readonly hash: Buffer;
  // The choice of the minutes that it began under, see minutes.ts.
  readonly change: number;
  // Its end by the wall clock and by the steady one.
  readonly until: number; readonly ends: number;
  readonly ticket: Ticket;
  // Those that the rule let through.
  count: number;
};
// Of one that was just opened. show() is for the connection of the proof alone. Whoever cannot
// hand it over calls drop(), or the machine would list a window that nobody holds.
export type Opened = { show(): { value: string; until: number } | null; drop(): void };
// What pages and the machine are told of it. Never the value.
export type WindowShown = { until: number; count: number };

// What such a time needs from the service, both or none: how long it may be, and a way to hear of
// every freeze before it is written.
export type CoveringTime = { minutes(): ProofMinutes; onFreeze(run: () => void): void };

const digest = (value: string) => createHash("sha256").update(value).digest();
const none: ProofMinutes = { minutes: 0, change: null, damaged: true };

export function createWindows({ state, covering, clock, steady }: {
  state: Pick<RemoteState, "guard">;
  // Missing means that no window ever opens.
  covering?: CoveringTime | undefined;
  clock: () => number; steady: () => number;
}) {
  const open = new Map<string, Window>();
  let ended: (browser: string) => void = () => {};

  // The highest number stands here once more, whatever the option says.
  function now(): ProofMinutes {
    try {
      const set = covering?.minutes() ?? none, { minutes } = set;
      return set.change !== null && Number.isInteger(minutes) && minutes >= 0 && minutes <= proofMinutes.most ? { minutes, change: set.change } : none;
    } catch { return none; }
  }
  // The clock that leaves less counts. One that gives no number leaves nothing.
  const left = ({ until, ends, session }: Window) => Math.min(until - clock(), session.expires - clock(), ends - steady());
  // What is shown. After the clock was set back, until alone would name more than the steady one leaves.
  const endOf = ({ until, ends, session }: Window) => Math.min(until, session.expires, Math.floor(clock() + ends - steady()));
  // Asked for each action, and once more directly before it runs.
  function holds(window: Window): boolean {
    return open.get(window.browser) === window && left(window) > 0 && now().change === window.change && window.ticket.holds();
  }
  // All of them are out before anybody is told, and whoever fails to hear it keeps none.
  function close(gone: Window[]) {
    const mine = gone.filter(window => open.get(window.browser) === window);
    for (const { browser } of mine) open.delete(browser);
    for (const { browser } of mine) try { ended(browser); } catch { /* it is over all the same */ }
    return mine.length > 0;
  }
  function endAll() { close([...open.values()]); }
  // Here, so that nobody can forget it. What throws leaves the caller without windows and without a door.
  covering?.onFreeze(endAll);
  const end = (browser: string) => close([...open.values()].filter(window => window.browser === browser));

  return {
    now,
    holds,
    // In the turn in which the proof was stored, after everything else was asked again. change: the
    // choice of the minutes that the page was told of. Another one opens nothing.
    open({ browser, session, note, change }: Pick<Window, "browser" | "session" | "note"> & { change: number | null }): Opened | null {
      const set = now();
      if (set.change === null || set.change !== change || !(set.minutes > 0)) return null;
      const value = randomBytes(32).toString("base64url"), ms = set.minutes * 60_000;
      const window: Window = { browser, session, note, hash: digest(value), change, until: clock() + ms, ends: steady() + ms,
        ticket: state.guard.ticket([browser]), count: 0 };
      // The one before is over, and its value with it.
      open.set(browser, window);
      return {
        show: () => holds(window) ? { value, until: endOf(window) } : null,
        drop() { close([window]); }
      };
    },
    // The window that this value belongs to, or null. The value is compared first.
    find(browser: string, session: Session, value: string): Window | null {
      const window = open.get(browser);
      return window && timingSafeEqual(window.hash, digest(value)) && window.session === session && holds(window) ? window : null;
    },
    of(browser: string): WindowShown | null {
      const window = open.get(browser);
      return window && holds(window) ? { until: endOf(window), count: window.count } : null;
    },
    // For the machine.
    list: () => [...open.values()].filter(holds).map(window => ({ browser: window.browser, until: endOf(window), count: window.count })),
    end,
    endAll,
    // Ends those that are over and nobody has said so: by the time, or by other minutes.
    look() { close([...open.values()].filter(window => !holds(window))); },
    // How long until the time of the next one is up. Null: none is open.
    nextEnd: () => open.size ? Math.min(...[...open.values()].map(left)) : null,
    // Called for each window that ended, after it is over.
    onEnd(run: (browser: string) => void) { ended = run; }
  };
}
