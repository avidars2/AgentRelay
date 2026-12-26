// "Revoke all" from a remote page: the one request, kept until the service has answered it over the sealed
// channel, and sent again on each new connection for ten minutes, but only while this browser is signed in. A connection that breaks and a time that
// runs out say nothing about it. The other side is revoke.ts of the service.
import type { RevokeState, UnansweredRevoke } from "../../shared/remote-page.js";
import type { ByeReason, Clocks, Timers } from "../contracts/ends.js";
import type { AccountFrame, AccountLine } from "./source.js";

export const revokeTiming = {
  // The service answers after 8 seconds at the latest.
  answerMs: 10_000,
  // How long the page sends it by itself.
  keepMs: 600_000,
  // Until the next try when the connection took no text just now.
  retryMs: 2_000,
  // After so long a text that never left is not waited for. The source has taken it back by then.
  unsentMs: 20_000,
  // One from before a sign-in waits so long for the first view of that connection, and then for another connection.
  viewMs: 8_000,
  // The clocks are looked at so often. A computer can sleep and wake without any event here.
  lookMs: 5_000
} as const;
// In the storage of this address and not of the tab, because a phone closes tabs by itself.
export const revokePlace = "agentrelay.revoke";

export type RevokeOutside = {
  clocks: Clocks; timers: Timers;
  onWake(call: () => void): () => void;
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem">;
  random(bytes: Uint8Array<ArrayBuffer>): Uint8Array;
};
// Nothing in it is a secret. request only names this request, the workspace stands in the page for everybody,
// and whoever has all of it still needs the key of an added browser to say it to the service.
type Kept = { request: string; epoch: number; freeze: boolean; asked: number; workspace: string };
type Moment = readonly [wall: number, steady: number];

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const hexOf = (data: Uint8Array) => Array.from(data, byte => byte.toString(16).padStart(2, "0")).join("");
// It ends the connection. No content is named.
const wrong = (): never => { throw Error("The service sent something that this page does not understand"); };

function readKept(text: string | null): Kept | null {
  try {
    const { request, epoch, freeze, asked, workspace, ...rest } = JSON.parse(text!) as Record<keyof Kept, unknown>;
    return typeof request === "string" && /^[a-f0-9]{32}$/.test(request) && isCount(epoch) && typeof freeze === "boolean" && isCount(asked) &&
      typeof workspace === "string" && Object.keys(rest).length === 0 ? { request, epoch, freeze, asked, workspace } : null;
  } catch { return null; }
}

// epoch: the last one that the service told this page. renew: ends this connection and makes another one.
export function openRevoke(epoch: () => number | null, renew: () => void, { clocks, timers, onWake, storage, random }: RevokeOutside) {
  const watchers = new Set<() => void>();
  let workspace: string | null = null;
  let kept: Kept | null = null;
  // When this page began to count the time of kept, and what had passed before it was loaded.
  let from: { at: Moment; before: number } | null = null;
  // An answer was due and did not come, or there was no connection.
  let late = false;
  let left = false, stored = false;
  // The open connection, once it has told its account, and what was said on it without an answer.
  let line: AccountLine | null = null;
  // It says that this browser is signed in. Without that nothing is sent.
  let signedIn = false;
  // One from before a sign-in on this connection. The tries of that sign-in count among the texts before the
  // first view, and one too many would end the connection. So it waits for that view.
  let held: string | null = null;
  // Since when. Null once another connection was asked for.
  let heldAt: Moment | null = null;
  // The source has a connection, also before it has told its account.
  let connected = false;
  const said = new Map<string, { freeze: boolean; at: Moment; text: NonNullable<ReturnType<AccountLine["say"]>> }>();
  let result: Extract<RevokeState, { step: "over" | "done" | "old" }> | null = null;
  // One that a goodbye has ended before its answer.
  let unanswered: UnansweredRevoke | null = null;
  let timer: unknown, closed = false;

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // The larger of both clocks, and one without a number has gone too far.
  function since(then: Moment) {
    const passed = Math.max(0, clocks.wall() - then[0], clocks.steady() - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }
  const age = () => from!.before + since(from!.at);

  function save(next: Kept) {
    const text = JSON.stringify(next);
    try {
      storage().setItem(revokePlace, text);
      return storage().getItem(revokePlace) === text;
    } catch { return false; }
  }
  function drop() {
    const was = kept;
    kept = null;
    // Another tab can have put its own there since.
    if (was) try {
      if (readKept(storage().getItem(revokePlace))?.request === was.request) storage().removeItem(revokePlace);
    } catch { /* it was not stored */ }
  }

  // Once on each connection. The service does the same request only once, however often it hears it.
  function send() {
    if (!kept || !line || !signedIn || held === kept.request) return;
    const { request, epoch, freeze } = kept, before = said.get(request);
    if (before && (before.text.number !== null || since(before.at) < revokeTiming.unsentMs)) return;
    const text = line.say(JSON.stringify({ type: "revoke_all", request, epoch, freeze }));
    if (!text) return;
    said.set(request, { freeze, at: now(), text });
    left = true;
  }
  // Whatever is due now, then what a screen reads, then the next look.
  function look() {
    timers.clear(timer);
    if (closed) return;
    if (kept && age() >= revokeTiming.keepMs) {
      result = { step: "over", freeze: kept.freeze, asked: kept.asked };
      drop();
    }
    send();
    if (kept && (!said.has(kept.request) || age() >= revokeTiming.answerMs)) late = true;
    for (const call of [...watchers]) try { call(); } catch { /* its own trouble */ }
    if (!kept) return;
    // On a connection that begins signed in it goes at once.
    if (held === kept.request && heldAt && since(heldAt) >= revokeTiming.viewMs) {
      heldAt = null;
      // Not in this turn, because an account of the service can have led here.
      queueMicrotask(renew);
    }
    const waits: number[] = [revokeTiming.lookMs, revokeTiming.keepMs - age()];
    if (!late) waits.push(revokeTiming.answerMs - age());
    if (held === kept.request && heldAt) waits.push(revokeTiming.viewMs - since(heldAt));
    if (line && signedIn && held !== kept.request && !said.has(kept.request)) waits.push(revokeTiming.retryMs);
    timer = timers.set(look, Math.max(1, Math.ceil(Math.min(...waits))));
  }
  const awake = onWake(look);

  return {
    state(): RevokeState | null {
      return result ?? (kept && { step: late ? "unconfirmed" : "sent", freeze: kept.freeze, until: kept.asked + revokeTiming.keepMs, left, kept: stored, connected });
    },
    // For the screen of a goodbye that is no answer.
    open(): UnansweredRevoke | null {
      return unanswered ?? (kept ? { freeze: kept.freeze, until: kept.asked + revokeTiming.keepMs }
        : result?.step === "over" ? { freeze: result.freeze, until: null } : null);
    },
    watch(call: () => void) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },

    // This browser has been added to this workspace. A request for another one is never sent here.
    start(of: string) {
      if (workspace !== null || closed) return;
      workspace = of;
      try {
        const text = storage().getItem(revokePlace), found = readKept(text), passed = found && clocks.wall() - found.asked;
        // One whose ten minutes are over goes in look(), before anything is sent.
        if (found?.workspace === of && passed! >= 0) {
          kept = found;
          from = { at: now(), before: passed! };
          late = left = stored = true;
        } else if (text !== null) {
          storage().removeItem(revokePlace);
          // A clock was set back, so nobody knows how old it is. It is not sent, but he never heard what became of it.
          if (found?.workspace === of) result = { step: "over", freeze: found.freeze, asked: found.asked };
        }
      } catch { /* a browser without a storage has kept none */ }
      look();
    },
    // Whether ask() can take a request now.
    ready: () => !closed && !kept && workspace !== null && epoch() !== null,
    ask(freeze: boolean) {
      const at = epoch();
      if (closed || kept || workspace === null || at === null) return false;
      result = unanswered = null;
      late = left = false;
      kept = { request: hexOf(random(new Uint8Array(16))), epoch: at, freeze, asked: clocks.wall(), workspace };
      from = { at: now(), before: 0 };
      // First, so that it is there when the page is closed in the next moment.
      stored = save(kept);
      look();
      return true;
    },
    forget() {
      drop();
      look();
    },
    leave() {
      result = unanswered = null;
      look();
    },

    // After each account of the service.
    account(next: AccountLine, isIn: boolean) {
      const same = line !== null && hexOf(line.hash) === hexOf(next.hash);
      if (!same) said.clear();
      if (!same) held = heldAt = null;
      else if (isIn && !signedIn && kept) {
        held = kept.request;
        heldAt = now();
      }
      line = next;
      signedIn = isIn;
      connected = true;
      // This browser is in again, so what ended is over.
      if (result?.step === "done") result = null;
      unanswered = null;
      look();
    },
    // Throws for everything that is no first answer to what was said on this connection. True: access has ended.
    frame(frame: AccountFrame, on: AccountLine): boolean {
      const { type, request, ...rest } = frame;
      const asked = typeof request === "string" && line && hexOf(line.hash) === hexOf(on.hash) ? said.get(request) : undefined;
      if (!asked) return wrong();
      if (type === "revoke_old") {
        if (Object.keys(rest).length) return wrong();
        said.delete(request as string);
        // The one that he took away since needs no word.
        if (kept?.request === request || result?.step === "over") {
          drop();
          result = { step: "old", freeze: asked.freeze };
        }
        look();
        return false;
      }
      const { saved, frozen, ...more } = rest;
      if (type !== "revoke_result" || Object.keys(more).length || typeof saved !== "boolean" || (asked.freeze ? typeof frozen !== "boolean" : frozen !== null)) return wrong();
      said.delete(request as string);
      // Of two requests on one connection the service hears only the first. The freeze of the second was not done.
      result = { step: "done", saved, frozen: frozen === null && kept?.freeze ? false : frozen as boolean | null };
      drop();
      look();
      return true;
    },
    // A sealed goodbye. These two end access for every browser and raise the epoch, so nothing is left to send.
    goodbye(reason: ByeReason) {
      line = null;
      connected = false;
      said.clear();
      const was = kept ?? (result?.step === "over" ? result : null);
      if (was && (reason === "revoked" || reason === "locked")) {
        unanswered = { freeze: was.freeze, until: null };
        result = null;
        drop();
      }
      look();
    },
    // The view of this connection is there.
    viewed() {
      if (held === null) return;
      held = heldAt = null;
      look();
    },
    // Every report of the source. false: the connection is over, whatever was said before.
    connection(up: boolean) {
      if (up === connected && (up || !line)) return;
      connected = up;
      if (up) return look();
      line = null;
      said.clear();
      look();
    },
    close() {
      closed = true;
      timers.clear(timer);
      awake();
      watchers.clear();
    }
  };
}
export type Revoke = ReturnType<typeof openRevoke>;
