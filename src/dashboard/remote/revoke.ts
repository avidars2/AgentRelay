import type { Timers } from "../host/requests.js";
import type { BrowsersOptions } from "./browsers.js";
import type { RemoteParts } from "./guard.js";
import type { RemoteState } from "./state.js";

// "Revoke all" from a page of a signed-in browser. It needs no proof, and browsers.ts asks for the sign-in. What
// ends access is state.ts. This finds out what the page may be told, and freezes the work when
// the operator chose that. Of the work it has one function, which can only freeze.

// The page says "Not confirmed" ten seconds after it asked. The store alone may take that long.
export const answerMs = 8_000;
// For the answer and the goodbye to leave, before the link to the relay goes.
export const lastWordsMs = 2_000;

// request: 16 random bytes as hex, made once by the page and kept until it has an answer. epoch:
// the one that the page was told with its last greeting. freeze: whether to freeze all work too.
export type RevokeFrame = { type: "revoke_all"; request: string; epoch: number; freeze: boolean };
export type RevokeAnswer =
  // saved: access stays ended after a restart. False also when nobody knows that yet. frozen: all
  // work is frozen now. Null: it was not asked for.
  | { type: "revoke_result"; request: string; saved: boolean; frozen: boolean | null }
  // Access ended and was given back since the page asked. Nothing was done.
  | { type: "revoke_old"; request: string };

function read(frame: object): RevokeFrame | null {
  const { type, request, epoch, freeze, ...rest } = frame as Partial<Record<keyof RevokeFrame, unknown>>;
  return type === "revoke_all" && typeof request === "string" && /^[a-f0-9]{32}$/.test(request) &&
    Number.isSafeInteger(epoch) && (epoch as number) > 0 && typeof freeze === "boolean" && Object.keys(rest).length === 0
    ? { type, request, epoch: epoch as number, freeze } : null;
}

export function createRevoke({ state, freezeAll, timers, closeLink }: {
  state: Pick<RemoteState, "revoke" | "epoch" | "open">;
  freezeAll: RemoteParts["freezeAll"];
  timers: Timers;
  // The link to the relay may go now. Not called when access was given back by then.
  closeLink(): void;
}) {
  // Those that still wait for the store or for the freeze.
  const waiting = new Set<() => void>();
  const answers = new Set<Promise<void>>();
  let closing: unknown = null, stopped = false;

  function close() {
    if (stopped) return;
    timers.clear(closing);
    closing = timers.set(() => { if (!state.open) closeLink(); }, lastWordsMs);
  }

  // Throws for a frame that no page of ours sends. Then the line is cut and nothing was done.
  const revokeAll: BrowsersOptions["revokeAll"] = ({ browser, frame, say, loosen }) => {
    const asked = read(frame);
    if (!asked) throw Error("This is no request to revoke");
    const { request } = asked;
    // It was made before an end that is over. A higher epoch than ours comes from a database that
    // is older than the page, and that one is no reason to refuse an end.
    if (asked.epoch < state.epoch) return say({ type: "revoke_old", request } satisfies RevokeAnswer);
    // Before anything ends and in this turn, or the line would end with the others.
    const line = loosen();
    let giveUp = () => {};
    const late = new Promise<false>(go => { giveUp = () => { go(false); }; });
    waiting.add(giveUp);
    // From now, because a database that is busy holds up the next line.
    const timer = timers.set(giveUp, answerMs);
    const over = () => { waiting.delete(giveUp); timers.clear(timer); };
    let ended: ReturnType<RemoteState["revoke"]>;
    try { ended = state.revoke(); } catch (error) {
      over();
      throw error;
    }
    // The next turn. By now the deletion in the store has begun, so this delays nothing. What it
    // says is taken for "frozen" only when it is exactly that.
    const frozen = asked.freeze ? Promise.race([late, Promise.resolve().then(() => freezeAll(browser, request))
      .then(answer => answer.frozen === true).catch(() => false)]) : null;
    // One of the three places is enough. The store is only waited for when it is the last one.
    const saved = ended.permit || ended.database || Promise.race([late, ended.store.catch(() => false)]);
    const answer = Promise.all([saved, frozen]).then(([saved, frozen]) => {
      over();
      line.say({ type: "revoke_result", request, saved, frozen } satisfies RevokeAnswer);
      line.goodbye("revoked");
      close();
      answers.delete(answer);
    });
    answers.add(answer);
  };

  return {
    revokeAll,
    // Before the pages stop. Whoever waits is told what is known now. It resolves when all of them were
    // told, and only then the link may go.
    async stop() {
      stopped = true;
      timers.clear(closing);
      for (const giveUp of [...waiting]) giveUp();
      await Promise.all(answers);
    }
  };
}
