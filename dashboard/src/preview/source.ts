import type { Connection, HistoryPage, HistoryQuery, Intent, Outcome, Scenario, WorkspaceView } from "../contracts";
import { seed } from "../fixtures";
import { fillCopies, readWaiting, spendTotal, spendWakes, textBetween, writeToOperator } from "./chats";
import { apply, changeTarget, namesVersion, step } from "./engine";
import { page } from "./history";
import { isOvertaken, mayFromAfar } from "../shared/from-afar";
import type { Prepared, Prover, ProvingSource, Touched } from "../shared/proof";
import { changedMeanwhile, remoteProofNeeded } from "../shared/remote-role";
import { plainSent, stricterSent } from "../shared/remote-view";
import { comeBack, presentOtherKey, setConnected } from "./people";
import { remoteDouble } from "./remote";
import type { PreviewSource, RemoteShow, State } from "./types";

// Real waiting time only makes the simulated answers visible. The view clock
// moves by fixed steps, so the same actions always give the same view.
export const delays = { message: 600, work: 2_500 } as const;
// As long as a request of the service.
const proofMs = 120_000;
const offline: Connection = { state: "offline", reason: "The workspace service is stopped. This view may be old." };
const noAnswer = "Check what the current view shows, then retry this same action.";

export function previewSource(first: Scenario, remoteAtFirst: RemoteShow | null = null): PreviewSource & ProvingSource {
  let scenario = first;
  let state = seed(first);
  let online = true;
  let failure: Parameters<PreviewSource["failNext"]>[0] = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const double = remoteDouble(() => online);
  const views = new Set<(view: WorkspaceView) => void>();
  const connections = new Set<(connection: Connection) => void>();
  // The last view that reached the browser stays visible while offline.
  let remote = remoteAtFirst;
  // What the service sends to a remote browser. The choice at the machine can only make it stricter here.
  const isStricter = () => remote === "stricter" || !!state.view.remoteView?.stricter;
  const sent = () => isStricter() ? stricterSent : plainSent;
  const copyOf = (view: WorkspaceView) => structuredClone(remote === null ? view
    : sent().view({ ...view, remoteView: { ...view.remoteView, stricter: isStricter() } }));
  let shown = copyOf(state.view);

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    const next = online ? step(state) : null;
    if (next) timer = setTimeout(() => commit(next.state), delays[next.kind]);
  }
  function show() {
    if (!online) return;
    shown = copyOf(state.view);
    for (const call of [...views]) call(structuredClone(shown));
  }
  function commit(next: State) {
    if (next === state) return;
    state = next;
    // Schedule first. A listener may reset, and that must win.
    schedule();
    show();
  }
  // Something that nobody in this workspace asked for.
  function happen(change: (draft: State) => void) {
    const next = structuredClone(state);
    change(next);
    if (next.view.version !== state.view.version) commit(next);
  }
  function connection(next: Connection) {
    for (const call of [...connections]) call(next);
  }
  function load(next: Scenario) {
    clearTimeout(timer);
    timer = undefined;
    scenario = next;
    state = seed(next);
    failure = null;
    double.reset();
    const wasOffline = !online;
    online = true;
    if (wasOffline) connection({ state: "online" });
    show();
  }

  const lostService = (): Outcome => ({ status: "unknown", message: `The workspace service did not answer. ${noAnswer}` });
  // What the service says to an action from afar before anything else, or null.
  function refusal(intent: Intent, proven: boolean): Outcome | null {
    const { operationId: _, expectedVersion: __, ...body } = intent;
    const view = copyOf(state.view), rule = mayFromAfar({ available: true }, body, view, view.now);
    const message = !rule.available ? `${rule.reason} This attempt did nothing.` : rule.proof && !proven ? remoteProofNeeded : null;
    return message === null ? null : { status: "denied", code: "forbidden", message };
  }
  function act(intent: Intent, afar: boolean): Outcome {
    // A conflict needs an action whose version is still to be checked.
    const waits = failure === "version_conflict" &&
      (!namesVersion(intent) || Object.hasOwn(state.receipts, intent.operationId));
    const planned = waits ? null : failure;
    if (!waits) failure = null;
    const current = planned === "version_conflict" ? changeTarget(state, intent) : state;
    const { state: next, outcome } = apply(current, intent, afar);
    commit(next);
    return planned === "lost_reply" ? { status: "unknown", message: `The answer was lost. ${noAnswer}` } : afar ? sent().answer(outcome) : outcome;
  }
  // Stands in for the sign-in part. It keeps one request, as the service does, and every touch holds.
  let request: object | null = null;
  const proof: Prover = {
    method: () => "passkey",
    async prepare(intent) {
      request = null;
      if (!online) return { refused: "Not connected to the workspace service." };
      const seen = copyOf(state.view), refused = refusal(intent, true);
      if (refused && refused.status !== "confirmed") return { refused: refused.message };
      // A receipt is not asked here, as in the service.
      if (isOvertaken(intent, seen, seen)) return { refused: changedMeanwhile };
      const mine = request = {}, asked = structuredClone(intent), until = performance.now() + proofMs;
      const stands = () => request === mine && online && performance.now() < until;
      let ended = false;
      return {
        method: "passkey", forMs: proofMs, stands,
        async touch(): Promise<Touched> {
          if (!stands()) return { status: "untouched", message: "The connection was lost. Please touch once more." };
          request = null;
          await null;
          if (ended) return { status: "untouched", message: "The prompt was closed." };
          if (!online) return lostService();
          if (isOvertaken(asked, seen, copyOf(state.view))) return { status: "denied", code: "forbidden", message: changedMeanwhile };
          return refusal(asked, true) ?? act(asked, true);
        },
        drop() {
          ended = true;
          if (request === mine) request = null;
        }
      } satisfies Prepared;
    }
  };

  return {
    proof,
    get scenario() { return scenario; },
    load,
    reset: () => load(scenario),
    setMachineConnected: (machineId, connected) => happen(next => setConnected(next, machineId, connected)),
    presentOtherKey: machineId => happen(next => presentOtherKey(next, machineId)),
    textBetween: (from, to) => happen(next => textBetween(next, from, to)),
    spendWakes: agentId => happen(next => spendWakes(next, agentId)),
    spendTotal: () => happen(spendTotal),
    readWaiting: agentId => happen(next => readWaiting(next, agentId)),
    writeToOperator: agentId => happen(next => writeToOperator(next, agentId)),
    comeBack: agentId => happen(next => comeBack(next, agentId)),
    fillCopies: agentId => happen(next => fillCopies(next, agentId)),
    failNext(next) { failure = next; },
    get remote() { return remote; },
    setRemote(next) { remote = next; show(); },
    get failure() { return failure; },
    remoteAccess: double.send,
    remoteSituations: double.situations,
    setService(next) {
      if (next === online) return;
      online = next;
      // A request belongs to one connection.
      request = null;
      connection(online ? { state: "online" } : offline);
      schedule();
      show();
    },
    snapshot: async () => structuredClone(shown),
    subscribe(call) {
      views.add(call);
      return () => { views.delete(call); };
    },
    watchConnection(call) {
      connections.add(call);
      call(online ? { state: "online" } : offline);
      return () => { connections.delete(call); };
    },
    async submit(intent: Intent): Promise<Outcome> {
      if (!online) return lostService();
      const afar = remote !== null;
      return (afar ? refusal(intent, false) : null) ?? act(intent, afar);
    },
    async history(query: HistoryQuery): Promise<HistoryPage> {
      if (!online) throw Error("The workspace service is stopped. History is not available.");
      if (remote === null) return page(state.history, query);
      if (query.search && !sent().search) throw Error("A remote browser cannot search the history in the stricter view.");
      return sent().page(page(state.history, query));
    },
    close() {
      clearTimeout(timer);
      views.clear();
      connections.clear();
    }
  };
}
