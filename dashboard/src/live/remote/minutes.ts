// Joins the minutes after a proof (shared/cover.ts) with the connection of a remote page. The frames
// come through the account, and a covered action goes through the source. The value stays in the cover.
import type { WindowFrame } from "../contracts/channel.js";
import type { Timers } from "../contracts/ends.js";
import {
  browserLeaving, browserTabs, createCover, endsOnLeaving, wasReloaded, type Cover, type CoverKeeper, type CoverLine, type CoverOutside, type CoverState, type Tabs
} from "../../shared/cover.js";

export const minutesTiming = {
  // The longest wait for the account that answers "end_window". After it the end is not confirmed.
  endMs: 20_000
} as const;
// What this takes from the browser. Only tests give another one.
export type MinutesOutside = Omit<CoverOutside, "reloaded" | "tabs"> & { reloaded(): boolean; tabs(workspace: string): Tabs; timers: Timers };
const fromBrowser = (): MinutesOutside => ({
  reloaded: () => wasReloaded(), tabs: browserTabs, leaving: browserLeaving, endsOnLeaving: () => endsOnLeaving(),
  timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as number) }
});
// Without a channel to the other tabs each of them asks for its own touch.
const alone: Tabs = { tell() {}, hear() {}, close() {} };
const none: CoverState = { time: null, held: false, end: "no" };

// sendEnd: false when "end_window" was not taken.
export function joinMinutes(line: { sendEnd(): boolean; send: CoverLine["send"] }, given: Partial<MinutesOutside> = {}) {
  const outside = { ...fromBrowser(), ...given };
  const watchers = new Set<() => void>();
  let keeper: CoverKeeper | null = null;
  let waiting: { done(): void; timer: unknown } | null = null;
  let up = false, closed = false;

  // Nobody waits for the answer any more: it is here, or none will come.
  function settle() {
    const was = waiting;
    waiting = null;
    if (!was) return;
    outside.timers.clear(was.timer);
    was.done();
  }
  function end(): Promise<void> {
    settle();
    if (!line.sendEnd()) return Promise.resolve();
    return new Promise(done => { waiting = { done, timer: outside.timers.set(settle, minutesTiming.endMs) }; });
  }
  const cover: Cover = {
    state: () => keeper?.state() ?? none,
    subscribe(call) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    end: async () => { await keeper?.end(); },
    send: (intent, policyVersion) => keeper ? keeper.send(intent, policyVersion)
      : Promise.resolve({ status: "untouched", message: "This action needs a touch of its own now." })
  };
  return {
    cover,
    // This browser has been added to this workspace. A page without that touches no storage and no other tab.
    start(workspace: string) {
      if (keeper || closed) return;
      let tabs = alone;
      try { tabs = outside.tabs(workspace); } catch { /* alone */ }
      keeper = createCover({ end, send: line.send }, { reloaded: outside.reloaded(), tabs, leaving: outside.leaving, endsOnLeaving: outside.endsOnLeaving });
      keeper.subscribe(() => { for (const call of [...watchers]) try { call(); } catch { /* its own trouble */ } });
    },
    opened: (frame: WindowFrame) => { keeper?.arrived(frame.value); },
    // The field "window" of an "account" as the service sent it: until is by its clock, as the view is.
    // Another account can cross the end, so only one without a time answers it.
    account(window: { until: number; count: number } | null) {
      keeper?.account(window && { until: window.until, count: window.count });
      if (!window) settle();
    },
    // online: the first view is there and noted. From then on "end_window" may be sent.
    connection(online: boolean, connected: boolean) {
      if (!connected) settle();
      if (online && !up) keeper?.viewed();
      up = online;
    },
    forget() { keeper?.forget(); },
    close() {
      closed = true;
      settle();
      watchers.clear();
      keeper?.close();
    }
  };
}
