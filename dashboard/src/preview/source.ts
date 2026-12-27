import type { Connection, HistoryPage, HistoryQuery, Intent, Outcome, Scenario, WorkspaceView } from "../contracts";
import { seed } from "../fixtures";
import { fillCopies, readWaiting, spendTotal, spendWakes, textBetween, writeToOperator } from "./chats";
import { apply, changeTarget, namesVersion, step } from "./engine";
import { page } from "./history";
import { leaveList } from "./messages";
import { comeBack, presentOtherKey, setConnected } from "./people";
import { changeReceived, folderEvents, reachLimit } from "./received";
import { filesOf, endTransfer, recordPage } from "./transfers";
import type { PreviewSource, State } from "./types";

// Real waiting time only makes the simulated answers visible. The view clock
// moves by fixed steps, so the same actions always give the same view.
export const delays = { message: 600, work: 2_500 } as const;
const offline: Connection = { state: "offline", reason: "The workspace service is stopped. This view may be old." };
const noAnswer = "Check what the current view shows, then retry this same action.";

export function previewSource(first: Scenario): PreviewSource {
  let scenario = first;
  let state = seed(first);
  let online = true;
  let failure: Parameters<PreviewSource["failNext"]>[0] = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const views = new Set<(view: WorkspaceView) => void>();
  const connections = new Set<(connection: Connection) => void>();
  // The last view that reached the browser stays visible while offline.
  let shown = structuredClone(state.view);

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    const next = online ? step(state) : null;
    if (next) timer = setTimeout(() => commit(next.state), delays[next.kind]);
  }
  function show() {
    if (!online) return;
    shown = structuredClone(state.view);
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
    leaveList(next);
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
    const wasOffline = !online;
    online = true;
    if (wasOffline) connection({ state: "online" });
    show();
  }

  return {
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
    endTransfer: (machineId, id, arrives) => happen(next => endTransfer(next, machineId, id, arrives)),
    changeReceived: event => happen(next => changeReceived(next, event)),
    receivedEvents: folderEvents,
    reachLimit: where => happen(next => reachLimit(next, where)),
    failNext(next) { failure = next; },
    get failure() { return failure; },
    setService(next) {
      if (next === online) return;
      online = next;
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
      if (!online) return { status: "unknown", message: `The workspace service did not answer. ${noAnswer}` };
      // A conflict needs an action whose version is still to be checked.
      const waits = failure === "version_conflict" &&
        (!namesVersion(intent) || Object.hasOwn(state.receipts, intent.operationId));
      const planned = waits ? null : failure;
      if (!waits) failure = null;
      const current = planned === "version_conflict" ? changeTarget(state, intent) : state;
      const { state: next, outcome } = apply(current, intent);
      commit(next);
      return planned === "lost_reply" ? { status: "unknown", message: `The answer was lost. ${noAnswer}` } : outcome;
    },
    async history(query: HistoryQuery): Promise<HistoryPage> {
      if (!online) throw Error("The workspace service is stopped. History is not available.");
      return page(state.history, query);
    },
    async transferRecord(query) {
      if (!online) throw Error("The workspace service is stopped. The record is not available.");
      return structuredClone(recordPage(state, query));
    },
    async transferFiles(query) {
      if (!online) throw Error("The workspace service is stopped. The record is not available.");
      return structuredClone(filesOf(state, query));
    },
    close() {
      clearTimeout(timer);
      views.clear();
      connections.clear();
    }
  };
}
