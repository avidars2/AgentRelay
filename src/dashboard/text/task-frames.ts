// The task commands that a chat may send to another computer of the operator (#64),
// and what may come back. docs/ar12/frames.md, part 3, is the contract. Only the
// commands of a builder are here. No other command has a shape that could cross.
import { z } from "zod";
import { roles } from "../../../dashboard/src/contracts.js";
import { taskCommand } from "../../task-protocol.js";
import { hasCredential } from "../messages/redact.js";

export const builderOps = ["status", "list", "read", "accept", "start", "acknowledge", "report", "block", "conflict", "interrupt"] as const;
export type BuilderOp = typeof builderOps[number];
type Command = z.infer<typeof taskCommand>;
export type BuilderCommand = Command & { op: BuilderOp };
// With exactly the bounds that a command on the private socket has.
export const builderCommand = taskCommand.refine((command): command is BuilderCommand =>
  builderOps.some(op => op === command.op));

// Codes only. No computer chooses words that the other one shows as its own.
export const taskCodes = ["invalid", "no_session", "expired", "frozen", "paused", "untrusted", "not_builder", "not_ready", "credential", "owner_checks",
  "forbidden", "held", "terminal", "stale_version", "approval_required", "profile_required", "prerequisite", "capacity",
  "resource_busy", "invalid_transition", "op_conflict", "unknown_task", "unknown_version", "failed"] as const;
export type TaskCode = typeof taskCodes[number];

const key = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}$/);
const note = z.string().max(240);
const label = z.string().max(120).nullable();
const count = z.int().min(0);
const phase = z.enum(["created", "delivered", "accepted", "running", "verification", "correction", "cancelling", "uncertain",
  "cancelled", "completed", "failed", "superseded"]);
const hold = z.enum(["conflict", "blocked", "partial"]).nullable();
const pending = z.enum(["assignment_approval", "work_approval", "human_check", "profile_required", "inactive_grant"]).nullable();
const keys = z.array(key).max(8);
const changed = z.object({ id: key, version: count, phase, revision: count, hold, execute: z.boolean(), duplicate: z.boolean() });

// What the answer to each command may hold. It names no session, no time of day and
// no version of the rules. A field that is not here is dropped on both computers.
const shapes = {
  status: z.object({ role: z.enum(roles), tier: z.enum(["A", "B", "C"]), primary: z.boolean(), frozen: z.boolean() }),
  list: z.object({ tasks: z.array(z.object({ id: key, version: count, phase, hold, pending, overdue: z.boolean() })).max(8),
    after: count.nullable(), frozen: z.boolean() }),
  read: z.object({
    // owner: whether it is the chat that asks. ageMs: since its last change.
    job: z.object({ version: count, revision: count, activeRevision: count.nullable(), phase, hold, owner: z.enum(["you", "other"]).nullable(),
      work: z.string().max(40), title: label, repository: label, milestone: label, priority: z.int().min(1).max(3).nullable(),
      instruction: note, alternative: note.nullable(), report: note.nullable(), evidence: note.nullable(),
      resources: keys, requires: keys, timeoutMs: count, ageMs: count }),
    check: z.string().max(40), pending: pending.optional(), held: keys.optional(), frozen: z.boolean().optional() })
};
export const shapeOf = (op: BuilderOp) => op === "status" || op === "list" || op === "read" ? shapes[op] : changed;

// What the task service says, as that chat may see it. Throws when it does not fit.
export function outward(op: BuilderOp, result: Record<string, unknown>, session: string, now: number): Record<string, unknown> {
  const held = (row: object): Record<string, unknown> => ({ hold: null, ...JSON.parse(JSON.stringify(row)) as object });
  if (op === "read") {
    const { owner, changedAt, ...job } = held(result.job as object) as { owner: string | null; changedAt: number };
    return shapes.read.parse({ ...result, job: { title: null, repository: null, milestone: null, priority: null, alternative: null, report: null,
      evidence: null, ...job, owner: owner === null ? null : owner === session ? "you" : "other", ageMs: Math.max(0, now - changedAt) } });
  }
  if (op === "list") return shapes.list.parse({ ...result, tasks: (result.tasks as object[]).map(held) });
  return shapeOf(op).parse(held(result));
}

// Every text in it, for the look at passwords.
export function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
}

// Why a chat of another computer gets no part in this task: it could not finish it,
// because verify does not cross, or not read it.
export type TaskJob = { check: string };
export const barredFrom = (job: TaskJob) => job.check === "self" ? "owner_checks" as const
  : textsIn(job).some(hasCredential) ? "credential" as const : null;
