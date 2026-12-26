import { beatMs, type WindowFrame } from "../../../dashboard/src/live/contracts/channel.js";
import type { ByeReason } from "../../../dashboard/src/live/contracts/ends.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { oneWait, type DoorOptions, type RelayDoor } from "../host/access.js";
import { sessionRunning, tooMany, type Ending } from "../host/channels.js";
import type { Timers } from "../host/requests.js";
import type { Session } from "../host/sessions.js";
import { createProofs, lifeFrom, refusedFrame, type ProofChannel, type ProofOptions, type ProofResult, type Covered } from "./proofs.js";
import type { Opened } from "./window.js";
import type { Shown } from "./shown.js";
import { mostTries, type RemoteState } from "./state.js";
import { createStanding, type Standing } from "./standing.js";
import { accountOf, isLockedStop, mayWait, ownFrame, waitingMs } from "./waiting.js";
import { wrap, type Line } from "./wrapper.js";

// The connections of enrolled browsers. A signed-in browser has one session for all its
// pages, and each of them is at the door. A locked page has no session, so nothing here can
// lead it to a view. One browser can have both kinds for a while, after a clock went wrong and
// was put right. The next good proof on a locked page ends its other pages.

// Of one browser, locked ones and those that are ending included. The host has the same
// number for the pages of one session.
export const mostPages = 4;
// Of one browser, with those that were told to go and are not gone yet. channel.md has the
// same number for one knock, but a hostile relay need not keep to it.
export const mostLines = 8;
// Covered actions of one browser that wait for an answer at the same time. The same number as for the
// actions that a page sends to the door by itself, and counted apart from those, so a freeze always gets in.
export const mostCovered = sessionRunning;
// For a goodbye that the browser keeps waiting. After it the line is cut.
const goodbyeMs = 2_000;
// For a line that "Revoke all" took away from the door: its answer and its goodbye.
const looseMs = 12_000;
// The same bound as at the door.
const queueBytes = 2 * limits.frameBytes;

export type Arrival = {
  // Whose knock this connection showed.
  browser: string;
  // The key that the handshake proved, and its hash. 32 bytes each.
  key: Uint8Array; handshake: Uint8Array;
};
// What the owner of the line calls. closed() once, whoever ended it.
export type Page = { early(text: string): boolean; onText(text: string): void; closed(): void };
// A line without a door and without a session, for one last answer. It ends by itself after
// a while when nobody ends it.
export type Loose = { say(frame: object): void; goodbye(reason: ByeReason): void };

export type BrowsersOptions = ProofOptions & {
  state: RemoteState;
  timers: Timers;
  // What a signed-in browser gets to see now.
  shown: Pick<Shown, "sent" | "onChange">;
  // Takes the door of this transport, once.
  takeDoor(options: DoorOptions): RelayDoor;
  // "Revoke all", from a signed-in page and no other. frame is not checked yet. loosen() takes
  // the line out of everything that a revoke ends, so its answer can still leave. When it throws, the
  // line is cut. See revoke.ts.
  revokeAll(asked: { browser: string; frame: object; say(frame: object): void; loosen(): Loose }): void;
};

// An action that proofs.ts lets through, with the object that says so.
type Allowed = Extract<ProofResult, { purpose: "action" }> | Extract<Covered, { ok: true }>;
type Tab = {
  browser: string; line: Line; wrapped: ReturnType<typeof wrap>;
  // One object for each connection. The open request for a proof hangs on it.
  proving: ProofChannel;
  // Null on the locked page.
  session: Session | null;
  // No text counts any more and nothing of the door leaves. The line may still say goodbye.
  over: boolean;
  // It waits for one last answer. What it still sends is ignored and does not end it.
  loose: boolean;
  // Why the session of this page is being ended.
  reason: ByeReason | null;
  // Its line could not be cut.
  failed: boolean;
  fresh: () => boolean; timer: unknown;
  // What to call for each proven action when nobody waits for its answer any more.
  running: Set<() => void>;
};

export function createBrowsers(options: BrowsersOptions) {
  const { state, clock, timers } = options;
  // First, because it asks to be told of a freeze. Without that there is no door.
  const proofs = createProofs(options);
  const door = options.takeDoor({ mayAct: proofs.allows, why: proofs.why, sent: options.shown.sent, history: true, heartbeatMs: beatMs });
  const standing = createStanding(options);
  // From the first moment on, so that a clock set back before the first connection adds nothing.
  for (const row of state.browsers()) standing(row);
  const tabs = new Set<Tab>();
  const sessions = new Map<string, Session>();
  const { windows } = proofs;
  // Covered actions without an answer, one entry with its browser for each. A page that is gone frees
  // no place, or it could connect again and start more. One whose answer never comes keeps its place until a restart.
  const covering = new Set<{ browser: string }>();
  let stopped = false;

  const of = (browser: string) => [...tabs].filter(tab => tab.browser === browser);
  function look(browser: string): Standing {
    const row = state.browser(browser);
    return !stopped && state.open && row?.state === "active" ? standing(row) : { signedIn: false, why: "no_proof" };
  }

  function rest(tab: Tab) {
    tab.over = true;
    timers.clear(tab.timer);
    for (const stop of tab.running) stop();
    tab.running.clear();
  }
  // Gives the place back, here and at the door.
  function forget(tab: Tab) {
    if (!tabs.delete(tab)) return;
    rest(tab);
    tab.wrapped.closed();
  }
  // Whoever owns the line then reports its end. One that cannot be cut keeps no place.
  function cut(tab: Tab) {
    rest(tab);
    tab.wrapped.mute();
    try { tab.line.cut(); } catch {
      tab.failed = true;
      forget(tab);
    }
  }
  const cutAfter = (tab: Tab, ms: number) => { tab.timer = timers.set(() => cut(tab), ms); };
  // The one end of a page. Null: nothing is told. A goodbye that throws cuts the line.
  function leave(tab: Tab, reason: ByeReason | null) {
    if (tab.over) return;
    rest(tab);
    tab.wrapped.mute();
    // First, because the goodbye can end the line in this turn.
    cutAfter(tab, goodbyeMs);
    try {
      if (reason) tab.line.goodbye(reason);
      else tab.line.finish();
    } catch { cut(tab); }
  }
  // What the door says when it ends a page by itself.
  function doorEnds(tab: Tab, why: Ending) {
    leave(tab, why === "expired" ? tab.reason ?? "expired" : why === "shutdown" || why === "slow" ? why : null);
    // The session of the window is over, whoever ended it.
    if (why === "expired" || why === "shutdown") windows.end(tab.browser);
  }
  function say(tab: Tab, frame: object) {
    if (tab.over) return;
    try {
      if (tab.line.waiting > queueBytes) return leave(tab, "slow");
      tab.line.send(JSON.stringify(frame));
    } catch { cut(tab); }
  }

  // The session of one browser and all its pages, in this turn. One that fails holds up none
  // of the others, and whoever called hears of it at the end.
  function endAll(browser: string, reason: ByeReason) {
    const session = sessions.get(browser), mine = of(browser);
    sessions.delete(browser);
    for (const tab of mine) tab.reason = reason;
    let failed = false;
    if (session) try { door.end(session); } catch { failed = true; }
    // Those without a session, and any that the door did not reach.
    for (const tab of mine) leave(tab, reason);
    windows.end(browser);
    if (failed || mine.some(tab => tab.failed)) throw Error("A page could not be ended.");
  }
  // The same where nobody could do anything about a failure.
  const endQuietly = (browser: string, reason: ByeReason) => {
    try { endAll(browser, reason); } catch { /* every page is over */ }
  };

  // Every signed-in browser, because its pages were made for another view. A reason of its own, so
  // that they forget what they show and connect again. The sign-in stays, and nobody has to give a
  // proof again. An open request and a proof that was given end with the page and the session.
  options.shown.onChange(() => {
    let failed = false;
    for (const browser of [...sessions.keys()]) try { endAll(browser, "view_changed"); } catch { failed = true; }
    if (failed) throw Error("A page could not be ended.");
  }, () => [...tabs].some(tab => tab.session !== null && !tab.over));

  // The state says whom and not why. It is written by now, so it can be asked. After five wrong passwords
  // this browser alone is out, and it hears "locked". Another suspended one hears "signed_out", because
  // the page takes "revoked" as the answer to its own "Revoke all".
  function reasonOf(browser: string): ByeReason {
    const { mode } = state;
    if (mode !== "on") return mode;
    const row = state.browser(browser);
    return !row || row.state === "removed" ? "removed" : row.state === "suspended" && row.tries >= mostTries ? "locked" : "signed_out";
  }

  // Null when none can begin. Then the caller ends what this browser still has. The end comes
  // from the row each time and is never later than the steady clock allows, so asking for a
  // session adds no time to one.
  function sessionOf(browser: string, expires: number): Session | null {
    const held = sessions.get(browser);
    if (held && door.renew(held, expires)) return held;
    const made = door.begin({ id: browser, expires });
    if (made) sessions.set(browser, made);
    // It belongs to the session before.
    windows.end(browser);
    return made;
  }
  function enter(tab: Tab, session: Session) {
    timers.clear(tab.timer);
    tab.session = session;
    const connection = door.open(tab.wrapped.channel, session);
    if (connection) tab.wrapped.joined(connection);
    else leave(tab, door.full(session) ? "tabs" : "expired");
  }

  const greet = (tab: Tab, now: Standing) => {
    const row = state.browser(tab.browser);
    if (row) say(tab, accountOf(now, row, clock(), state.epoch, windows.of(tab.browser)));
  };
  const greetAll = (browser: string, now: Standing) => { for (const tab of of(browser)) greet(tab, now); };
  // Only the pages with a session, because a locked one shows nothing of a window.
  const greetIn = (browser: string) => { for (const tab of of(browser)) if (tab.session) greet(tab, look(browser)); };

  // The one timer for the time of all windows.
  let windowTimer: unknown;
  function followWindows() {
    timers.clear(windowTimer);
    const next = stopped ? null : windows.nextEnd();
    windowTimer = next === null ? undefined : timers.set(() => {
      windows.look();
      followWindows();
    }, oneWait(next));
  }
  // Every page of the browser hears of each end, or one would show time that is no longer there.
  windows.onEnd(browser => {
    followWindows();
    greetIn(browser);
  });
  // A new password, for example, ends no session of a browser with a passkey. This is called before the
  // change is complete, so it looks in the next turn. Until then the ticket of the window refuses.
  state.guard.watch(() => { queueMicrotask(windows.look); });

  function waitLocked(tab: Tab, ms = waitingMs + 1) {
    tab.timer = timers.set(() => {
      if (tab.fresh()) waitLocked(tab, 1_000);
      else leave(tab, "idle");
    }, ms);
  }

  async function prove(tab: Tab, frame: Record<string, unknown>) {
    let result: ProofResult | null = null;
    try { result = await proofs.prove(tab.proving, frame); } catch { /* refused below */ }
    // From here until the session is there or the door has the action, nothing may wait.
    const opened = result?.ok && result.purpose === "action" ? result.window : null;
    let shown: ReturnType<Opened["show"]> = null;
    try {
      if (tab.over) return;
      if (!result?.ok) return say(tab, result?.send ?? refusedFrame);
      if (!result.holds()) return result.purpose === "action" ? say(tab, refusedFrame) : leave(tab, "expired");
      const now = look(tab.browser), first = tab.session === null;
      const session = now.signedIn ? sessionOf(tab.browser, now.expires) : null;
      // Its action does not run then either.
      if (!session || (!first && session !== tab.session)) return endQuietly(tab.browser, "expired");
      if (result.purpose === "action") {
        // Here and nowhere else. The page gives it to its own tabs.
        shown = opened?.show() ?? null;
        if (shown) say(tab, { type: "window", ...shown } satisfies WindowFrame);
        followWindows();
        // The door asks once more. When it refuses, the proof counted for nothing, so it covers nothing either.
        const outcome = carry(tab, frame.ref, result, status => { if (status === 401 || status === 403) opened?.drop(); });
        // Its line broke with the value. The others are not told of a time that nobody can use.
        if (tab.over) opened?.drop();
        greetAll(tab.browser, now);
        return outcome;
      }
      say(tab, result.send);
      if (!first) return greetAll(tab.browser, now);
      greet(tab, now);
      // Other locked pages of this browser connect again by themselves and are in then.
      for (const other of of(tab.browser)) if (other !== tab) leave(other, "expired");
      try { if (!tab.over) enter(tab, session); } catch { cut(tab); }
      // A page that ended in here leaves no session, and the others have just been ended. The proof
      // is stored, so the next page gets one.
      if (tab.over && sessions.get(tab.browser) === session) endQuietly(tab.browser, "expired");
    } finally {
      // In the same turn. Nobody has the value, or nobody is there any more.
      if (!shown || tab.over) opened?.drop();
    }
  }
  // To the door, and its answer to the page. answered() is called in the turn of the answer, also when
  // the page is gone.
  async function carry(tab: Tab, ref: unknown, { session, action, given }: Allowed, answered: (status: number) => void = () => {}) {
    let stop = () => {};
    const answer = door.submit(session, { value: action }, end => { tab.running.add(stop = end); }, given);
    const { status, body } = await answer.catch(() => ({ status: 500, body: { error: "internal" } }));
    tab.running.delete(stop);
    answered(status);
    say(tab, { type: "outcome", ref, status, body });
  }
  // An action that an earlier proof in this browser covers. It moves neither the end of the sign-in
  // nor that of the window.
  function cover(tab: Tab, frame: object) {
    const asked = proofs.cover(tab.proving, frame);
    if (!asked.ok) return say(tab, asked.send);
    const { browser } = tab, mine = { browser };
    if ([...covering].filter(other => other.browser === browser).length >= mostCovered) return say(tab, { type: "outcome", ref: asked.ref, ...tooMany });
    covering.add(mine);
    void carry(tab, asked.ref, asked, () => {
      covering.delete(mine);
      greetIn(browser);
    }).catch(() => cut(tab));
  }

  // Takes a line out of everything that ends the pages of its browser.
  function loosen(tab: Tab): Loose {
    if (tab.over) return { say() {}, goodbye() {} };
    rest(tab);
    tab.loose = true;
    tab.wrapped.closed();
    cutAfter(tab, looseMs);
    let left = false;
    const guarded = (run: () => void) => { if (!left && tabs.has(tab)) try { run(); } catch { left = true; cut(tab); } };
    return {
      say: frame => guarded(() => tab.line.send(JSON.stringify(frame))),
      goodbye: reason => guarded(() => {
        // First, because the goodbye can end the line in this turn.
        timers.clear(tab.timer);
        cutAfter(tab, goodbyeMs);
        tab.line.goodbye(reason);
        left = true;
      })
    };
  }

  // Stored first. The answer says when that failed: then it holds until the next start.
  function signOut(tab: Tab) {
    const { browser } = tab, last = loosen(tab);
    const saved = state.signOut(browser);
    if (saved !== null) last.say({ type: "signed_out", saved });
    last.goodbye(saved === null ? reasonOf(browser) : "signed_out");
  }

  function onText(tab: Tab, text: string) {
    if (tab.over) return;
    const signedIn = tab.session !== null;
    if (!signedIn) {
      if (!tab.fresh()) return leave(tab, "idle");
      // The channel asked early() already. A locked page has no door that could refuse the rest.
      if (isLockedStop(text)) return say(tab, refusedFrame);
      if (!mayWait("locked", text)) return cut(tab);
    // Nothing of such a browser counts any more, no stop either. Every beat comes here once there is a
    // view, so a clock that was set back is noticed soon.
    } else if (!look(tab.browser).signedIn) return endQuietly(tab.browser, "expired");
    take(tab, text);
    // Last, because a database that is busy can hold this up, and a revoke must not wait for it.
    if (signedIn && !tab.over) state.noteUse(tab.browser, { connected: false, used: true });
  }
  function take(tab: Tab, text: string) {
    const frame = ownFrame(text);
    if (frame?.type === "revoke_all") {
      try {
        options.revokeAll({ browser: tab.browser, frame, say: said => say(tab, said), loosen: () => loosen(tab) });
      } catch { cut(tab); }
      // Only now. The end of a window is told to its pages, and that would end a full line before the answer is out.
      return windows.look();
    }
    // Before anything of this text counts, and at least with every beat.
    if (tab.session) windows.look();
    if (!frame) return void tab.wrapped.receive(text);
    if (frame.type === "prove_begin") return say(tab, proofs.begin(tab.proving, frame).send);
    if (frame.type === "prove") return void prove(tab, frame).catch(() => cut(tab));
    if (frame.type === "covered") return cover(tab, frame);
    if (frame.type === "end_window") {
      if (Object.keys(frame).length !== 1) return cut(tab);
      // The other pages hear of it too. When there was none any more, this one still gets an answer.
      return windows.end(tab.browser) ? undefined : greet(tab, look(tab.browser));
    }
    if (frame.type === "sign_out") return Object.keys(frame).length === 1 ? signOut(tab) : cut(tab);
  }

  return {
    // For the machine: which browsers have a window now, and "End now" for one of them. look() is for
    // whoever changed the minutes, so that the pages hear at once. A freeze ends them by itself.
    windows: { list: windows.list, end: windows.end, look: windows.look },
    // For the onLost of the state. In its turn the session, the pages and with them the open
    // requests of this browser end.
    lost(browser: string) { endAll(browser, reasonOf(browser)); },
    // For the onProven of the state. The steady end of a sign-in counts from the first look at
    // its proof, so that look is in the turn in which the proof is stored.
    proven(browser: string) { look(browser); },

    // A handshake is done. Null refuses, and nothing is told and nothing was taken. A page that
    // may not stay is let in and gets a goodbye with the reason.
    arrived(line: Line, { browser, key, handshake }: Arrival): Page | null {
      const row = state.browser(browser);
      if (stopped || !state.open || row?.state !== "active" || state.knock(browser) === null ||
        key.length !== 32 || handshake.length !== 32 || Buffer.from(key).toString("hex") !== row.key ||
        of(browser).length >= mostLines) return null;
      const hash = Uint8Array.from(handshake);
      const tab: Tab = {
        browser, line, wrapped: wrap(line, why => doorEnds(tab, why)), session: null, over: false, loose: false, reason: null, failed: false,
        fresh: lifeFrom(options, waitingMs).fresh, timer: undefined, running: new Set(),
        proving: {
          browser, handshake: hash, isOpen: () => !tab.over,
          // A session that is over is none, or the operator would touch in vain and a proof for
          // an action would renew what has ended.
          get session() {
            const { session } = tab;
            return session && session.expires > clock() && sessions.get(browser) === session && look(browser).signedIn
              ? session : null;
          }
        }
      };
      const page: Page = {
        early: text => tab.loose || !tab.over && (tab.session ? mayWait("signed_in", text) : mayWait("locked", text) || isLockedStop(text)),
        onText: text => onText(tab, text),
        closed: () => forget(tab)
      };
      const now = look(browser);
      // A session that is still there signs nobody in.
      if (!now.signedIn && sessions.has(browser)) endQuietly(browser, "expired");
      // Only now, because the pages of that session have made room.
      const full = of(browser).length >= mostPages, before = sessions.get(browser);
      tabs.add(tab);
      try {
        greet(tab, now);
        // The line broke or too much waits on it. One that could not be cut is refused, so that
        // its owner ends it.
        if (tab.over) return tab.failed ? null : page;
        if (full) leave(tab, "tabs");
        else if (!now.signedIn) waitLocked(tab);
        else {
          const session = sessionOf(browser, now.expires);
          if (session) enter(tab, session);
          else endQuietly(browser, "busy");
        }
      } catch {
        forget(tab);
        // Begun for this page, so nobody else has it.
        if (sessions.has(browser) && sessions.get(browser) !== before) endQuietly(browser, "expired");
        return null;
      }
      // The same for a goodbye that was not told.
      if (tab.failed) return null;
      state.noteUse(browser, { connected: true, used: now.signedIn });
      return page;
    },

    // Before the state stops, because it tells nobody. Every page hears "shutdown".
    async stop() {
      if (!stopped) {
        stopped = true;
        // A line that was taken away has no more time than the others from now on.
        for (const tab of tabs) if (tab.over) {
          timers.clear(tab.timer);
          cutAfter(tab, goodbyeMs);
        }
        for (const browser of new Set([...sessions.keys(), ...[...tabs].map(tab => tab.browser)])) {
          endQuietly(browser, "shutdown");
        }
      }
      await state.stop();
    }
  };
}
