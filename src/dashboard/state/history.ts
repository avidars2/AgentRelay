// History is the task journal merged with recorded messages and any other
// source that the assembly passes in, newest first.
// Entries carry listed fields only: no instruction text, key or receipt.
import { z } from "zod";
import { Denied } from "../../protocol.js";
import type { TaskService } from "../../task-service.js";
import type { HistoryEntry, HistoryPage, HistoryQuery } from "../../../dashboard/src/contracts.js";
import type { MessageProvider } from "../../../dashboard/src/live/contracts/service.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { labelsOf } from "./view.js";

type Row = ReturnType<TaskService["timeline"]>["rows"][number];

// One more list of entries, for example the recorded operator actions. The
// rules are those of MessageProvider.history: newest first, the filters of
// the query applied, at most limit entries, and next names the entry after
// the last one or is null at the end. It must not repeat what the journal
// tells, its ids must be its own, and next must match `token`.
export type EntrySource = (query: HistoryQuery) => HistoryPage;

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
  keep: (task, job) => `The question about ${task} stays open. ` + (job.phase === "accepted"
    ? `Its ${job.work} work still needs your approval before it starts.` : "Its assignment still needs your approval."),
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
    taskId: id, revision: job.revision, taskVersion: job.version,
    // A restart copies the record before it. That note belongs to an earlier entry.
    evidence: job.actor === "service" ? null : job.evidence ?? null,
    deliveries: null, important: important.includes(action)
  };
}

const cursorLength = 512;
const query = z.object({
  search: z.string().transform(text => text.trim().slice(0, 200)).optional(),
  taskId: z.string().min(1).max(48).optional(),
  importantOnly: z.boolean().optional(),
  cursor: z.string().min(1).max(cursorLength).optional(),
  limit: z.number().transform(count => Math.min(limits.historyPage, Math.max(1, Math.trunc(count) || 20)))
    .optional()
});

// A name and a token of this size for each of five sources, encoded, stay
// within cursorLength. The host refuses a longer cursor.
const token = z.string().regex(/^[\w.~-]{1,48}$/);
const sourceName = /^[a-z]{1,12}$/;
const mostSources = 5;
// Rows that a filtered page may look at. Past them the page ends early and
// its cursor continues from there.
const scanRows = 20_000;

// Where a source continues. Null means from its newest entry, false means
// that nothing is left.
type Place = string | false | null;
type Batch = { entries: HistoryEntry[]; after(count: number): Place };
type Query = Omit<HistoryQuery, "limit"> & { limit: number };
type Source = (query: Query, from: string | null) => Batch;

function journal(tasks: Pick<TaskService, "timeline">, scan: number): Source {
  return ({ limit, taskId, importantOnly, search }, from) => {
    if (from !== null && !/^\d{1,15}$/.test(from)) throw new Denied("invalid_cursor");
    // One row more than a page shows whether the journal continues.
    const { rows, rest } = tasks.timeline({
      before: from === null ? null : Number(from), limit: limit + 1, scan, taskId: taskId ?? null,
      actions: importantOnly ? important : null, search: search ?? null
    });
    return {
      entries: rows.slice(0, limit).map(entry),
      after: count => count === rows.length ? rest > 0 && String(rest)
        : count === 0 ? from : String(rows[count - 1]!.cursor)
    };
  };
}

function provided(name: string, read: EntrySource): Source {
  return (query, from) => {
    const ask = (limit: number) => {
      const page = read({ ...query, cursor: from ?? undefined, limit });
      // A cursor that this module would later refuse must fail here, where
      // the source is known, not on the operator's next page.
      if (page.entries.length > limit || page.next !== null &&
        (page.next === from || !token.safeParse(page.next).success)) {
        throw Error(`The history source ${name} broke its page rules`);
      }
      return page;
    };
    const page = ask(query.limit);
    return {
      entries: page.entries,
      // The cursor is opaque. Asking again for exactly the part that was
      // used gives the cursor that follows it.
      after: count => count === page.entries.length ? page.next ?? false
        : count === 0 ? from : ask(count).next ?? false
    };
  };
}

export function createHistory(
  tasks: Pick<TaskService, "timeline">, messages: Pick<MessageProvider, "history">,
  more: Record<string, EntrySource> = {}, scan = scanRows
) {
  // On equal times the earlier source comes first.
  const sources = new Map<string, Source>([
    ["journal", journal(tasks, scan)], ["messages", provided("messages", query => messages.history(query))]
  ]);
  for (const [name, read] of Object.entries(more)) {
    if (!sourceName.test(name) || sources.has(name)) throw Error(`Not a free history source name: ${name}`);
    sources.set(name, provided(name, read));
  }
  if (sources.size > mostSources) throw Error("Too many history sources");

  // A plus says that no entry of the source was shown yet.
  const place = z.union([z.string().regex(/^\+?[\w.~-]{1,48}$/), z.literal(false)]).nullable();
  const position = z.strictObject({
    // When the last entry before this page happened.
    at: z.number().nullable(),
    after: z.strictObject(Object.fromEntries([...sources.keys()].map(name => [name, place])))
  });
  function decode(cursor: string): z.infer<typeof position> {
    try {
      return position.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
    } catch {
      throw new Denied("invalid_cursor");
    }
  }

  return (input: HistoryQuery): HistoryPage => {
    const parsed = query.safeParse(input);
    if (!parsed.success) throw new Denied("invalid");
    const { taskId, importantOnly, cursor } = parsed.data;
    const limit = parsed.data.limit ?? 20;
    const search = parsed.data.search || undefined;
    const start = cursor ? decode(cursor) : null;

    const reading = [...sources].flatMap(([name, source]) => {
      const from = start?.after[name] ?? null;
      if (from === false) return [];
      // Nothing of this source was shown yet, so what is newer than the last
      // page arrived after it. It belongs above that page, not below it. A
      // larger read leaves enough behind what is skipped.
      const unseen = from === null || from.startsWith("+");
      const last = unseen ? start?.at ?? null : null;
      const batch = source({ search, taskId, importantOnly, limit: last === null ? limit : limits.historyPage },
        from && from.replace("+", ""));
      let used = 0;
      if (last !== null) {
        while (used < batch.entries.length && batch.entries[used]!.at > last) used++;
      }
      return [{ name, batch, used, unseen }];
    });

    const entries: HistoryEntry[] = [];
    while (entries.length < limit) {
      // A source that has more but nothing at hand could hold the next
      // entry. The page ends here and the next one reads on.
      if (reading.some(({ batch, used }) => used === batch.entries.length && batch.after(used) !== false)) break;
      const next = reading.filter(({ batch, used }) => used < batch.entries.length)
        .reduce<typeof reading[number] | null>((best, item) =>
          best && best.batch.entries[best.used]!.at >= item.batch.entries[item.used]!.at ? best : item, null);
      if (!next) break;
      entries.push(next.batch.entries[next.used++]!);
      next.unseen = false;
    }
    const after: Record<string, Place> = Object.fromEntries([...sources.keys()].map(name => [name, false]));
    for (const { name, batch, used, unseen } of reading) {
      const where = batch.after(used);
      after[name] = unseen && where ? "+" + where : where;
    }
    const ended = Object.values(after).every(where => where === false);
    const at = entries.at(-1)?.at ?? start?.at ?? null;
    return { entries, next: ended ? null : Buffer.from(JSON.stringify({ at, after })).toString("base64url") };
  };
}
