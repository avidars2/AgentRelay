// The minutes after a proof in which this browser needs no other one for most actions (#50, decision 16
// of ADR 0004). The service keeps that time and says when it ends. A page only shows what the last
// "account" said and holds the value that a covered action has to carry. The sign-in part (#49) feeds
// createCover() with the frames of channel.md, and the preview has a double of the service.
import type { Intent, Outcome, WorkspaceSource } from "../contracts";
import { asksForProof } from "./from-afar";
import type { Touched } from "./proof";

// As in "account": the latest end by the clock of the service, and how many actions were covered so far.
export type CoverTime = { readonly until: number; readonly count: number };
export type CoverState = {
  // Null: no time runs, as far as the service has said.
  readonly time: CoverTime | null;
  // Whether this page has the value. Another tab can have it alone.
  readonly held: boolean;
  // Whether the page has asked for the end. "open": without an answer, so it is asked for again.
  readonly end: "no" | "asked" | "open";
};
// For the page.
export type Cover = {
  state(): CoverState;
  subscribe(call: () => void): () => void;
  // Ends the time for every page of this browser.
  end(): Promise<void>;
  // Without a touch. untouched: the service wants one for this action now, and did nothing.
  send(intent: Intent, policyVersion: number): Promise<Touched>;
};
export type CoveringSource = WorkspaceSource & { readonly cover: Cover };
export const coverOf = (source: WorkspaceSource): Cover | null => "cover" in source ? (source as CoveringSource).cover : null;

// What the page needs from the connection. Neither promise may stay open.
export type CoverLine = {
  // Sends end_window. Settles once its "account" was handed over, or when none will come. What it gives
  // is not looked at: only account(null) is the end, because an "account" for another reason can cross it.
  end(): Promise<unknown>;
  // Sends a covered action. outcome is as careful as that of submit(). refused: what the service said when
  // it did nothing at this attempt, also where outcome is unknown because of an attempt before it.
  send(intent: Intent, value: string, policyVersion: number): Promise<{ outcome: Outcome; refused: string | null }>;
};
// Between the tabs of this browser. There is no question in it, so no tab can answer one. A page that
// was loaded again would otherwise get the value back, and a reload has to end the time.
export type Told = { value: string } | { over: true };
export type Tabs = { tell(what: Told): void; hear(call: (what: unknown) => void): void; close(): void };
export type Leaving = { hidden(): boolean; onHidden(call: () => void): () => void };
export type CoverOutside = {
  // This page was here before in this tab, see wasReloaded(). It then ends the time once it has a view.
  reloaded: boolean;
  tabs: Tabs; leaving: Leaving;
  // The switch "End it when I leave this page", read when it is needed.
  endsOnLeaving(): boolean;
};
const valueShape = /^[\w-]{43}$/;

export function createCover(line: CoverLine, { reloaded, tabs, leaving, endsOnLeaving }: CoverOutside) {
  let value: string | null = null;
  // The end that this page still has to bring about.
  let owed = reloaded, asking = 0;
  let state: CoverState = { time: null, held: false, end: "no" };
  const watchers = new Set<() => void>();
  function change(next: Partial<CoverState>) {
    state = { ...state, ...next, held: value !== null };
    for (const call of [...watchers]) call();
  }
  async function ask() {
    const mine = ++asking;
    change({ end: "asked" });
    try { await line.end(); } catch { /* as without an answer */ }
    // It has ended, a new time has begun, or it was asked again.
    if (mine === asking) change({ end: "open" });
  }
  // A tab that cannot be told must not keep the service from hearing it.
  function tell(what: Told) {
    try { tabs.tell(what); } catch { /* it asks for a touch, or its value is refused */ }
  }
  async function end() {
    owed = true;
    value = null;
    tell({ over: true });
    await ask();
  }
  const leave = () => { if (value !== null && endsOnLeaving()) void end(); };
  const offLeaving = leaving.onHidden(leave);
  tabs.hear(what => {
    if (typeof what !== "object" || what === null) return;
    if ("over" in what) value = null;
    // A page that still has to end the time takes no part in it.
    else if ("value" in what && typeof what.value === "string" && valueShape.test(what.value) && !owed) value = what.value;
    else return;
    change({});
  });
  return {
    state: () => state,
    subscribe(call: () => void) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    end,
    async send(intent: Intent, policyVersion: number): Promise<Touched> {
      const mine = value, over: Touched = { status: "untouched", message: "This action needs a touch of its own now." };
      if (mine === null || owed || !state.time) return over;
      const { outcome, refused } = await line.send(intent, mine, policyVersion);
      if (!asksForProof(refused)) return outcome;
      if (value === mine) value = null;
      change({});
      return over;
    },

    // --- For the sign-in part ---
    // "window": this page gave the proof. Its end comes with the next "account".
    arrived(next: string) {
      if (!valueShape.test(next)) return;
      value = next;
      // What was owed was about the time before, and that is over.
      owed = false;
      asking++;
      tell({ value: next });
      change({ end: "no" });
      if (leaving.hidden()) leave();
    },
    // The field "window" of each "account".
    account(time: CoverTime | null) {
      // Without a time there is nothing for the value to open.
      if (!time) value = null;
      // The end that this page has asked for, also when the answer to that was lost.
      if (!time && state.end !== "no") {
        owed = false;
        asking++;
        return change({ time, end: "no" });
      }
      change({ time });
    },
    // The first view of each connection is there. Only from then on the service takes "end_window".
    viewed() {
      if (owed) void ask();
    },
    // The page is signed out or locked.
    forget() {
      value = null;
      change({ time: null });
    },
    close() {
      offLeaving();
      tabs.close();
      watchers.clear();
    }
  };
}
export type CoverKeeper = ReturnType<typeof createCover>;

// Whether this tab had the page before, so that its value is lost: a reload, a way back to it, or a tab
// that the browser had thrown away. The mark says nothing else. What cannot be read counts as a reload.
const mark = "agentrelay.window.here";
export function wasReloaded(storage: () => Pick<Storage, "getItem" | "setItem"> = () => sessionStorage,
  kind: () => string | undefined = () => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type): boolean {
  try {
    const kept = storage(), before = kept.getItem(mark) !== null;
    kept.setItem(mark, "1");
    return before || kind() !== "navigate";
  } catch { return true; }
}

// The switch, for this browser only. Never set is off. Everything that is not a plain choice is on.
const choice = "agentrelay.window.leave";
const local = () => localStorage;
export function endsOnLeaving(storage: () => Pick<Storage, "getItem"> = local): boolean {
  try {
    const kept = storage().getItem(choice);
    return kept !== null && kept !== "off";
  } catch { return true; }
}
// False when the browser refused to store it.
export function chooseLeaving(on: boolean, storage: () => Pick<Storage, "setItem"> = local): boolean {
  try {
    storage().setItem(choice, on ? "on" : "off");
    return true;
  } catch { return false; }
}

// scope: the workspace, because pages of several can come from one address.
export function browserTabs(scope: string): Tabs {
  const channel = new BroadcastChannel(`agentrelay.window.${scope}`);
  return {
    tell: what => channel.postMessage(what),
    hear(call) { channel.onmessage = event => call(event.data); },
    close: () => channel.close()
  };
}
export const browserLeaving: Leaving = {
  hidden: () => document.visibilityState === "hidden",
  onHidden(call) {
    const look = () => { if (document.visibilityState === "hidden") call(); };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }
};
