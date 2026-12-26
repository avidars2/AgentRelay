// Activity and history (#33).
//
// The shell shows `sections.History`. Designs may also place these building
// blocks. Both need the workspace and ask its source for bounded pages.
//
//   <ActivityFeed />   The newest entries, one line each, kept current with
//                      the workspace. `limit` (1 to 50, default 8) sets how
//                      many, `taskId` keeps it to one task and
//                      `importantOnly` to decisions. It shows its own
//                      loading, empty, offline and error states and links
//                      to History with the same filter.
//   <HistoryView />    The whole section: search, task filter, the important
//                      decisions view and "load older".
//   <Entry entry />    One full entry as a list item, for a design that
//                      loads pages itself with `useActivity(filter, limit)`.
import "./history.css";
import type { HistoryEntry } from "../../contracts";
import { Button, Empty, Field } from "../../components/ui";
import { clock } from "../../shared/format";
import type { FeatureModule } from "../../shared/registry";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { CompactEntry, Entry } from "./entry";
import { KeepFocus } from "./keep-focus";
import { useActivity } from "./use-activity";

export { Entry } from "./entry";
export { useActivity, type Activity, type ActivityFilter } from "./use-activity";

const pageSize = 20;
// What is typed, and what was last asked for. Kept as a draft, so it
// survives a change of design and ends with a reset.
type Filters = { text: string; search: string; taskId: string; important: boolean };
const noFilters: Filters = { text: "", search: "", taskId: "", important: false };
const draftKey = "history.filters";
const count = (entries: HistoryEntry[]) => `${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;

type Feed = ReturnType<typeof useActivity>;

// Says that a loaded list may no longer match the workspace, and why.
function OldNote({ feed }: { feed: Feed }) {
  const { activity, online, old, reload } = feed;
  if (!old) return null;
  const loaded = activity.loadedAt === null ? "" : ` at ${clock(activity.loadedAt)}`;
  return <div role="status" className="callout history-old" data-tone="warn">
    <p>{!online ? `The workspace service is not connected. This list was loaded${loaded} and may be old.`
      : activity.problem !== null ? `The latest activity could not be loaded. This list was loaded${loaded} and may be old.`
      : `The workspace changed after this list was loaded${loaded}.`}
      {activity.problem !== null && ` ${activity.problem}`}</p>
    <Button onClick={reload}>{online && activity.problem === null ? "Show the latest" : "Try again"}</Button>
  </div>;
}

function Results({ feed, filtered, important }: { feed: Feed; filtered: boolean; important: boolean }) {
  const { activity, online, loadMore, reload } = feed;
  const { entries, more } = activity;
  if (entries === null) {
    return activity.problem === null ? <p role="status" className="empty">Loading activity</p>
      : <div role="alert" className="callout history-old" data-tone="danger">
          <p><strong>History could not be loaded.</strong> {activity.problem} Nothing is shown, because
            it could be old.</p>
          <Button onClick={reload}>Try again</Button>
        </div>;
  }
  return <>
    <OldNote feed={feed} />
    <p className="text-muted" aria-live="polite">
      {entries.length === 0 ? "" : activity.next ? `Showing the newest ${count(entries)}. Older ones are not loaded.`
        : `Showing all ${count(entries)}.`}</p>
    {entries.length === 0
      ? <Empty>{activity.next !== null ? "Nothing in the newest part of the history. Older activity was not searched yet. Load it to go on."
          : filtered ? "Nothing matches. Change the search or clear it."
          : important ? "No important decision is recorded yet." : "No activity is recorded yet."}</Empty>
      : <ol className="history-list" aria-label="Activity, newest first" aria-busy={activity.loading}>
          {entries.map(entry => <Entry key={entry.id} entry={entry} />)}</ol>}
    <KeepFocus label="Older activity" className="history-end">
      {typeof more === "object" && <div role="alert" className="callout history-old" data-tone="danger">
        <p><strong>Older activity could not be loaded.</strong> {more.problem}</p>
        <span><Button onClick={loadMore}>Try again</Button>
          <Button tone="quiet" onClick={reload}>Start again from the newest</Button></span>
      </div>}
      {activity.next !== null && typeof more !== "object" && <div><Button onClick={loadMore}
        gate={online ? undefined : { available: false, reason: "Not connected to the workspace service." }}>
        {more === "loading" ? "Loading older activity" : "Load older activity"}</Button></div>}
      {activity.next === null && entries.length > 0 &&
        <p className="text-muted">This is the start of the recorded activity.</p>}
    </KeepFocus>
  </>;
}

export function HistoryView() {
  const { view } = useWorkspace();
  const [filters, setFilters] = useDraft(draftKey, noFilters);
  // The stricter view has no search, and a page that asked for one would get nothing.
  const searches = !view.remote || view.remoteView?.stricter === false;
  // Every control applies what is typed too, so the form always shows the question that was asked.
  const apply = (next: Partial<Filters> = {}) =>
    setFilters({ ...filters, ...next, search: (next.text ?? filters.text).trim() });
  const feed = useActivity({ search: searches ? filters.search : "", taskId: filters.taskId, importantOnly: filters.important }, pageSize);
  const listed = view.tasks.some(task => task.id === filters.taskId);
  return <div className="history">
    <h1 className="history-title">History</h1>
    <form className="history-filters" role="search" onSubmit={event => { event.preventDefault(); apply(); }}>
      {searches ? <Field label="Search activity"><input type="search" maxLength={200} value={filters.text}
        onChange={event => setFilters({ ...filters, text: event.target.value })} /></Field>
        : <p className="text-muted">Remote browsers have the stricter view, so the history can be searched only at the machine.</p>}
      <Field label="Task"><select value={filters.taskId} onChange={event => apply({ taskId: event.target.value })}>
        <option value="">All tasks</option>
        {filters.taskId && !listed && <option value={filters.taskId}>{filters.taskId}, not in the current view</option>}
        {view.tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
      </select></Field>
      {searches && <Button type="submit" tone="primary">Search</Button>}
      <Button tone="quiet" onClick={() => apply({ text: "", taskId: "" })}
        gate={(searches && (filters.text || filters.search)) || filters.taskId ? undefined
          : { available: false, reason: "No search or task is set." }}>Clear</Button>
    </form>
    <fieldset className="history-views">
      <legend className="sr-only">Show</legend>
      <label><input type="radio" name="history-view" checked={!filters.important}
        onChange={() => apply({ important: false })} />All activity</label>
      <label><input type="radio" name="history-view" checked={filters.important}
        onChange={() => apply({ important: true })} />Important decisions</label>
    </fieldset>
    {filters.important && <p className="text-muted">Decisions, conflicts, failures and handoffs.
      Routine progress is left out.</p>}
    <KeepFocus label="Recorded activity" className="history-results">
      <Results feed={feed} filtered={!!((searches && filters.search) || filters.taskId)} important={filters.important} />
    </KeepFocus>
  </div>;
}

type FeedProps = { limit?: number; taskId?: string; importantOnly?: boolean };

export function ActivityFeed({ limit = 8, taskId = "", importantOnly = false }: FeedProps) {
  const { go } = useWorkspace();
  const [, setFilters] = useDraft(draftKey, noFilters);
  const feed = useActivity({ taskId, importantOnly }, limit);
  const { entries, problem, loading } = feed.activity;
  return <KeepFocus label="Recent activity" className="history-feed">
    {entries === null
      ? problem === null ? <p role="status" className="text-muted">Loading activity</p>
        : <div role="alert" className="callout history-old" data-tone="danger">
            <p>Activity could not be loaded. {problem}</p><Button onClick={feed.reload}>Try again</Button></div>
      : <>
          <OldNote feed={feed} />
          {entries.length === 0 ? <Empty>{feed.activity.next !== null
              ? "Nothing in the newest part of the history. Open history to look further back."
              : "No activity is recorded yet."}</Empty>
            : <ol className="history-lines" aria-label="Recent activity, newest first" aria-busy={loading}>
                {entries.map(entry => <CompactEntry key={entry.id} entry={entry} />)}</ol>}
        </>}
    <div><Button tone="quiet" onClick={() => {
      // A narrowed feed opens History narrowed the same way.
      if (taskId || importantOnly) setFilters({ ...noFilters, taskId, important: importantOnly });
      go("History");
    }}>Open history</Button></div>
  </KeepFocus>;
}

export const sections: FeatureModule["sections"] = { History: HistoryView };
