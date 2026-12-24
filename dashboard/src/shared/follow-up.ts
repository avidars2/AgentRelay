// Actions that belong to a confirmed one and follow it, such as the limits of a
// new session. Each is an action of its own, with the checks and the history that
// it always has.
import { useMemo } from "react";
import type { IntentBody, WorkspaceView } from "../contracts";
import { useWorkspace } from "./workspace";

export type FollowUp = {
  // For a sentence: "The limit from builder to reviewer was not added."
  undone: string;
  // Said when no answer came: what may have happened, and where to look.
  unsure: string;
  // Built from the newest view. A text says why it is not sent any more, and null
  // that nothing is left to do.
  body(view: WorkspaceView): IntentBody | string | null;
};
export type After = {
  // version: that of the view which shows the confirmed action. Returns what was not done, in sentences.
  run(seen: WorkspaceView, version: number): Promise<string[]>;
  // Said while they are sent, because closing does not stop them.
  pending: string;
  // Said when no answer to the first one came, because then none of them is tried.
  lost: string;
};

// The page learns the new version of the rules from the service, a moment after
// the answer. Without it the next action would be refused as out of date.
const patience = 3_000, look = 25;

// Sends them one after the other. Each uses the newest rules, so a change that
// another window made in this short time passes without a word. What is sent was
// listed before the operator confirmed, and body() looks again at what it is about.
// stop: each one builds on the one before, so after the first that is not confirmed
// none is sent any more.
export function useFollowUps() {
  const { latest, submit } = useWorkspace();
  return useMemo(() => async (steps: FollowUp[], version: number, { stop = false } = {}) => {
    const left: string[] = [];
    let reached = version;
    for (const { undone, unsure, body } of steps) {
      if (stop && left.length) {
        if (body(latest()) !== null) left.push(`${undone} It was not tried.`);
        continue;
      }
      for (let waited = 0; latest().version < reached && waited < patience; waited += look) {
        await new Promise(done => setTimeout(done, look));
      }
      const next = body(latest());
      if (next === null) continue;
      if (typeof next === "string") {
        left.push(`${undone} ${next}`);
        continue;
      }
      const outcome = await submit(next);
      if (outcome.status === "confirmed") reached = outcome.version;
      else left.push(outcome.status === "denied" ? `${undone} ${outcome.message}` : unsure);
    }
    return left;
  }, [latest, submit]);
}
