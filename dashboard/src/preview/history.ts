import type { HistoryEntry, HistoryPage, HistoryQuery } from "../contracts";

// Newest first. The cursor names the last entry shown, so new entries never
// repeat or skip a row on the next page.
export function page(history: HistoryEntry[], query: HistoryQuery): HistoryPage {
  const limit = Math.min(50, Math.max(1, Math.trunc(query.limit ?? 20) || 20));
  const search = query.search?.trim().slice(0, 200).toLowerCase();
  const start = query.cursor === undefined ? history.length : history.findIndex(entry => entry.id === query.cursor);
  if (start < 0) throw Error("That page is not available any more. Search again.");
  const found = history.slice(0, start).reverse().filter(entry =>
    (!query.taskId || entry.taskId === query.taskId) && (!query.importantOnly || entry.important) &&
    (!search || [entry.summary, entry.evidence, entry.actor, entry.action, entry.taskId]
      .some(text => text?.toLowerCase().includes(search))));
  const entries = structuredClone(found.slice(0, limit));
  return { entries, next: found.length > limit ? entries.at(-1)!.id : null };
}
