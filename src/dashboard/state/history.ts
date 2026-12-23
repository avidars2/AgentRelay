// History is the task journal merged with recorded messages, newest first.
// Entries carry listed fields only: no instruction text, key or receipt.
import { z } from "zod";
import { Denied } from "../../protocol.js";
import type { TaskService } from "../../task-service.js";
import type { HistoryEntry, HistoryPage, HistoryQuery } from "../../../dashboard/src/contracts.js";
import type { MessageProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { labelsOf } from "./view.js";

type Row = ReturnType<TaskService["timeline"]>[number];

// Decisions, conflicts, failures and handoffs. The rest is routine progress.
const important = [
  "approve", "block", "conflict", "resolve", "interrupt", "transferOrigin", "handoff",
  "reconcile", "fail", "supersede", "correct", "cancel"
];

// Each sentence states what the record shows afterwards, never who meant what.
const sentences: Record<string, (task: string, job: Row["job"], crossed: boolean) => string> = {
  create: task => `Created ${task}.`,
  deliver: task => `Offered ${task} to the primary builder.`,
  accept: task => `${task} was accepted.`,
  start: task => `Work on ${task} started.`,
  report: task => `A result for ${task} was reported.`,
  acknowledge: task => `The owner took on the current version of ${task}.`,
  approve: (task, job) => job.phase === "accepted"
    ? `Approved the ${job.work} work for ${task}.` : `Approved the assignment of ${task}.`,
  verify: task => `${task} was checked. It is done.`,
  correct: (task, _, crossed) => crossed
    ? `${task} has two different instructions. Work waits for a decision.`
    : `Changed the instruction for ${task}.`,
  block: task => `${task} is blocked.`,
  conflict: task => `Conflicting instructions were reported for ${task}.`,
  resolve: task => `Resolved the hold on ${task}.`,
  interrupt: (task, job) => job.actor === "service"
    ? `The service restarted during ${task}. Its outcome is unknown.`
    : `Interrupted ${task}. Its outcome is unknown.`,
  cancel: (task, job) => job.phase === "cancelled" ? `Cancelled ${task}.`
    : `Asked to stop ${task}. Settle its outcome to finish.`,
  transferOrigin: task => `Another orchestrator now directs ${task}.`,
  handoff: task => `Handed ${task} to another builder.`,
  reconcile: (task, job) => job.hold === "partial" ? `${task} is partly done. It stays on hold.`
    : job.phase === "verification" ? `Found the result of ${task}. It still needs a check.`
    : job.phase === "cancelled" ? `Settled the outcome of ${task}. It is cancelled.`
    : job.phase === "superseded" ? `Confirmed that ${task} stopped. It is closed.`
    : `Confirmed that ${task} had no effect.`,
  fail: task => `Closed ${task} as failed.`,
  supersede: task => `Closed ${task} as replaced.`
};

function entry({ cursor, id, action, job, prior }: Row): HistoryEntry {
  const task = `“${labelsOf(id, job).title}”`;
  // A real correction raises the revision. A crossed one only sets a hold.
  const crossed = action === "correct" && prior === job.revision;
  return {
    id: `journal-${cursor}`, at: job.changedAt, actor: job.actor, category: "task", action,
    summary: Object.hasOwn(sentences, action) ? sentences[action]!(task, job, crossed)
      : `${task} changed (${action}).`,
    taskId: id, revision: job.revision, taskVersion: job.version, evidence: job.evidence ?? null,
    deliveries: null, important: important.includes(action)
  };
}

const query = z.object({
  search: z.string().transform(text => text.trim().slice(0, 200)).optional(),
  taskId: z.string().min(1).max(48).optional(),
  importantOnly: z.boolean().optional(),
  cursor: z.string().min(1).max(1_024).optional(),
  limit: z.number().transform(count => Math.min(limits.historyPage, Math.max(1, Math.trunc(count) || 20)))
    .optional()
});

// Where the next page starts in each source. New entries never move it.
const position = z.strictObject({
  // Journal rows below this one are still to come. Zero when none are left.
  before: z.int().nonnegative().nullable(),
  // The cursor of the message provider. False when it has nothing left.
  messages: z.union([z.string().min(1).max(512), z.literal(false)]).nullable()
});
type Position = z.infer<typeof position>;

const encode = (place: Position) => Buffer.from(JSON.stringify(place)).toString("base64url");
function decode(cursor: string): Position {
  try {
    return position.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
  } catch {
    throw new Denied("invalid_cursor");
  }
}

export function createHistory(tasks: Pick<TaskService, "timeline">, messages: Pick<MessageProvider, "history">) {
  return (input: HistoryQuery): HistoryPage => {
    const parsed = query.safeParse(input);
    if (!parsed.success) throw new Denied("invalid");
    const { taskId, importantOnly } = parsed.data;
    const limit = parsed.data.limit ?? 20;
    const search = parsed.data.search || undefined;
    const from = parsed.data.cursor ? decode(parsed.data.cursor) : { before: null, messages: null };
    const told = (after: string | null, count: number) =>
      messages.history({ search, taskId, importantOnly, cursor: after ?? undefined, limit: count });

    // One row more than a page shows whether the journal continues.
    const rows = from.before === 0 ? [] : tasks.timeline({
      before: from.before, limit: limit + 1, taskId: taskId ?? null,
      actions: importantOnly ? important : null, search: search?.toLowerCase() ?? null
    });
    const done = from.messages === false;
    const cursor = from.messages || null;
    const sent = done ? { entries: [], next: null } : told(cursor, limit);

    const entries: HistoryEntry[] = [];
    let taken = 0, heard = 0;
    while (entries.length < limit && (taken < rows.length || heard < sent.entries.length)) {
      const row = rows[taken], message = sent.entries[heard];
      if (message && (!row || message.at > row.job.changedAt)) entries.push(sent.entries[heard++]!);
      else entries.push(entry(rows[taken++]!));
    }
    const before = taken === rows.length ? 0 : rows[taken - 1]?.cursor ?? from.before;
    // The provider's cursor is opaque. Asking again for exactly the part
    // that was used gives the cursor that follows it.
    const rest = heard === sent.entries.length ? sent.next ?? false
      : heard === 0 ? from.messages : told(cursor, heard).next ?? false;
    return { entries, next: before === 0 && rest === false ? null : encode({ before, messages: rest }) };
  };
}
