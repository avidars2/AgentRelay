// Maps what the task service records to the rows of the shared view. Null
// means the service has no such record. Nothing here decides an action.
import { runs, type End } from "../../../dashboard/src/shared/session-end.js";
import { isTerminal } from "../../task-lifecycle.js";
import { heldUnder, type TaskService } from "../../task-service.js";
import type {
  Agent, AgentKind, Approval, Capability, Claims, Client, Role, RouteRule, TaskView, Tier, Work
} from "../../../dashboard/src/contracts.js";
import type { Report } from "../wake/index.js";
type Overview = ReturnType<TaskService["overview"]>;
type TaskRow = Overview["tasks"][number];

// An authenticated connection, with or without a working session. The owner
// of the client socket reports these. The task service only knows grants.
export type Connected = { fingerprint: string; machine: string | null; connectedAt: number | null;
  // Another machine speaks for this chat.
  remoteChat?: true };

// What the owner of working sessions knows about them. Null means that it
// does not know. An id without an entry is not known at all.
export type SessionFacts = {
  name: string | null; paused: boolean | null;
  // Where it belongs, also while it is not connected.
  machine?: string | null;
  usage?: Agent["usage"];
  // Its usage is used up, so it takes no new work.
  limited?: boolean;
  // When it ends or ended. The grant itself no longer says so after the end. null: no
  // end. Absent: it has no session, or nothing is known.
  expires?: End;
  // What it last was, once its access was revoked.
  last?: { role: Role; tier: Tier } | null;
};

// The newest tier that the operator chose for an agent. tier: null for a record that is damaged.
// afar: null when it does not say where he chose it.
export type LastTiers = ReadonlyMap<string, { tier: Tier | null; afar: boolean | null }>;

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
    report: job.report ?? null, evidence, pending, overdue, changedAt: job.changedAt,
    under: isTerminal(job) ? null : heldUnder(job)
  };
}

// The same words as in the preview (dashboard/src/preview/rules.ts).
const impacts: Partial<Record<Work, string>> = {
  build: "Uses the reserved build files until the build ends.",
  edit: "Changes files in the repository copy of this agent.",
  commit: "Adds a commit to the local branch.",
  push: "Other people can see the pushed branch.",
  merge: "Changes the main branch for everyone.",
  deploy: "Visitors see the new version at once.",
  destructive: "Deletes data. This may not be reversible.",
  security: "Reads security settings. Nothing is changed."
};
const impactOf = (kind: Approval["kind"], work: Work) =>
  kind === "assignment" ? "The builder may accept it. Work that needs approval still asks again."
  : kind === "human_check" ? "Closes the task as done. Only you can confirm this kind of work."
  : impacts[work] ?? "Uses agent time. Nothing leaves this workspace.";

// The tier behind a request after a grant ended: what the service would answer
// if both sessions were still active. Display only, the service decides.
function lastTier(task: TaskView, kind: Approval["kind"], agents: Agent[], routes: RouteRule[]): Tier {
  const find = (id: string | null) => agents.find(agent => agent.id === id);
  const origin = find(task.origin);
  const owner = kind === "assignment" ? { role: "builder" as const, tier: "C" as const } : find(task.owner);
  // What applied to the task before still counts.
  const before = (kind === "assignment" ? task.under?.assign : task.under?.work) ?? "C";
  // Nothing is known about one of them, so nothing is trusted.
  if (!origin || !owner) return "A";
  const limits = routes.filter(({ from, to }) => (from === "orchestrator" && to === "builder") ||
    (from === origin.role && to === owner.role));
  return [before, origin.tier, owner.tier, ...limits.map(route => route.tier)].sort()[0]!;
}

export function approval(
  task: TaskView, { tier, askedAt }: Pick<TaskRow, "tier" | "askedAt">, builder: string | null, agents: Agent[], routes: RouteRule[]
): Approval | null {
  const kind = task.pending === "assignment_approval" ? "assignment" : task.pending === "work_approval" ? "work"
    : task.pending === "human_check" ? "human_check" : null;
  if (!kind) return null;
  return {
    id: approvalId(task.id, task.version), taskId: task.id, taskVersion: task.version,
    revision: task.revision, kind,
    action: { assignment: `Assign “${task.title}”`, work: `Start ${task.work} work for “${task.title}”`,
      human_check: `Confirm the ${task.work} result of “${task.title}”` }[kind],
    requester: kind === "assignment" ? task.origin : task.owner,
    target: kind === "assignment" ? builder ?? "Primary builder" : task.repository ?? "No repository",
    scope: [task.work, ...task.resources],
    tier: tier ?? lastTier(task, kind, agents, routes), impact: impactOf(kind, task.work),
    requestedAt: askedAt ?? task.changedAt
  };
}

const label = (role: Role, session: string) =>
  `${role.charAt(0).toUpperCase()}${role.slice(1)} ${session.slice(0, 8)}`;

export function people(
  sessions: Overview["sessions"], tasks: TaskView[], connected: Connected[], now: number,
  messaging: (agentId: string) => Capability,
  // Absent: nobody knows more than the task service does.
  known: ((agentIds: readonly string[]) => ReadonlyMap<string, SessionFacts>) | undefined,
  // Each part is absent when nobody reports it.
  { waiting, fromOwn, ending, lapsed, claims, shared, wakes, kindOf, isUnlisted, awaySince, own, lastTiers, ownClient }: { waiting?: ReadonlyMap<string, number>; fromOwn?: ReadonlyMap<string, number>; ending?: ReadonlyMap<string, number>; lapsed?: ReadonlyMap<string, number>;
    claims?: ReadonlyMap<string, Claims>; shared?: ReadonlySet<string>; wakes?: (agent: string) => Report;
    kindOf?: (agent: string) => AgentKind | null; isUnlisted?: (agent: string) => boolean;
    awaySince?: (fingerprint: string) => number | null; own?: (agent: string) => Pick<Agent, "home" | "keptHere">;
    lastTiers?: (agents: readonly string[]) => LastTiers | null;
    ownClient?: (fingerprint: string, joined: string | undefined, remote: boolean) => Pick<Client, "keptBefore" | "pausedBefore"> } = {}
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
  const source = known?.([...granted, ...ended.map(([session]) => session)]), facts: ReadonlyMap<string, SessionFacts> = source ?? new Map();
  // The same question as nameOf(), so the view never calls a label a name.
  const named = (session: string) => source ? { named: typeof source.get(session)?.name === "string" } : {};
  // Another computer of the operator can have changed the tier since, and then his choice here is over.
  const chosen = lastTiers?.([...granted]);
  const fromAfar = ({ session, tier }: { session: string; tier: Tier }) => {
    if (chosen === undefined) return {};
    const last = chosen?.get(session);
    return { tierFromAfar: chosen === null || last?.tier === null || last?.afar === null ? null : !!last?.afar && last.tier === tier };
  };
  const nameOf = (role: Role, session: string) => facts.get(session)?.name ?? label(role, session);
  const texts = (session: string) => ({ ...waiting && { textsWaiting: waiting.get(session) ?? 0 }, ...fromOwn?.has(session) && { textsFromOwn: fromOwn.get(session)! },
    ...ending?.has(session) && { textsEnding: ending.get(session)! }, ...lapsed && { textsLapsed: lapsed.get(session) ?? 0 } });
  const said = (fingerprint: string) => claims ? { claims: claims.get(fingerprint) ?? null } : {};
  // The key of a chat that joined on this computer, and since when it is away.
  const key = (session: string, fingerprint: string) => {
    if (kindOf?.(session) !== "client") return {};
    const since = awaySince?.(fingerprint) ?? null;
    return { fingerprint, ...since !== null && { awaySince: since } };
  };
  const kind = (session: string) => { const kind = kindOf?.(session); return kind ? { kind } : {}; };
  // Not reported by any client yet.
  const unknown = { provider: null, model: null } as const;
  const agents = sessions.map((grant): Agent => {
    const link = links.get(grant.fingerprint);
    // The contract has no word for a pause that is not known. The task
    // service alone pauses nobody.
    const known = facts.get(grant.session);
    const paused = known?.paused ?? false;
    return {
      id: grant.session, name: nameOf(grant.role, grant.session), ...named(grant.session), ...fromAfar(grant), machine: link?.machine ?? known?.machine ?? null,
      role: grant.role, primary: grant.primary, tier: grant.tier,
      state: !link ? "offline" : !runs(grant.expires, now) ? "expired"
        : paused ? "paused" : known?.limited ? "usage limited" : working.has(grant.session) ? "working" : "waiting",
      ...unknown, usage: known?.usage ?? null, reportsTo: latest.get(grant.session)?.origin ?? null,
      session: { expires: known?.expires === undefined ? grant.expires : known.expires, paused }, messaging: messaging(grant.session),
      ...kind(grant.session), ...key(grant.session, grant.fingerprint), ...isUnlisted?.(grant.session) && { unlisted: true as const }, ...own?.(grant.session),
      ...texts(grant.session), ...said(grant.fingerprint), ...shared?.has(grant.session) && { wakeShared: true as const }, ...wakes?.(grant.session)
    };
  });
  for (const [session, guess] of ended) {
    // Without a record the task says which role it was, and nothing is trusted.
    const known = facts.get(session);
    const { role, tier } = known?.last ?? { role: guess, tier: "A" as const };
    agents.push({
      id: session, name: nameOf(role, session), ...named(session), machine: known?.machine ?? null, role, primary: false, tier,
      state: "expired", ...unknown, usage: known?.usage ?? null, reportsTo: latest.get(session)?.origin ?? null,
      session: null, messaging: messaging(session), ...kind(session), ...texts(session)
    });
  }
  const keys = new Set(sessions.map(grant => grant.fingerprint));
  const clients = connected.filter(link => !keys.has(link.fingerprint)).map((link): Client => ({
    id: link.fingerprint, machine: link.machine, fingerprint: link.fingerprint, connectedAt: link.connectedAt,
    ...link.remoteChat ? { kind: "remote" as const } : claims?.has(link.fingerprint) ? { kind: "client" as const } : {},
    ...said(link.fingerprint), ...ownClient?.(link.fingerprint, claims?.get(link.fingerprint)?.name, !!link.remoteChat)
  }));
  return { agents, clients };
}
