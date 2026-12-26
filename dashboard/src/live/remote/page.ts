// Joins the three parts of a remote page for its screens: the source with its connection, the account
// and the enrolment. It decides which screen stands instead of the workspace, and tells the page of a
// goodbye as "signed_out", so that the page drops the view, the drafts and the selection.
import type { Connection } from "../../contracts.js";
import { signOutUnsaved, type EnrolState, type RemotePage, type RemoteScreen, type SignInStep, type Stops } from "../../shared/remote-page.js";
import type { ByeReason, Clocks, Timers } from "../contracts/ends.js";
import type { Revoke } from "./revoke.js";

type Locked = Extract<RemoteScreen, { at: "locked" }>;
// The parts of the account that a screen needs. It is an Account of account.ts.
type Side = {
  current(): ({ at: "waiting" | "signed_in" | "ended" } | { at: "locked"; why: Exclude<Locked["why"], "signed_out">; needs: Locked["needs"] }) &
    { signOutUnsaved: boolean; signIn: SignInStep | null };
  watch(call: () => void): () => void;
  readonly signIn: { open(): void; touch(password?: string): Promise<unknown>; close(): void };
  signOut(): Promise<{ status: "signed_out" } | { status: string; message: string }>;
};
type Enrolling = Omit<RemotePage["enrol"], "leave"> & { readonly state: EnrolState; readonly dropped: boolean; watch(call: () => void): () => void };
// What this takes from the browser and from the page around it.
type Time = {
  clocks: Clocks; timers: Timers;
  // Calls it whenever the tab may have slept. Gives back how to stop that.
  onWake(call: () => void): () => void;
  // The view may not be shown any more.
  forget(): void;
};
export const pageTiming = {
  // The clocks are looked at so often. A computer can sleep and wake without any event here.
  lookMs: 5_000
} as const;
export const fromBrowser = (): Omit<Time, "forget"> => ({
  clocks: { wall: () => Date.now(), steady: () => performance.now() },
  timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as number) },
  onWake(call) {
    const events = [[document, "visibilitychange"], [document, "resume"], [window, "pageshow"], [window, "focus"]] as const;
    for (const [target, name] of events) target.addEventListener(name, call);
    return () => { for (const [target, name] of events) target.removeEventListener(name, call); };
  }
});
type Line = { watchConnection(call: (next: Connection) => void): () => void; reconnect(): void; renew(): void };

type Cause = NonNullable<Extract<Connection, { state: "signed_out" }>["cause"]>;
// After any other goodbye the sign-in goes on, and the source says what happens.
const causes: Partial<Record<ByeReason, Cause>> = {
  removed: "removed", revoked: "revoked", locked: "locked", off: "off", idle: "idle", expired: "expired", signed_out: "operator", view_changed: "changed"
};
// These hold until the service tells its account again, whatever happens to the connection.
const holds: readonly ByeReason[] = ["expired", "signed_out", "view_changed"];
const reasons: Partial<Record<Cause, string>> = {
  removed: "This browser was removed.", revoked: "Remote access is revoked.", locked: "This browser is suspended.",
  off: "Remote access is switched off.", idle: "This page waited too long for a sign-in.",
  expired: "Your sign-in has ended. Connecting again, so that you can prove that it is you.",
  operator: "You are signed out. Connecting again, so that you can sign in.",
  changed: "Another view for remote browsers was chosen at the machine. The page gets it by itself."
};
const stays = (reason: ByeReason): reason is Extract<RemoteScreen, { at: "ended" }>["reason"] =>
  ["removed", "revoked", "locked", "off", "idle"].includes(reason);

export function joinPage(source: Line, account: Side, enrol: Enrolling, revoke: Pick<Revoke, "state" | "open" | "watch" | "ready" | keyof RemotePage["revoke"]>,
  notAdded: (now: Connection) => Extract<RemoteScreen, { at: "not_added" }>["why"] | null,
  { clocks, timers, onWake, forget }: Time) {
  const watchers = new Set<() => void>(), listeners = new Set<(next: Connection) => void>();
  let raw!: Connection;
  // A goodbye holds until the service tells its account again, or until the source does something new.
  let bye: ByeReason | null = null, fresh = false;
  let bySelf = false;
  // His sign-out, until the service has told how this browser stands. No view is shown meanwhile.
  let leaving: Extract<RemoteScreen, { at: "sign_out" }>["step"] | null = null;
  // One that failed and that the operator has put away.
  let left: EnrolState | null = null;
  let closed = false;
  // How long the sign-in still counts, as the service said it, and when that came here. Only the time since
  // then is measured in this browser, so a clock that is set wrong changes nothing.
  let counts: { ms: number; at: readonly [wall: number, steady: number] } | null = null;
  // The sign-in has run out while the page had no connection, so nobody could say it.
  let over = false, timer: unknown;

  const isUp = () => raw.state === "online" || "connected" in raw && raw.connected === true;
  function watchTime() {
    timers.clear(timer);
    if (closed || over || !counts || isUp()) return;
    // The larger of both clocks, and one without a number has gone too far.
    const passed = Math.max(0, clocks.wall() - counts.at[0], clocks.steady() - counts.at[1]);
    const left = counts.ms - (Number.isFinite(passed) ? passed : Infinity);
    if (left > 0) timer = timers.set(watchTime, Math.min(left, pageTiming.lookMs));
    else {
      over = true;
      forget();
      look();
    }
  }
  function connectionNow(): Connection {
    const is = account.current();
    if (is.at === "locked") return { state: "signed_out", cause: bySelf ? "operator" : "locked", reason: "Prove that it is you to go on." };
    if (leaving) return { state: "signed_out", cause: "operator", reason: "The sign-out is not confirmed yet." };
    const cause = bye && causes[bye];
    // Without a connection the operator also has to know why nothing goes on.
    const still = raw.state === "offline" || "cause" in raw && raw.cause === "tabs" ? ` ${raw.reason}` : "";
    if (cause) return { state: "signed_out", cause, reason: cause === "operator" && is.signOutUnsaved ? signOutUnsaved : reasons[cause]! + (stays(bye!) ? "" : still) };
    return over ? { state: "signed_out", cause: "locked", reason: `This page is not connected, and your sign-in has run out.${still || " Connecting again, so that you can sign in."}` } : raw;
  }
  function screenNow(): RemoteScreen | null {
    const is = account.current(), now = enrol.state, why = notAdded(raw);
    if (now.step !== "none" && now !== left) return { at: "enrol", now, back: why === null, dropped: enrol.dropped };
    if (why) return { at: "not_added", why };
    const asked = revoke.state(), unanswered = revoke.open();
    // Its own answer says more than the goodbye after it. Any other goodbye is no answer.
    if (bye && stays(bye) && asked?.step !== "done") return { at: "ended", reason: bye, ...unanswered && { revoke: unanswered } };
    if (leaving) return { at: "sign_out", step: leaving, connected: isUp() };
    // Without a sign-in it is not sent, so the sign-in stands in front and says that it waits.
    if (asked && (is.at !== "locked" || asked.step === "done" || asked.step === "old")) return { at: "revoke", now: asked };
    if (is.at === "locked") return { at: "locked", why: bySelf ? "signed_out" : is.why, needs: is.needs, unsaved: is.signOutUnsaved, signIn: is.signIn,
      ...unanswered && { revoke: { ...unanswered, left: !asked || !("left" in asked) || asked.left, kept: !asked || !("kept" in asked) || asked.kept } } };
    return null;
  }
  let screen: RemoteScreen | null = null, connection: Connection, stops: Stops = { freeze: false, revoke: false };
  function look() {
    if (closed) return;
    const next = connectionNow(), shown = screenNow();
    if (JSON.stringify(next) !== JSON.stringify(connection)) {
      connection = next;
      for (const call of [...listeners]) try { call(next); } catch { /* its own trouble */ }
    }
    // From a page that is not signed in the service takes neither.
    const signedIn = next.state !== "signed_out" && account.current().at === "signed_in" && isUp();
    const can = { freeze: signedIn, revoke: signedIn && revoke.ready() };
    if (JSON.stringify([shown, can]) === JSON.stringify([screen, stops])) return;
    screen = JSON.stringify(shown) === JSON.stringify(screen) ? screen : shown;
    stops = can;
    for (const call of [...watchers]) try { call(); } catch { /* its own trouble */ }
  }

  source.watchConnection(next => {
    raw = next;
    if (!fresh && !(bye && holds.includes(bye))) bye = null;
    connection ??= next;
    watchTime();
    look();
  });
  account.watch(look);
  enrol.watch(look);
  revoke.watch(look);
  const awake = onWake(watchTime);
  look();

  const page: RemotePage = {
    screen: () => screen,
    stops: () => stops,
    watch(call) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    enrol: {
      take: text => enrol.take(text), begin: replace => enrol.begin(replace), makePasskey: () => enrol.makePasskey(),
      usePasskey: () => enrol.usePasskey(), usePassword: () => enrol.usePassword(), cancel: () => enrol.cancel(),
      leave() {
        if (enrol.state.step !== "failed") return;
        left = enrol.state;
        look();
      }
    },
    signIn: { open: () => account.signIn.open(), touch: password => { void account.signIn.touch(password); }, close: () => account.signIn.close() },
    async signOut() {
      const asked = account.signOut();
      // Whatever comes of it, he may hand the device on now.
      leaving = "asked";
      forget();
      look();
      const told = await asked;
      if (!("message" in told)) return null;
      // A goodbye or an account in between has said more.
      if (leaving === "asked") leaving = told.status === "not_confirmed" ? "unconfirmed" : "not_sent";
      look();
      return told.message;
    },
    stay() {
      if (leaving !== "still_in" && leaving !== "not_sent") return;
      leaving = null;
      // Every view since the press was dropped, so the next one has to be a whole one.
      source.renew();
      look();
    },
    revoke: { ask: freeze => connection.state !== "signed_out" && revoke.ask(freeze), forget: () => revoke.forget(), leave: () => revoke.leave() },
    reconnect() {
      revoke.leave();
      source.reconnect();
    }
  };
  return {
    page,
    // No view may be shown, whoever sends one.
    isOut: () => connection.state === "signed_out",
    watchConnection(call: (next: Connection) => void) {
      listeners.add(call);
      call(connection);
      return () => { listeners.delete(call); };
    },
    // After each account of the service. ms: how long the sign-in counts from now on, null on a locked page.
    told(ms: number | null) {
      bye = null;
      over = false;
      if (ms !== null) bySelf = false;
      if (leaving && ms === null) {
        leaving = null;
        bySelf = true;
      } else if (leaving && leaving !== "asked") leaving = "still_in";
      counts = ms === null ? null : { ms, at: [clocks.wall(), clocks.steady()] };
      watchTime();
      look();
    },
    // Right after the account has heard it, and also at a sign-out that the service has confirmed: a
    // relay can hold back the goodbye after that one. What the source reports in this turn belongs to the goodbye.
    goodbye(reason: ByeReason) {
      // One after which the sign-in goes on, such as a stop, says nothing new to somebody who is signed out.
      if (causes[reason] || !bye || !holds.includes(bye)) bye = reason;
      if (reason === "signed_out") bySelf = true;
      // These end the sign-in too. After any other one nobody here knows whether the sign-out counted.
      if (stays(reason) || reason === "signed_out" || reason === "expired") leaving = null;
      else if (leaving === "asked") leaving = "unconfirmed";
      fresh = true;
      queueMicrotask(() => { fresh = false; });
      look();
    },
    close() {
      closed = true;
      timers.clear(timer);
      awake();
      watchers.clear();
      listeners.clear();
    }
  };
}
