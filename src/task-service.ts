import type { DatabaseSync } from "node:sqlite";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import { Denied } from "./protocol.js";
import { runs, timerEnd } from "../dashboard/src/shared/session-end.js";
import { Authority, running, type Principal } from "./task-authority.js";
import { TaskJournal } from "./task-journal.js";
import { createTask, isTerminal, transition, type Task } from "./task-lifecycle.js";
import { mayVerify, needsApproval, requiredCheck } from "./task-policy.js";
import {
  operatorCommand, taskCommand, type Mutation, type OperatorCommand, type Role
} from "./task-protocol.js";
import { Reservations } from "./task-reservations.js";

type Spec = Pick<Extract<Mutation, { op: "create" }>,
  "work" | "instruction" | "resources" | "requires" | "timeoutMs" |
  "title" | "repository" | "milestone" | "priority">;

type Job = { -readonly [K in keyof Task]: Task[K] } & Spec & {
  origin: string;
  check: ReturnType<typeof requiredCheck>;
  policy: number;
  actor: string;
  action: string;
  approval?: number;
  hold?: "conflict" | "blocked" | "partial";
  priorHold?: "conflict" | "blocked";
  evidence?: string;
  report?: string;
  assignmentApproved?: number;
  alternative?: string;
  instructionAuthority?: "operator" | "origin";
  // The strictest tiers that applied to it so far. work is null until it is sent.
  under?: { assign: Tier; work: Tier | null };
};

type Tier = Principal["tier"];
const strictest = (...tiers: Tier[]) => tiers.reduce((a, b) => b < a ? b : a);

// A question about a task outlives a raise. These only make a check stricter and
// never get looser again. A task without them, or sent without them, counts as B.
const assignUnder = (job: Job): Tier => job.under?.assign ?? "C";
const workUnder = (job: Job): Tier => job.under?.work ?? "B";
export const heldUnder = (job: Job) => ({ assign: assignUnder(job),
  work: job.phase === "created" ? job.under?.work ?? null : workUnder(job) });
// Before a builder accepts it, a task goes to a role.
const offered = { role: "builder", tier: "C" } as const;

type Actor = Principal | null; // null is reserved for the local operator console

// What a caller of batch() may do inside its transaction.
export type OperatorConsole = {
  readonly now: number;
  run(input: unknown): Record<string, unknown>;
  policy(): { frozen: boolean; version: number };
  holder(role: Role): string | null;
  // The stored grant, also after it expired. Null once it is revoked.
  session(id: string): Principal | null;
  // Whether this service lets that session take new work now.
  mayTakeWork(session: string): boolean;
  // Every open task that the session owns or directs. This is what keeps a chat
  // without a working session on the list, see overview().
  openFor(session: string): OpenTask[];
  // Whether the operator approved something for a task that it owns or directs, and that was not used yet.
  hasApproval(session: string): boolean;
};
export type OpenTask = Pick<Task, "version" | "activeRevision"> & { id: string; origin: string; owner: string | null };

function requireRule(ok: unknown, code = "forbidden"): asserts ok {
  if (!ok) throw new Denied(code);
}

// Before acceptance an approval request is about assigning, as in deliver.
const gateOwner = (job: Job) => job.phase === "created" || job.phase === "delivered" ? null : job.owner;

export class TaskService {
  private readonly auth: Authority;
  private readonly journal: TaskJournal;
  private readonly locks: Reservations;

  // mayTakeWork answers for one session whether it may accept, start or
  // acknowledge now. It runs inside the transaction and must not write.
  constructor(private readonly db: DatabaseSync, private clock = Date.now,
    private readonly mayTakeWork: (session: string) => boolean = () => true) {
    this.auth = new Authority(db);
    this.journal = new TaskJournal(db);
    this.locks = new Reservations(db);
    db.exec(`CREATE TABLE IF NOT EXISTS task_receipts (
      actor TEXT, op_id TEXT, request TEXT NOT NULL, result TEXT NOT NULL,
      PRIMARY KEY(actor, op_id)
    )`);
  }

  // Whatever has to end with a freeze of this service. It runs inside the transaction and must
  // not write. There is one such place. A second one would take the first out of reach.
  onFreeze(run: () => void) {
    if (this.auth.onFreeze) throw Error("The freeze has its listener already");
    this.auth.onFreeze = run;
  }

  private atomic<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }

  // Run only after acquiring the service socket. Preserve all claim locks.
  recover() {
    return this.atomic(() => this.interruptRunning(null, "service", this.clock()));
  }

  // The outcome of these attempts is unknown from now on. Reservations stay
  // until reconciliation. Null means every owner.
  private interruptRunning(owner: string | null, actor: "service" | "operator", now: number) {
    const running = this.db.prepare(`
      SELECT task_id FROM task_history WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.phase')='running'
        AND (? IS NULL OR json_extract(snapshot, '$.owner')=?)`).all(owner, owner);
    for (const row of running) {
      const id = String(row.task_id);
      const job = this.job(id);
      this.journal.record(id, "interrupt", {
        ...job, ...transition(job, job.version, { kind: "interrupt" }, now),
        actor, action: "interrupt", policy: this.auth.policy().version, evidence: undefined
      } as Job);
    }
    return running.length;
  }

  private job(id: string) {
    return this.journal.current(id) as Job;
  }

  // AR4.14 dashboard reads start. For the local operator's view only. No
  // writes and no transaction. The rules below still decide every action.
  // A session is listed while its grant is active, it is primary, it is on
  // an unfinished task or its key is connected. deadline is the next time
  // that expiry or a timeout changes this answer without a commit.
  overview(now: number, bounds: { open: number; closed: number; connected: readonly string[] }) {
    const policy = this.auth.policy();
    const page = this.journal.latest(bounds.open, bounds.closed);
    const involved = new Set<string>();
    const times: number[] = [];
    // Tasks between the same two sessions share one tier, before what each was under.
    const tiers = new Map<string, Principal["tier"] | null>();
    const tierOf = (job: Job) => {
      const pair = `${job.origin} ${gateOwner(job) ?? ""}`;
      if (!tiers.has(pair)) tiers.set(pair, this.gateTier(job, now));
      const tier = tiers.get(pair)!;
      return tier && strictest(tier, gateOwner(job) ? workUnder(job) : assignUnder(job));
    };
    const rows = page.rows.map(({ id, snapshot, evidence }) => {
      const job = snapshot as Job;
      const open = !isTerminal(job);
      if (open) {
        times.push(job.changedAt + job.timeoutMs);
        for (const session of [job.origin, job.owner]) if (session) involved.add(session);
      }
      // pending() answers with exactly these words. Its inferred type is wider.
      const pending = this.pending(job, now, policy.version) as "assignment_approval" |
        "work_approval" | "human_check" | "profile_required" | "inactive_grant" | null;
      return {
        id, job, evidence, pending, overdue: open && now - job.changedAt >= job.timeoutMs,
        tier: pending && pending !== "inactive_grant" && pending !== "profile_required"
          ? tierOf(job) : null
      };
    });
    // When the operator was asked. The journal does not record a change of the
    // rules, so a request that only such a change caused reads as older.
    const asked = rows.filter(row => row.pending && row.pending !== "inactive_grant" && row.pending !== "profile_required");
    const since = asked.length ? this.journal.waitingSince(asked.map(row => row.id)) : new Map<string, number>();
    const tasks = rows.map(row => ({ ...row, askedAt: since.get(row.id) ?? null }));
    const sessions = this.db.prepare(`
      SELECT g.session, g.fingerprint, g.role, g.tier, g.expires, p.session IS NOT NULL AS leads
      FROM task_grants AS g
      LEFT JOIN task_primaries AS p ON p.role=g.role AND p.session=g.session
      WHERE ${running("g.expires")} OR p.session IS NOT NULL
        OR g.session IN (SELECT value FROM json_each(?))
        OR g.fingerprint IN (SELECT value FROM json_each(?))
      ORDER BY g.rowid`
    ).all(now, JSON.stringify([...involved]), JSON.stringify(bounds.connected)).map(row => ({
      session: String(row.session), fingerprint: String(row.fingerprint),
      role: row.role as Principal["role"], tier: row.tier as Principal["tier"],
      expires: row.expires as Principal["expires"], primary: row.leads === 1
    }));
    const routes = this.db.prepare(
      "SELECT sender,recipient,tier FROM task_routes ORDER BY sender,recipient"
    ).all().map(row => ({
      from: row.sender as Principal["role"], to: row.recipient as Principal["role"],
      tier: row.tier as Principal["tier"]
    }));
    for (const { expires } of sessions) times.push(timerEnd(expires));
    const ahead = times.filter(at => at > now && at < Infinity);
    return {
      policy, sessions, routes, tasks, omitted: page.total - tasks.length,
      deadline: ahead.length ? Math.min(...ahead) : null
    };
  }

  // The narrowest tier between two sessions now. Null after a grant ended.
  private gateTier(job: Job, now: number) {
    try {
      const origin = this.auth.active(job.origin, now);
      const owner = gateOwner(job);
      return this.auth.effective(origin,
        owner ? this.auth.active(owner, now) : offered);
    } catch (error) {
      if (error instanceof Denied && error.message === "unpaired") return null;
      throw error;
    }
  }

  // The open tasks of these owners, for another computer of the operator.
  openOf(owners: readonly string[]) {
    return this.journal.openOf(owners);
  }

  // One page of recorded task changes, newest first.
  timeline(filter: Parameters<TaskJournal["entries"]>[0]) {
    const { rows, rest } = this.journal.entries(filter);
    return { rest, rows: rows.map(({ snapshot, ...row }) => ({ ...row, job: snapshot as Job })) };
  }
  // AR4.14 dashboard reads end.

  // Fingerprint comes from the authenticated socket, never the payload.
  request(fingerprint: string, input: unknown) {
    const command = taskCommand.safeParse(input);
    if (!command.success) throw new Denied("invalid");
    return this.atomic(() => {
      const now = this.clock();
      return this.run(this.auth.authenticate(fingerprint, now), command.data, now);
    });
  }

  operator(input: unknown) {
    const command = operatorCommand.safeParse(input);
    if (!command.success) throw new Denied("invalid");
    return this.atomic(() => this.run(null, command.data, this.clock()));
  }

  // One transaction for several operator commands and the caller's own
  // writes on the shared handle. A throw rolls all of it back. The console
  // stops working when the transaction ends, so run must not be async.
  batch<T>(run: (console: OperatorConsole) => T): T {
    let open = true;
    const inside = <R>(read: () => R) => {
      if (!open) throw Error("Batch closed");
      return read();
    };
    try {
      return this.atomic(() => {
        const now = this.clock();
        return run({
          now,
          run: input => inside(() => {
            const command = operatorCommand.safeParse(input);
            if (!command.success) throw new Denied("invalid");
            return this.run(null, command.data, now);
          }),
          policy: () => inside(() => this.auth.policy()),
          holder: role => inside(() => this.auth.holder(role)),
          session: id => inside(() => this.auth.stored(id)),
          mayTakeWork: session => inside(() => this.mayTakeWork(session)),
          openFor: session => inside(() => this.journal.openFor(session).map(([id, snapshot]) => {
            const { version, activeRevision, origin, owner } = snapshot as Job;
            return { id, version, activeRevision, origin, owner };
          })),
          hasApproval: session => inside(() => {
            const { version } = this.auth.policy();
            return this.journal.unstarted().some(([, snapshot]) => {
              const job = snapshot as Job;
              return (job.owner === session || job.origin === session) &&
                (gateOwner(job) ? job.approval : job.assignmentApproved) === version;
            });
          })
        });
      });
    } finally {
      open = false;
    }
  }

  private visible(job: Job, actor: Actor) {
    return !actor || actor.session === job.origin || actor.session === job.owner ||
      (actor.role === "builder" && this.auth.isPrimary(actor) && !job.owner && job.phase === "delivered") ||
      (actor.role === "reviewer" && job.phase === "verification" && job.work === "security");
  }

  private assignmentNeedsApproval(job: Job, sender: Principal) {
    const tier = this.auth.effective(sender, offered);
    return needsApproval(strictest(tier, assignUnder(job)), "assign");
  }

  // Takes in the tiers that apply to a task as it is handed over. While nobody
  // owns it, a builder without a running working session counts as B at most.
  // Otherwise a task that is sent then would never ask a later one at C.
  private handOver(next: Job, now: number, sending = false) {
    const sender = this.auth.stored(next.origin);
    const session = next.owner ?? this.auth.holder("builder");
    const known = session ? this.auth.stored(session) : null;
    const builder = known && (next.owner || runs(known.expires, now)) ? known
      : { role: known?.role ?? "builder" as const, tier: strictest(known?.tier ?? "B", "B") };
    const before = sending && next.under ? next.under.work ?? "C" : workUnder(next);
    next.under = {
      assign: strictest(assignUnder(next), sender ? this.auth.effective(sender, offered) : "C"),
      work: strictest(before, sender ? this.auth.effective(sender, builder) : "B")
    };
  }

  // Takes in the tiers between the two that a task has now, before one of them
  // changes. A session that was revoked had its questions kept at that moment.
  private keepPair(next: Job, task: Job) {
    const sender = this.auth.stored(task.origin);
    if (!sender) return;
    const builder = task.owner ? this.auth.stored(task.owner) : null;
    next.under = {
      assign: strictest(assignUnder(next), this.auth.effective(sender, offered)),
      work: builder ? strictest(workUnder(next), this.auth.effective(sender, builder)) : next.under?.work ?? null
    };
  }

  // The tier between the two of a task by what is stored now, also after a
  // working session ended. Null without one of them.
  private storedTiers() {
    const sessions = new Map<string, Principal | null>();
    const stored = (id: string) => {
      if (!sessions.has(id)) sessions.set(id, this.auth.stored(id));
      return sessions.get(id)!;
    };
    const tiers = new Map<string, Tier>();
    return (job: Job) => {
      const owner = gateOwner(job);
      const sender = stored(job.origin), builder = owner ? stored(owner) : offered;
      if (!sender || !builder) return null;
      const pair = `${sender.role} ${sender.tier} ${builder.role} ${builder.tier}`;
      if (!tiers.has(pair)) tiers.set(pair, this.auth.effective(sender, builder));
      return tiers.get(pair)!;
    };
  }

  // Runs a change of tiers. A task that asked before it, and has a looser tier
  // or none after it, takes in the tier that asked. A hold, a used approval or
  // an ended session only hides the question, so none of them counts here.
  private keepQuestions<T>(change: () => T, now: number) {
    const before = this.storedTiers();
    const asking = this.journal.unstarted().flatMap(([id, snapshot]) => {
      const job = snapshot as Job, owner = gateOwner(job), tier = before(job);
      const floor = owner ? workUnder(job) : assignUnder(job);
      if (!tier || tier >= floor || (owner && ["spend", "upload"].includes(job.work))) return [];
      return needsApproval(tier, owner ? job.work : "assign") ? [{ id, job, owner, tier }] : [];
    });
    const result = change();
    const after = this.storedTiers();
    for (const { id, job, owner, tier } of asking) {
      const left = after(job);
      if (left && left <= tier) continue;
      this.journal.record(id, "keep", {
        ...job, version: job.version + 1, changedAt: now,
        under: owner ? { assign: assignUnder(job), work: tier } : { assign: tier, work: job.under?.work ?? null },
        actor: "operator", action: "keep", policy: this.auth.policy().version, evidence: undefined
      } as Job);
    }
    return result;
  }

  private pending(job: Job, now: number, policyVersion: number) {
    if (job.hold || isTerminal(job)) return null;
    if (job.phase === "verification" && job.check === "human") return "human_check";
    try {
      if (job.phase === "created" || job.phase === "delivered") {
        const issuer = this.auth.active(job.origin, now);
        if (this.assignmentNeedsApproval(job, issuer) && job.assignmentApproved !== policyVersion) {
          return "assignment_approval";
        }
      }
      if (job.phase === "accepted" && job.owner) {
        const tier = this.auth.effective(
          this.auth.active(job.origin, now), this.auth.active(job.owner, now)
        );
        if (["spend", "upload"].includes(job.work)) return "profile_required";
        if (needsApproval(strictest(tier, workUnder(job)), job.work) && job.approval !== policyVersion) {
          return "work_approval";
        }
      }
    } catch (error) {
      if (error instanceof Denied && error.message === "unpaired") return "inactive_grant";
      throw error;
    }
    return null;
  }

  private run(actor: Actor, command: OperatorCommand, now: number): Record<string, unknown> {
    switch (command.op) {
      case "status":
        return actor
          ? { ...actor, primary: this.auth.isPrimary(actor), ...this.auth.policy() }
          : { sessions: this.auth.sessions(now), ...this.auth.policy() };
      case "primary": return this.auth.primary(command.session, now);
      case "role": return this.keepQuestions(() => this.auth.assign(command.session, command.role, command.primary, now), now);
      case "freeze": return this.auth.freeze(command.enabled, command.keepVersion);
      case "grant": return this.keepQuestions(() => this.auth.grant(command, now), now);
      case "revoke": {
        const policy = this.keepQuestions(() => this.auth.update(command.session), now);
        // A deleted grant never returns, so its owner can never report.
        return { ...policy, interrupted: this.interruptRunning(command.session, "operator", now) };
      }
      case "tier": {
        const before = this.auth.stored(command.session)?.tier;
        const policy = this.keepQuestions(() => this.auth.update(command.session, command.tier), now);
        return { ...policy, raised: !!before && command.tier > before };
      }
      case "route": {
        const before = this.auth.limit(command.from, command.to);
        const policy = this.keepQuestions(() => this.auth.route(command.from, command.to, command.tier), now);
        return { ...policy, raised: !!before && (command.tier ?? "C") > before };
      }
      case "list": {
        const rows = this.journal.page(command.after ?? 0, 8);
        const policy = this.auth.policy();
        const tasks = rows.flatMap(row => {
          const id = String(row.task_id);
          const job = this.job(id);
          if (!this.visible(job, actor)) return [];
          return [{ id, version: job.version, phase: job.phase, hold: job.hold,
            pending: this.pending(job, now, policy.version),
            overdue: !isTerminal(job) && now - job.changedAt >= job.timeoutMs }];
        });
        return { tasks, after: rows.length === 8 ? rows.at(-1)?.cursor : null, ...policy };
      }
      case "read": {
        const latest = this.job(command.id);
        requireRule(this.visible(latest, actor));
        const job = command.version
          ? this.journal.history(command.id, command.version) as Job : latest;
        requireRule(this.visible(job, actor));
        const policy = this.auth.policy();
        if (command.version) return { job, check: job.check };
        return { job, check: job.check, pending: this.pending(job, now, policy.version),
          held: this.locks.held(command.id), ...policy };
      }
    }

    const session = actor?.session ?? "operator";
    const request = JSON.stringify(command);
    const receipt = this.db.prepare(
      "SELECT request,result FROM task_receipts WHERE actor=? AND op_id=?"
    ).get(session, command.opId);
    if (receipt) {
      requireRule(receipt.request === request, "op_conflict");
      return { ...JSON.parse(String(receipt.result)), duplicate: true, execute: false };
    }

    const policy = this.auth.policy();
    const job = command.op === "create"
      ? this.create(actor, command, now)
      : this.advance(actor, command, now);
    job.actor = session;
    job.action = command.op;
    job.policy = policy.version;
    job.evidence = "evidence" in command ? command.evidence : undefined;
    this.journal.record(command.id, command.op, job);
    const result = {
      id: command.id, version: job.version, phase: job.phase, revision: job.revision,
      hold: job.hold, execute: command.op === "start", duplicate: false
    };
    this.db.prepare("INSERT INTO task_receipts VALUES (?,?,?,?)")
      .run(session, command.opId, request, JSON.stringify(result));
    return result;
  }

  private create(actor: Actor, command: Extract<Mutation, { op: "create" }>, now: number): Job {
    // The operator console creates through the active primary orchestrator,
    // which then directs the task. The instruction keeps operator priority.
    const issuer = actor ?? this.auth.activePrimary("orchestrator", now);
    requireRule(issuer.role === "orchestrator" && this.auth.isPrimary(issuer));
    requireRule(!this.auth.policy().frozen, "frozen");
    const { work, resources, requires, timeoutMs, instruction } = command;
    const { title, repository, milestone, priority } = command;
    const { taken, open } = this.journal.admission(command.id);
    requireRule(!taken, "task_exists");
    for (const id of requires) requireRule(this.job(id).origin === issuer.session);
    requireRule(work !== "build" || resources.length, "resource_required");
    // One limit for the operator and for agents. The dashboard shows them all.
    requireRule(open < limits.openTasks, "capacity");
    return {
      ...createTask(now), work, resources, requires, timeoutMs, instruction,
      title, repository, milestone, priority,
      under: { assign: this.auth.effective(issuer, offered), work: null },
      origin: issuer.session, check: requiredCheck(work), action: "create", actor: issuer.session, policy: 0,
      ...(actor ? {} : { instructionAuthority: "operator" as const })
    };
  }

  private advance(actor: Actor, command: Exclude<Mutation, { op: "create" }>, now: number): Job {
    const { id, version, op } = command;
    const task = this.job(id);
    const policy = this.auth.policy();
    const origin = !actor || actor.session === task.origin;
    const owner = actor && actor.session === task.owner;
    const next: Job = { ...task, version: task.version + 1, changedAt: now };
    const move = (action: Parameters<typeof transition>[2]) =>
      Object.assign(next, transition(task, version, action, now));

    requireRule(!isTerminal(task), "terminal");
    // A session that left the orchestrator role may still stop and check its
    // tasks, but it cannot send them or change what they ask for.
    if (op === "correct" && actor && origin) requireRule(actor.role === "orchestrator", "not_orchestrator");
    if (op === "correct" && origin && task.action === "correct" &&
        version === task.version - 1 && command.instruction !== task.instruction &&
        !task.hold && task.instructionAuthority === (actor ? "origin" : "operator")) {
      next.hold = "conflict";
      next.alternative = command.instruction;
      return next;
    }
    requireRule(task.version === version, "stale_version");
    if (["deliver", "accept", "start", "handoff", "acknowledge", "approve"].includes(op)) {
      requireRule(!policy.frozen, "frozen");
      requireRule(!task.hold, "held");
    }
    if (actor && ["accept", "start", "acknowledge"].includes(op)) {
      requireRule(this.mayTakeWork(actor.session), "paused");
    }
    switch (command.op) {
      case "deliver": {
        requireRule(origin);
        const issuer = this.auth.active(task.origin, now);
        requireRule(issuer.role === "orchestrator", "not_orchestrator");
        if (this.assignmentNeedsApproval(task, issuer)) {
          requireRule(task.assignmentApproved === policy.version, "approval_required");
        }
        move({ kind: "deliver" });
        this.handOver(next, now, true);
        break;
      }
      case "accept": {
        requireRule(actor?.role === "builder" && this.auth.isPrimary(actor));
        requireRule(this.auth.distinct(task.origin, actor.session));
        const sender = this.auth.active(task.origin, now);
        if (this.assignmentNeedsApproval(task, sender)) {
          requireRule(task.assignmentApproved === policy.version, "approval_required");
        }
        move({ kind: "accept", session: actor.session });
        this.handOver(next, now);
        break;
      }
      case "start": {
        requireRule(owner && actor);
        const issuer = this.auth.active(task.origin, now);
        const tier = this.auth.effective(issuer, actor);
        // There is no spending profile or destination registry in AR3.
        requireRule(!["spend", "upload"].includes(task.work), "profile_required");
        if (needsApproval(strictest(tier, workUnder(task)), task.work)) {
          requireRule(task.approval === policy.version, "approval_required");
        }
        for (const dependency of task.requires) {
          requireRule(this.job(dependency).phase === "completed", "prerequisite");
        }
        requireRule(this.auth.distinct(task.origin, actor.session));
        move({ kind: "start", session: actor.session });
        requireRule(this.journal.activeCount() < 3, "capacity");
        this.locks.reserve(id, task.resources);
        delete next.approval;
        break;
      }
      case "approve":
        requireRule(!actor);
        // The task asked, so it asks again for another start.
        this.keepPair(next, task);
        if (task.phase === "created" || task.phase === "delivered") next.assignmentApproved = policy.version;
        else {
          requireRule(task.phase === "accepted", "invalid_transition");
          next.approval = policy.version;
        }
        break;
      case "report":
      case "acknowledge":
        requireRule(owner && actor);
        move({ kind: command.op, session: actor.session });
        if (command.op === "report") next.report = command.evidence;
        break;
      case "verify": {
        requireRule(!task.hold && task.report, "missing_evidence");
        const identity = !actor ? "operator" : owner ? "owner" :
          origin ? "origin" : actor.role === "reviewer" ? "reviewer" : undefined;
        requireRule(identity && mayVerify(task.check, identity, command.evidence));
        if (identity === "reviewer" && actor && task.owner) {
          requireRule(this.auth.independent(actor.session, id));
        }
        move({ kind: "verify" });
        break;
      }
      case "correct":
        requireRule(origin);
        move({ kind: "correct" });
        requireRule(!actor || task.instructionAuthority !== "operator", "operator_priority");
        next.instructionAuthority = actor ? "origin" : "operator";
        next.instruction = command.instruction;
        delete next.report;
        delete next.approval;
        delete next.assignmentApproved;
        if (task.phase !== "created") this.handOver(next, now);
        break;
      case "block":
      case "conflict":
        requireRule(owner || origin);
        requireRule(!task.hold, "held");
        next.hold = command.op === "block" ? "blocked" : "conflict";
        delete next.approval;
        break;
      case "resolve":
        requireRule(!actor && task.hold && task.hold !== "partial");
        delete next.hold;
        delete next.alternative;
        break;
      case "interrupt":
      case "cancel":
        requireRule(origin || (owner && command.op === "interrupt"));
        move({ kind: command.op });
        break;
      case "transferOrigin": {
        requireRule(!actor);
        const successor = this.auth.active(command.target, now);
        requireRule(successor.role === "orchestrator");
        if (task.owner) requireRule(this.auth.distinct(successor.session, task.owner));
        this.keepPair(next, task);
        next.origin = successor.session;
        if (task.phase !== "created") this.handOver(next, now);
        delete next.assignmentApproved;
        delete next.approval;
        break;
      }
      case "handoff": {
        requireRule(!actor && task.activeRevision === null && task.owner);
        const target = this.auth.active(command.target, now);
        requireRule(target.role === "builder" && target.session !== task.owner);
        requireRule(this.auth.distinct(task.origin, target.session));
        this.keepPair(next, task);
        next.owner = target.session;
        this.handOver(next, now);
        next.phase = "correction";
        delete next.approval;
        break;
      }
      case "reconcile":
        requireRule(!actor && task.activeRevision !== null);
        if (command.outcome === "stopped") {
          // Operator attests that the prior effect ended. Retire this
          // record without yielding a new attempt or erasing its history.
          requireRule(task.phase !== "running", "interrupt_first");
          next.phase = task.phase === "cancelling" ? "cancelled" : "superseded";
          next.activeRevision = null;
          delete next.hold;
          delete next.priorHold;
        } else if (command.outcome === "partial") {
          if (task.phase === "running") move({ kind: "interrupt" });
          // Evidence about an effect cannot resolve a separate instruction dispute.
          if (task.hold !== "partial") next.priorHold = task.hold;
          next.hold = "partial";
        } else {
          move({ kind: "reconcile", outcome: command.outcome });
          if (next.hold === "partial") {
            next.hold = task.priorHold;
            delete next.priorHold;
          }
          if (command.outcome === "effect_observed") next.report = command.evidence;
        }
        break;
      case "fail":
      case "supersede":
        requireRule(!actor);
        requireRule(task.activeRevision === null,
          "reconciliation_required");
        next.phase = command.op === "fail" ? "failed" : "superseded";
        next.activeRevision = null;
        break;
    }
    if (next.activeRevision === null && task.activeRevision !== null) this.locks.release(id);
    return next;
  }
}
