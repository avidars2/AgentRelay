// #35. One cached workspace view for every tab. A hit runs no SQL. Every
// rebuild that shows a change raises the version and sends one delta.
import { runs } from "../../../dashboard/src/shared/session-end.js";
import type { TaskService } from "../../task-service.js";
import type { Agent, Client, AgentKind, Claims, Machine, PastName, WorkspaceView } from "../../../dashboard/src/contracts.js";
import type {
  ActionProvider, DeviceProvider, MessageProvider, StateProvider
} from "../../../dashboard/src/live/contracts/service.js";
import type { Report, Waking } from "../wake/index.js";
import { diff, limits } from "../../../dashboard/src/live/contracts/wire.js";
import { fit, named, viewBytes } from "./fit.js";
import { createHistory, type EntrySource } from "./history.js";
import { approval, people, taskView, type Connected, type SessionFacts } from "./view.js";

export type { EntrySource } from "./history.js";
export { approvalId, type Connected, type SessionFacts } from "./view.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
// The service can stop while a deadline is still ahead.
const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: handle => clearTimeout(handle as NodeJS.Timeout)
};
// Longer waits overflow a timer. It then fires early and is set again.
const longestWait = 2_147_483_647;
// A rebuild that failed is tried again, each time after twice the wait.
const firstRetry = 1_000, longestRetry = 60_000;

export type StateOptions = {
  workspace: { id: string; name: string };
  runsFrom?: WorkspaceView["runsFrom"];
  tasks: Pick<TaskService, "overview" | "timeline">;
  devices: Pick<DeviceProvider, "list" | "onChange">;
  // count is every message kept. Without it only rows cut here are counted.
  messages: Pick<MessageProvider, "list" | "history" | "capability" | "onChange"> & { count?(): number;
    // How many texts wait, for each agent that any waits for, and since when.
    waitingTexts?(): { counts: ReadonlyMap<string, number>; fromOwn?: ReadonlyMap<string, number>; ending?: ReadonlyMap<string, number>; since: number[] };
    // How many texts of agents each agent did not take in time.
    lapsed?(): ReadonlyMap<string, number>;
    chains?(): NonNullable<WorkspaceView["chains"]>;
    textWait?(): Pick<NonNullable<WorkspaceView["textWait"]>, "hours" | "mostHours"> };
  // What connected clients say about themselves, by key, and the agents that
  // name the same chat for waking as another one.
  claims?(): ReadonlyMap<string, Claims>;
  sharedClaims?(): ReadonlySet<string>;
  // How each agent takes text, or null while that is not known, and whether the
  // machine of a chat has dropped it.
  kindOf?(agent: string): AgentKind | null;
  isUnlisted?(agent: string): boolean;
  clients: { list(): Connected[]; onChange(listener: () => void): () => void;
    // Since when a key has had no connection.
    awaySince?(fingerprint: string): number | null };
  capabilities: ActionProvider["capabilities"];
  // Other computers of the operator. See text/own.ts.
  own?: { machine(id: string): Machine["own"]; agent(id: string): Pick<Agent, "home" | "keptHere">;
    client(fingerprint: string, joined: string | undefined, remote: boolean): Pick<Client, "keptBefore" | "pausedBefore">; view(): NonNullable<WorkspaceView["own"]> };
  // How each agent is woken. report() is asked once for each rebuild.
  wakes?: { report(): (agent: string) => Report; waking(): Waking; hadWake?(): (agent: string, message: string) => boolean };
  // Approved folders, transfer questions, and what this computer takes from others. See transfer/.
  files?(): Pick<WorkspaceView, "approvedFolders" | "folderLook" | "transferQuestions" | "received" | "receives" | "transferLimit" | "transfers" | "recordVersion">;
  // In how many transfers that are not over each session takes part. It holds a chat on the list.
  holding?(): ReadonlyMap<string, number>;
  // The role prompts of now, and their bounds.
  rolePrompts?(): NonNullable<WorkspaceView["rolePrompts"]>;
  noEnd?(): NonNullable<WorkspaceView["noEnd"]>;
  // What the owner of working sessions knows about them. Asked once for each rebuild, with
  // every listed session. Without it names are labels and nobody is paused.
  // Pass it before the pause action is available, or the view would be wrong.
  sessionFacts?: (agentIds: readonly string[]) => ReadonlyMap<string, SessionFacts>;
  // More history besides tasks and messages, by a short name, at most three.
  history?: Record<string, EntrySource>;
  // The same clock as the task service, so both agree on what has expired.
  clock: () => number;
  timers?: Timers;
};

type Listener = Parameters<StateProvider["onDelta"]>[0];

// Every tab reads the same rows, so nobody may change them.
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  }
  return value;
}

// Exactly the fields of the contract. A device provider may know more.
const machine = ({ identityWarning: warning, ...row }: Machine): Machine => ({
  id: row.id, name: row.name, platform: row.platform, host: row.host, discovered: row.discovered, trust: row.trust,
  connected: row.connected, route: row.route, lastContact: row.lastContact, fingerprint: row.fingerprint,
  presentedFingerprint: row.presentedFingerprint,
  identityWarning: warning && { fingerprint: warning.fingerprint, attempts: warning.attempts, firstAt: warning.firstAt, lastAt: warning.lastAt }
});

export function createStateProvider(options: StateOptions): StateProvider {
  const { workspace, tasks, devices, messages, clients, capabilities, clock } = options;
  const timers = options.timers ?? systemTimers;
  const sessionFacts = options.sessionFacts ?? (() => new Map());
  const listeners = new Set<Listener>();
  let cached: WorkspaceView | null = null;
  // Set by a commit that nobody was listening to. The next reader rebuilds.
  let stale = false;
  // The next time that expiry or a timeout changes the view without a commit.
  let deadline: number | null = null;
  // Rebuilds that failed since the last one that worked.
  let failures = 0;
  let timer: unknown;
  let closed = false;

  const namesOf = (ids: string[], host?: string): PastName[] => !ids.length ? [] : [...sessionFacts(ids)].flatMap(([id, { name, machine }]) =>
    name === null ? [] : [{ id, name, ...host !== undefined && machine && machine !== host && { machine } }]);

  function build(now: number, version: number): WorkspaceView {
    const connected = clients.list(), transfers = options.holding?.(), files = options.files?.();
    const facts = tasks.overview(now, {
      open: limits.openTasks, closed: limits.closedTasks,
      connected: connected.map(link => link.fingerprint), ...transfers && { holding: [...transfers.keys()] }
    });
    deadline = facts.deadline;
    const rows = facts.tasks.map(taskView);
    const texts = messages.waitingTexts?.();
    const { agents, clients: waiting } = people(facts.sessions, rows, connected, now,
      agentId => structuredClone(messages.capability(agentId)), sessionFacts,
      { transfers, waiting: texts?.counts, fromOwn: texts?.fromOwn, ending: texts?.ending, lapsed: messages.lapsed?.(), claims: options.claims?.(), shared: options.sharedClaims?.(),
        wakes: options.wakes?.report(), kindOf: options.kindOf, isUnlisted: options.isUnlisted, awaySince: clients.awaySince, own: options.own?.agent, ownClient: options.own?.client });
    const builder = facts.sessions.find(grant => grant.role === "builder" && grant.primary && runs(grant.expires, now));
    const name = agents.find(agent => agent.id === builder?.session)?.name ?? null;
    const listed = messages.list(limits.messages);
    const shown = listed.slice(-limits.messages);
    // What a chat wrote and did keeps its name after it left the list.
    const known = new Set(agents.map(agent => agent.id));
    const gone = options.sessionFacts ? [...named({ tasks: rows, messages: shown, ...files })].filter(id => !known.has(id)) : [];
    const past = namesOf(gone, gone.length ? devices.list().find(row => row.host)?.id : undefined);
    const hadWake = options.wakes?.hadWake?.();
    const chains = messages.chains?.();
    const textWait = messages.textWait?.();
    const until = chains?.unattended?.until ?? null;
    if (until !== null) deadline = Math.min(deadline ?? until, until);
    return fit({
      id: workspace.id, name: workspace.name, version, policyVersion: facts.policy.version,
      mode: "live", now, frozen: facts.policy.frozen, machines: devices.list().map(row => ({ ...machine(row), ...options.own && !row.host && { own: options.own.machine(row.id) } })),
      clients: waiting, agents, tasks: rows,
      approvals: rows.flatMap((task, index) => approval(task, facts.tasks[index]!, name, agents, facts.routes) ?? []),
      messages: structuredClone(shown).map(message => message.writtenOn !== undefined && message.deliveries.some(({ agent, state }) =>
        state === "queued" && hadWake?.(agent, message.id)) ? { ...message, hadWake: true as const } : message),
      ...options.sessionFacts && { past },
      omitted: { tasks: facts.omitted, messages: (messages.count?.() ?? listed.length) - shown.length },
      routes: facts.routes, ...chains && { chains }, ...textWait && { textWait: { ...textWait, waitingSince: texts?.since ?? [] } }, ...options.wakes && { waking: options.wakes.waking() }, ...options.own && { own: options.own.view() },
      ...options.rolePrompts && { rolePrompts: options.rolePrompts() },
      ...files,
      ...options.noEnd && { noEnd: options.noEnd() },
      ...options.runsFrom && { runsFrom: { ...options.runsFrom } },
      capabilities: structuredClone(capabilities())
    }, viewBytes);
  }

  const isFresh = (now: number) => !!cached && !stale && (deadline === null || now < deadline);

  // Nobody waits for a timer or a provider signal. A rebuild that fails
  // there stays marked stale. The timer or the next reader tries again.
  const unattended = (run: () => void) => () => {
    try {
      run();
    } catch { /* refresh() left the view stale. */ }
  };

  function arm(now: number) {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    const wait = failures ? Math.min(longestRetry, firstRetry * 2 ** (failures - 1))
      : deadline === null ? null : Math.max(0, deadline - now);
    if (!listeners.size || wait === null) return;
    timer = timers.set(unattended(() => {
      timer = undefined;
      refresh(clock());
    }), Math.min(wait, longestWait));
  }

  function refresh(now: number) {
    const before = cached;
    // A rebuild that fails must not leave the old view looking current.
    stale = true;
    let after: WorkspaceView;
    try {
      after = build(now, (before?.version ?? 0) + 1);
    } catch (error) {
      failures++;
      arm(now);
      throw error;
    }
    failures = 0;
    stale = false;
    const delta = before && diff(before, after);
    const visible = !delta || Object.keys(delta.set).some(key => key !== "version") ||
      [delta.upsert, delta.remove, delta.order].some(part => Object.keys(part).length);
    if (visible) cached = freeze(after);
    arm(now);
    if (!delta || !visible) return;
    freeze(delta);
    for (const listener of [...listeners]) {
      // One failing tab must not hide a commit from the others or the caller.
      try {
        listener(delta, after);
      } catch { /* The listener owns its errors. */ }
    }
  }

  function invalidate() {
    if (closed) return;
    if (listeners.size) refresh(clock());
    else stale = true;
  }
  const sources = [devices, messages, clients].map(source => source.onChange(unattended(invalidate)));

  const read = createHistory(tasks, messages, options.history);
  return {
    snapshot() {
      const now = clock();
      if (!isFresh(now)) refresh(now);
      return { ...cached!, now };
    },
    history(query) {
      const page = read(query);
      const names = namesOf([...new Set(page.entries.flatMap(({ actor, deliveries }) => [actor, ...(deliveries ?? []).map(row => row.agent)]))]);
      return names.length ? { ...page, names } : page;
    },
    invalidate,
    onDelta(listener) {
      if (closed) return () => {};
      const now = clock();
      // Deltas continue from the last snapshot, also when a deadline passed
      // since. So the listener joins before the view catches up.
      listeners.add(listener);
      if (cached && !isFresh(now)) unattended(() => refresh(now))();
      else arm(now);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) arm(clock());
      };
    },
    close() {
      closed = true;
      listeners.clear();
      arm(clock());
      for (const stop of sources) stop();
    }
  };
}
