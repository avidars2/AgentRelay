// Maps what the task service records to the rows of the shared view. Null
// means the service has no such record. Nothing here decides an action.
import { isTerminal } from "../../task-lifecycle.js";
import type { TaskService } from "../../task-service.js";
import type {
  Agent, Approval, Capability, Client, Role, TaskView
} from "../../../dashboard/src/contracts.js";

type Overview = ReturnType<TaskService["overview"]>;
type TaskRow = Overview["tasks"][number];

// An authenticated connection, with or without a working session. The owner
// of the client socket reports these. The task service only knows grants.
export type Connected = { fingerprint: string; machine: string | null; connectedAt: number | null };

// What the owner of working sessions knows about them. Null means that it
// does not know. An id without an entry is not known at all.
export type SessionFacts = { name: string | null; paused: boolean | null };

// An approval request is one task version waiting for the operator.
export const approvalId = (taskId: string, taskVersion: number) => `gate-${taskId}-${taskVersion}`;

// Display labels of a task. The service records them only when the create
// action sends them (#36 adds that under these names). A task without a
// title is called by its key. The other labels are then not reported.
type Labels = Partial<Pick<TaskView, "title" | "repository" | "milestone" | "priority">>;
export function labelsOf(id: string, job: object) {
  const { title, repository, milestone, priority }: Labels = job;
  return { title: title ?? id, repository: repository ?? null, milestone: milestone ?? null,
    priority: priority ?? null };
}

export function taskView({ id, job, evidence, pending, overdue }: TaskRow): TaskView {
  return {
    id, version: job.version, revision: job.revision, activeRevision: job.activeRevision,
    ...labelsOf(id, job), instruction: job.instruction, alternative: job.alternative ?? null,
    work: job.work, phase: job.phase, hold: job.hold ?? null, owner: job.owner, origin: job.origin,
    // No client reports progress to the service.
    progress: null, requires: job.requires, resources: job.resources, check: job.check,
    report: job.report ?? null, evidence, pending, overdue, changedAt: job.changedAt
  };
}

// What a decision does under the service rules, not what the work will do.
const effects = {
  assignment: "The task may be offered and accepted. Work that needs approval still asks again.",
  work: "The owner may start this work once. A new instruction or a change of the access rules ends the approval.",
  human_check: "Closes the task as done. Only the operator can confirm this kind of work."
} as const;

export function approval(task: TaskView, tier: TaskRow["tier"], builder: string | null): Approval | null {
  const kind = task.pending === "assignment_approval" ? "assignment" : task.pending === "work_approval" ? "work"
    : task.pending === "human_check" ? "human_check" : null;
  if (!kind) return null;
  return {
    id: approvalId(task.id, task.version), taskId: task.id, taskVersion: task.version,
    revision: task.revision, kind,
    action: { assignment: `Assign “${task.title}”`, work: `Start ${task.work} work for “${task.title}”`,
      human_check: `Confirm the ${task.work} result of “${task.title}”` }[kind],
    requester: kind === "assignment" ? task.origin : task.owner,
    target: kind === "assignment" ? builder ?? "No primary builder" : task.repository ?? "Not reported",
    scope: [task.work, ...task.resources],
    // Without an active grant nothing is trusted, so the narrowest tier applies.
    tier: tier ?? "A", impact: effects[kind], requestedAt: task.changedAt
  };
}

const label = (role: Role, session: string) =>
  `${role.charAt(0).toUpperCase()}${role.slice(1)} ${session.slice(0, 8)}`;

export function people(
  sessions: Overview["sessions"], tasks: TaskView[], connected: Connected[], now: number,
  messaging: (agentId: string) => Capability,
  known: (agentIds: readonly string[]) => ReadonlyMap<string, SessionFacts>
): { agents: Agent[]; clients: Client[] } {
  const links = new Map(connected.map(link => [link.fingerprint, link]));
  // Facts from unfinished tasks: who is working, who directs whom, and the
  // role that a session without a grant held when it took the task.
  const working = new Set<string>();
  const latest = new Map<string, TaskView>();
  const held = new Map<string, Role>();
  for (const task of tasks) {
    if (isTerminal(task)) continue;
    if (task.origin) held.set(task.origin, "orchestrator");
    if (!task.owner) continue;
    held.set(task.owner, "builder");
    if (task.phase === "running") working.add(task.owner);
    if ((latest.get(task.owner)?.changedAt ?? -Infinity) <= task.changedAt) latest.set(task.owner, task);
  }
  // A revoked session keeps its tasks until the operator moves them.
  const granted = new Set(sessions.map(grant => grant.session));
  const ended = [...held].filter(([session]) => !granted.has(session)).sort(([a], [b]) => a < b ? -1 : 1);
  const facts = known([...granted, ...ended.map(([session]) => session)]);
  const nameOf = (role: Role, session: string) => facts.get(session)?.name ?? label(role, session);
  // Not reported by any client yet: provider, model and usage.
  const unknown = { provider: null, model: null, usage: null } as const;
  const agents = sessions.map((grant): Agent => {
    const link = links.get(grant.fingerprint);
    // The contract has no word for a pause that is not known. The task
    // service alone pauses nobody.
    const paused = facts.get(grant.session)?.paused ?? false;
    return {
      id: grant.session, name: nameOf(grant.role, grant.session), machine: link?.machine ?? null,
      role: grant.role, primary: grant.primary, tier: grant.tier,
      state: !link ? "offline" : grant.expires <= now ? "expired"
        : paused ? "paused" : working.has(grant.session) ? "working" : "waiting",
      ...unknown, reportsTo: latest.get(grant.session)?.origin ?? null,
      session: { expires: grant.expires, paused }, messaging: messaging(grant.session)
    };
  });
  for (const [session, role] of ended) {
    agents.push({
      id: session, name: nameOf(role, session), machine: null, role, primary: false, tier: "A",
      state: "expired", ...unknown, reportsTo: latest.get(session)?.origin ?? null,
      session: null, messaging: messaging(session)
    });
  }
  const keys = new Set(sessions.map(grant => grant.fingerprint));
  const clients = connected.filter(link => !keys.has(link.fingerprint)).map((link): Client => ({
    id: link.fingerprint, machine: link.machine, fingerprint: link.fingerprint, connectedAt: link.connectedAt
  }));
  return { agents, clients };
}
