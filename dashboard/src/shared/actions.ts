import type { Intent, Outcome, WorkspaceSource } from "../contracts";
import { clock } from "./format";
import { readableOutcome } from "./plain-text";

export type Notice = {
  id: string; tone: "ok" | "danger" | "unknown"; title: string; text: string;
  // Present when no answer arrived. Retry reuses the same operation.
  intent?: Intent;
  // How often it was tried again without a settled answer, and the same in words.
  tries?: number;
  again?: string;
};
export type Settled = Exclude<Outcome, { status: "unknown" }>;
type State = { readonly notices: Notice[]; readonly settled: [string, Settled][]; readonly busy: number };

const settledKept = 50;
export const noAnswer = "No answer. It may have happened.";

// What the operator sent and what came of it. It is held outside the components, because an answer
// can come after the view is gone, and only the same operation can be retried safely.
export type Actions = ReturnType<typeof createActions>;
export function createActions() {
  let state: State = { notices: [], settled: [], busy: 0 };
  // Late answers from before a reset belong to a workspace that is gone.
  let generation = 0;
  const watchers = new Set<() => void>();
  const change = (next: Partial<State>) => {
    state = { ...state, ...next };
    for (const call of [...watchers]) call();
  };
  return {
    state: () => state,
    subscribe(call: () => void) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    // now: the time of the workspace when the answer comes. confirmed runs before anyone sees it.
    async send(source: WorkspaceSource, intent: Intent, now: () => number, confirmed: () => void): Promise<Outcome> {
      const started = generation;
      change({ busy: state.busy + 1 });
      let outcome: Outcome;
      try {
        outcome = readableOutcome(await source.submit(intent));
      } catch {
        outcome = { status: "unknown", message: "The service did not answer." };
      }
      if (started !== generation) {
        change({ busy: state.busy - 1 });
        return outcome;
      }
      if (outcome.status === "confirmed") confirmed();
      const notice: Notice = outcome.status === "confirmed"
        ? { id: intent.operationId, tone: "ok", title: "Confirmed", text: outcome.summary }
        : outcome.status === "denied"
          ? { id: intent.operationId, tone: "danger", title: "Not done", text: outcome.message }
          : { id: intent.operationId, tone: "unknown", title: noAnswer, text: outcome.message, intent };
      const all = state.notices;
      const before = all.find(item => item.id === notice.id);
      const tries = (before?.tries ?? 0) + 1;
      // The same words again would tell nobody that anything happened. What the
      // service says stays: it can know that the action was done, or what to check.
      const again = `Tried again${tries > 1 ? ` ${tries} times, last` : ""} at ${clock(now())}.`;
      const next = before?.intent && notice.intent
        ? { ...notice, tries, again, text: `${again} ${notice.text.trim() || "Still no answer."}` } : notice;
      change({
        busy: state.busy - 1,
        // Never drop an unresolved one. It holds the only safe way to retry.
        // The answer to a retry has the same operation and takes the place of its notice.
        notices: [...before ? [] : [next], ...all.flatMap(item => item === before ? [next] : item.tone === "ok" ? [] : [item])]
          .filter((item, index) => index < 5 || item.intent || item === next),
        ...(outcome.status === "unknown" ? {} : {
          settled: [[intent.operationId, outcome] as [string, Settled],
            ...state.settled.filter(([id]) => id !== intent.operationId)].slice(0, settledKept)
        })
      });
      return outcome;
    },
    tell: (title: string, text: string) =>
      change({ notices: [{ id: crypto.randomUUID(), tone: "danger", title, text }, ...state.notices] }),
    dismiss: (id: string) => change({ notices: state.notices.filter(item => item.id !== id) }),
    clear() {
      generation++;
      change({ notices: [], settled: [] });
    },
    // The operator is signed out. Only what has no answer stays, for a retry after the next sign-in.
    keepUnresolved: () => change({ notices: state.notices.filter(item => item.intent), settled: [] }),
    // Also while the answer is still awaited.
    unresolved: () => state.busy > 0 || state.notices.some(item => item.intent)
  };
}
