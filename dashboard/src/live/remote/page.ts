// Joins the three parts of a remote page for its screens: the source with its connection, the account
// and the enrolment. It decides which screen stands instead of the workspace, and tells the page of a
// goodbye as "signed_out", so that the page drops the view, the drafts and the selection.
import type { Connection } from "../../contracts.js";
import type { EnrolState, RemotePage, RemoteScreen, SignInStep } from "../../shared/remote-page.js";
import type { ByeReason } from "../contracts/ends.js";

type Locked = Extract<RemoteScreen, { at: "locked" }>;
// The parts of the account that a screen needs. It is an Account of account.ts.
type Side = {
  current(): ({ at: "waiting" | "signed_in" | "ended" } | { at: "locked"; why: Exclude<Locked["why"], "signed_out">; needs: Locked["needs"] }) &
    { signOutUnsaved: boolean; signIn: SignInStep | null };
  watch(call: () => void): () => void;
  readonly signIn: { open(): void; touch(password?: string): Promise<unknown>; close(): void };
  signOut(): Promise<{ status: "signed_out" } | { status: string; message: string }>;
};
type Enrolling = Omit<RemotePage["enrol"], "leave"> & { readonly state: EnrolState; watch(call: () => void): () => void };
type Line = { watchConnection(call: (next: Connection) => void): () => void; reconnect(): void };

type Cause = NonNullable<Extract<Connection, { state: "signed_out" }>["cause"]>;
// After any other goodbye the sign-in goes on, and the source says what happens.
const causes: Partial<Record<ByeReason, Cause>> = {
  removed: "removed", revoked: "revoked", locked: "locked", off: "off", idle: "idle", expired: "expired", signed_out: "operator"
};
const reasons: Partial<Record<Cause, string>> = {
  removed: "This browser was removed.", revoked: "Remote access is revoked.", locked: "Remote access is locked.",
  off: "Remote access is switched off.", idle: "This page waited too long for a sign-in.",
  expired: "Your sign-in has ended. Connecting again, so that you can prove that it is you.",
  operator: "You are signed out. Connecting again, so that you can sign in."
};
const stays = (reason: ByeReason): reason is Extract<RemoteScreen, { at: "ended" }>["reason"] =>
  ["removed", "revoked", "locked", "off", "idle"].includes(reason);

export function joinPage(source: Line, account: Side, enrol: Enrolling, notAdded: (now: Connection) => Extract<RemoteScreen, { at: "not_added" }>["why"] | null) {
  const watchers = new Set<() => void>(), listeners = new Set<(next: Connection) => void>();
  let raw!: Connection;
  // A goodbye holds until the service tells its account again, or until the source does something new.
  let bye: ByeReason | null = null, fresh = false;
  let bySelf = false;
  // One that failed and that the operator has put away.
  let left: EnrolState | null = null;
  let closed = false;

  function connectionNow(): Connection {
    const is = account.current();
    const cause = is.at === "locked" ? bySelf ? "operator" : "locked" : bye && causes[bye];
    if (!cause) return raw;
    return { state: "signed_out", cause, reason: is.at === "locked" ? "Prove that it is you to go on." : reasons[cause]! };
  }
  function screenNow(): RemoteScreen | null {
    const is = account.current(), now = enrol.state, why = notAdded(raw);
    if (now.step !== "none" && now !== left) return { at: "enrol", now, back: why === null };
    if (why) return { at: "not_added", why };
    if (is.at === "locked") return { at: "locked", why: bySelf ? "signed_out" : is.why, needs: is.needs, unsaved: is.signOutUnsaved, signIn: is.signIn };
    return bye && stays(bye) ? { at: "ended", reason: bye } : null;
  }
  let screen: RemoteScreen | null = null, connection: Connection;
  function look() {
    if (closed) return;
    const next = connectionNow(), shown = screenNow();
    if (JSON.stringify(next) !== JSON.stringify(connection)) {
      connection = next;
      for (const call of [...listeners]) try { call(next); } catch { /* its own trouble */ }
    }
    if (JSON.stringify(shown) === JSON.stringify(screen)) return;
    screen = shown;
    for (const call of [...watchers]) try { call(); } catch { /* its own trouble */ }
  }

  source.watchConnection(next => {
    raw = next;
    if (!fresh) bye = null;
    connection ??= next;
    look();
  });
  account.watch(() => {
    const { at } = account.current();
    if (at === "locked" || at === "signed_in") bye = null;
    if (at === "signed_in") bySelf = false;
    look();
  });
  enrol.watch(look);
  look();

  const page: RemotePage = {
    screen: () => screen,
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
      const told = await account.signOut();
      return "message" in told ? told.message : null;
    },
    reconnect: () => source.reconnect()
  };
  return {
    page,
    watchConnection(call: (next: Connection) => void) {
      listeners.add(call);
      call(connection);
      return () => { listeners.delete(call); };
    },
    // Right after the account has heard it. What the source reports in this turn belongs to the goodbye.
    goodbye(reason: ByeReason) {
      bye = reason;
      if (reason === "signed_out") bySelf = true;
      fresh = true;
      queueMicrotask(() => { fresh = false; });
      look();
    },
    close() {
      closed = true;
      watchers.clear();
      listeners.clear();
    }
  };
}
