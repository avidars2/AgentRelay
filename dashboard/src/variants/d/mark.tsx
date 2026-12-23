import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { HistoryEntry, WorkspaceView } from "../../contracts";
import { useActivity, type Activity } from "../../features/history";
import { deriveAlerts } from "../../features/notifications/alerts";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { after, brief, chooseAgain, firstMark, isMine, isTime, newestTime, reaches, stamp, tapeSpan, unreadable, type Briefing, type Gap, type Mark } from "./model";

// Enough for a long night, and a fixed limit on what one page asks for.
const pageSize = 50, maxPages = 4;

type MarkState = {
  // The view to draw. Its clock stops with the connection, because the shared
  // clock goes on and would make an old view look recent.
  view: WorkspaceView;
  // When that view was last known to be current. Null when that was not seen.
  arrived: number | null;
  // Null until the recorded activity arrived, because the first place of the
  // mark comes from it.
  mark: Mark | null;
  setMark(next: Mark): void;
  // Puts the mark after the entry `seen`, or at a time.
  move(at: number, seen?: string | null): void;
  // Puts the mark after everything that is on the page now.
  catchUp(): void;
  // Loaded entries, newest first. Null when none could be loaded.
  entries: HistoryEntry[] | null;
  // Recorded after the mark. Null when that is not known.
  since: HistoryEntry[] | null;
  gap: Gap;
  briefing: Briefing;
  // The oldest readable time that is loaded, and whether no older page exists.
  loadedFrom: number | null;
  wholeRecord: boolean;
  problem: string | null;
  reload(): void;
};
const Context = createContext<MarkState | null>(null);
export function useMark() {
  const value = useContext(Context);
  if (!value) throw Error("Mark required");
  return value;
}

// Another scenario is another history, so nothing loaded may carry over.
export function MarkProvider({ children }: { children: ReactNode }) {
  const { view, scenario } = useWorkspace();
  return <Provider key={`${view.id} ${scenario}`}>{children}</Provider>;
}

type List = Pick<Activity, "entries" | "next">;
// The new first page, followed by the older entries that were loaded before.
function joined(fresh: List, last: List | null): List {
  const oldest = fresh.entries?.at(-1)?.id;
  const at = last?.entries?.findIndex(entry => entry.id === oldest) ?? -1;
  return at < 0 ? fresh : { entries: [...fresh.entries!, ...last!.entries!.slice(at + 1)], next: last!.next };
}

function Provider({ children }: { children: ReactNode }) {
  const { view: latest, connection } = useWorkspace();
  const last = useRef<number>(null);
  const connected = connection.state === "online";
  if (connected) last.current = latest.now;
  const arrived = last.current;
  const view = useMemo(() => connected ? latest : { ...latest, now: arrived ?? newestTime(latest) }, [latest, connected, arrived]);
  const alerts = useMemo(() => deriveAlerts(view), [view]);
  // A draft survives a change of design and ends with a reset.
  const [mark, setMark] = useDraft<Mark | null>("d.mark", null);
  const { activity, online, old, loadMore, reload } = useActivity({}, pageSize);
  const { entries: loaded, next, pages, loading, more, version } = activity;
  const problem = activity.problem ?? (typeof more === "object" ? more.problem : null);
  const oldest = loaded?.at(-1)?.at ?? null;
  // Before there is a mark, look for the last action of the operator.
  const short = next !== null && loaded !== null && (mark === null ? !loaded.some(isMine)
    : !reaches(mark, loaded) || oldest! > view.now - tapeSpan(mark, view.now).ms);
  const filling = short && pages < maxPages && online && problem === null;

  useEffect(() => {
    if (!loaded || loading || filling || version !== view.version) return;
    if (mark === null) setMark(firstMark(loaded, view.now));
    else {
      const found = chooseAgain(mark, loaded, view.now);
      if (found) setMark(found);
    }
  });
  // `pages` counts too: an answer can arrive before "loading" was ever drawn.
  useEffect(() => {
    if (filling && !loading && more === "idle") loadMore();
  }, [filling, loading, more, pages, loadMore]);
  // More than one page does not follow the workspace by itself.
  useEffect(() => {
    if (old && online && problem === null) reload();
  });
  // Keep the older entries on screen while their pages load again.
  const shown = useRef<List>(null);
  useEffect(() => {
    if (!filling) shown.current = activity;
  }, [filling, activity]);

  const value = useMemo<MarkState>(() => {
    const { entries, next } = filling ? joined(activity, shown.current) : activity;
    const since = mark && entries ? after(mark, entries) : null;
    const gap: Gap = !mark || !entries || !since ? "missing" : !online || activity.problem !== null ? "old"
      : version !== view.version ? "loading" : next !== null && !reaches(mark, entries) ? "short"
      : unreadable(view, entries) ? "unreadable" : null;
    const briefing = brief(view, alerts, { mark, since, gap });
    const catchUp = () => mark && setMark({ ...mark, at: view.now, reason: "moved", seen: entries?.[0]?.id ?? null,
      known: [...briefing.waits, ...briefing.unknown].map(stamp), before: { at: mark.at, seen: mark.seen } });
    return {
      view, arrived, mark, setMark, entries, since, gap, briefing, problem, reload, catchUp,
      // The end of the tape is now, however the mark gets there.
      move: (at, seen = null) => at >= view.now && seen === null ? catchUp()
        : mark && setMark({ ...mark, at, seen, reason: "moved", known: null, before: null }),
      loadedFrom: entries?.findLast(entry => isTime(entry.at))?.at ?? null, wholeRecord: entries !== null && next === null
    };
  }, [view, arrived, alerts, mark, activity, filling, online, problem]);
  return <Context value={value}>{children}</Context>;
}
