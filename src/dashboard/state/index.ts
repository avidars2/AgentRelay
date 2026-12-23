// #35. One cached workspace view for every tab. A hit runs no SQL. Every
// rebuild that shows a change raises the version and sends one delta.
import type { TaskService } from "../../task-service.js";
import type { WorkspaceView } from "../../../dashboard/src/contracts.js";
import type {
  ActionProvider, DeviceProvider, MessageProvider, StateProvider
} from "../../../dashboard/src/live/contracts/service.js";
import { diff, limits } from "../../../dashboard/src/live/contracts/wire.js";
import { fit, viewBytes } from "./fit.js";
import { createHistory } from "./history.js";
import { approval, people, taskView, type Connected } from "./view.js";

export { approvalId, type Connected } from "./view.js";

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
// The service can stop while a deadline is still ahead.
const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: handle => clearTimeout(handle as NodeJS.Timeout)
};
// Longer waits overflow a timer. It then fires early and is set again.
const longestWait = 2_147_483_647;

export type StateOptions = {
  workspace: { id: string; name: string };
  tasks: Pick<TaskService, "overview" | "timeline">;
  devices: Pick<DeviceProvider, "list" | "onChange">;
  messages: Pick<MessageProvider, "list" | "history" | "capability" | "onChange">;
  clients: { list(): Connected[]; onChange(listener: () => void): () => void };
  capabilities: ActionProvider["capabilities"];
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

export function createStateProvider(options: StateOptions): StateProvider {
  const { workspace, tasks, devices, messages, clients, capabilities, clock } = options;
  const timers = options.timers ?? systemTimers;
  const listeners = new Set<Listener>();
  let cached: WorkspaceView | null = null;
  // Set by a commit that nobody was listening to. The next reader rebuilds.
  let stale = false;
  // The next time that expiry or a timeout changes the view without a commit.
  let deadline: number | null = null;
  let timer: unknown;
  let closed = false;

  function build(now: number, version: number): WorkspaceView {
    const connected = clients.list();
    const facts = tasks.overview(now, {
      open: limits.openTasks, closed: limits.closedTasks,
      connected: connected.map(link => link.fingerprint)
    });
    deadline = facts.deadline;
    const rows = facts.tasks.map(taskView);
    const { agents, clients: waiting } = people(facts.sessions, rows, connected, now,
      agentId => messages.capability(agentId));
    const builder = facts.sessions.find(grant => grant.role === "builder" && grant.primary && grant.expires > now);
    const name = agents.find(agent => agent.id === builder?.session)?.name ?? null;
    const listed = messages.list(limits.messages);
    const shown = listed.slice(-limits.messages);
    return fit({
      id: workspace.id, name: workspace.name, version, policyVersion: facts.policy.version,
      mode: "live", now, frozen: facts.policy.frozen, machines: structuredClone(devices.list()),
      clients: waiting, agents, tasks: rows,
      approvals: rows.flatMap((task, index) => approval(task, facts.tasks[index]!.tier, name) ?? []),
      messages: structuredClone(shown),
      // The message provider reports no total, so only rows cut here count.
      omitted: { tasks: facts.omitted, messages: listed.length - shown.length },
      routes: facts.routes, capabilities: structuredClone(capabilities())
    }, viewBytes);
  }

  const isFresh = (now: number) => !!cached && !stale && (deadline === null || now < deadline);

  // Nobody waits for a timer or a provider signal. A rebuild that fails
  // there stays marked stale, so the next reader retries and gets the error.
  const unattended = (run: () => void) => () => {
    try {
      run();
    } catch { /* refresh() left the view stale. */ }
  };

  function arm(now: number) {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    if (!listeners.size || deadline === null) return;
    timer = timers.set(unattended(() => {
      timer = undefined;
      refresh(clock());
    }), Math.min(Math.max(0, deadline - now), longestWait));
  }

  function refresh(now: number) {
    const before = cached;
    // A rebuild that fails must not leave the old view looking current.
    stale = true;
    const after = build(now, (before?.version ?? 0) + 1);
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

  return {
    snapshot() {
      const now = clock();
      if (!isFresh(now)) refresh(now);
      return { ...cached!, now };
    },
    history: createHistory(tasks, messages),
    invalidate,
    onDelta(listener) {
      if (closed) return () => {};
      // Deltas continue from the view that a snapshot would return now.
      const now = clock();
      if (cached && !isFresh(now)) refresh(now);
      listeners.add(listener);
      arm(now);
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
