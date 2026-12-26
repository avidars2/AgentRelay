import type { Intent, Outcome, WorkspaceSource } from "../contracts";
import { clock } from "./format";
import { plainText, readableOutcome } from "./plain-text";
import type { Touched } from "./proof";

export type Notice = {
  id: string; tone: "ok" | "danger" | "unknown"; title: string; text: string;
  // Present when no answer arrived. Retry reuses the same operation.
  intent?: Intent;
  // How often it was tried again without a settled answer, and the same in words.
  tries?: number;
  again?: string;
};
export type Settled = Exclude<Outcome, { status: "unknown" }>;
type State = { readonly notices: Notice[]; readonly settled: [string, Settled][]; readonly busy: number;
  // The operations whose answer is awaited now.
  readonly awaited: string[] };

const settledKept = 50;
export const noAnswer = "No answer. It may have happened.";
// After a sign-out or another view. What was said about it before can name something that the view of now hides.
export const fromBefore = "You sent this before the page was interrupted. What came of it is not known here.";

// What the operator sent and what came of it. It is held outside the components, because an answer
// can come after the view is gone, and only the same operation can be retried safely.
export type Actions = ReturnType<typeof createActions>;
export function createActions() {
  let state: State = { notices: [], settled: [], busy: 0, awaited: [] };
  // Late answers from before a reset belong to a workspace that is gone.
  let generation = 0;
  // How often the operator was signed out since.
  let signedOut = 0;
  const watchers = new Set<() => void>();
  const change = (next: Partial<State>) => {
    state = { ...state, ...next };
    for (const call of [...watchers]) call();
  };
  const readable = (answer: Touched): Touched => answer.status === "untouched"
    ? { ...answer, message: plainText(answer.message) } : readableOutcome(answer);
  // now: the time of the workspace when the answer comes. confirmed runs before anyone sees it.
  // ask runs in this turn, because it can open the prompt of the device.
  async function run<Answer extends Touched>(ask: () => Promise<Answer>, intent: Intent, now: () => number, confirmed: () => void): Promise<Answer | Outcome> {
    const started = generation, before = signedOut, { operationId } = intent;
    // One of them only: the same action can be on its way twice.
    const over = () => ({ busy: state.busy - 1, awaited: state.awaited.filter((id, index, all) => id !== operationId || index !== all.indexOf(id)) });
    change({ busy: state.busy + 1, awaited: [...state.awaited, operationId] });
    let outcome: Touched;
    try {
      outcome = readable(await ask());
    } catch {
      outcome = { status: "unknown", message: "The service did not answer." };
    }
    // Nothing was sent. What an earlier attempt left open stays as it is.
    if (outcome.status === "untouched" || started !== generation) {
      change(over());
      return outcome as Answer;
    }
    if (outcome.status === "confirmed") confirmed();
    const notice: Notice = outcome.status === "confirmed"
      ? { id: intent.operationId, tone: "ok", title: "Confirmed", text: outcome.summary }
      : outcome.status === "denied"
        ? { id: intent.operationId, tone: "danger", title: "Not done", text: outcome.message }
        : { id: intent.operationId, tone: "unknown", title: noAnswer, text: before === signedOut ? outcome.message : fromBefore, intent };
    const all = state.notices;
    const earlier = all.find(item => item.id === notice.id);
    const tries = (earlier?.tries ?? 0) + 1;
    // The same words again would tell nobody that anything happened. What the
    // service says stays: it can know that the action was done, or what to check.
    const again = `Tried again${tries > 1 ? ` ${tries} times, last` : ""} at ${clock(now())}.`;
    const next = earlier?.intent && notice.intent
      ? { ...notice, tries, again, text: `${again} ${notice.text.trim() || "Still no answer."}` } : notice;
    change({
      ...over(),
      // Never drop an unresolved one. It holds the only safe way to retry.
      // The answer to a retry has the same operation and takes the place of its notice.
      notices: [...earlier ? [] : [next], ...all.flatMap(item => item === earlier ? [next] : item.tone === "ok" ? [] : [item])]
        .filter((item, index) => index < 5 || item.intent || item === next),
      ...(outcome.status === "unknown" ? {} : {
        settled: [[intent.operationId, outcome] as [string, Settled],
          ...state.settled.filter(([id]) => id !== intent.operationId)].slice(0, settledKept)
      })
    });
    return outcome;
  }
  return {
    state: () => state,
    subscribe(call: () => void) {
      watchers.add(call);
      return () => { watchers.delete(call); };
    },
    send: (source: Pick<WorkspaceSource, "submit">, intent: Intent, now: () => number, confirmed: () => void): Promise<Outcome> =>
      run(() => source.submit(intent), intent, now, confirmed),
    // With a proof. touch is that of the request for this very action.
    prove: (touch: () => Promise<Touched>, intent: Intent, now: () => number, confirmed: () => void): Promise<Touched> =>
      run(touch, intent, now, confirmed),
    tell: (title: string, text: string) =>
      change({ notices: [{ id: crypto.randomUUID(), tone: "danger", title, text }, ...state.notices] }),
    dismiss: (id: string) => change({ notices: state.notices.filter(item => item.id !== id) }),
    clear() {
      generation++;
      change({ notices: [], settled: [] });
    },
    // The operator is signed out. Only what has no answer stays, for a retry after the next sign-in.
    keepUnresolved() {
      signedOut++;
      change({ notices: state.notices.filter(item => item.intent).map(item => ({ ...item, text: fromBefore })), settled: [] });
    },
    // Also while the answer is still awaited.
    unresolved: () => state.busy > 0 || state.notices.some(item => item.intent)
  };
}
