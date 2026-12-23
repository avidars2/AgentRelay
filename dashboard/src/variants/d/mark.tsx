import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { HistoryEntry } from "../../contracts";
import { useActivity } from "../../features/history";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { firstMark, tapeSpan, type Mark } from "./model";

// Enough for a long night, and a fixed limit on what one page asks for.
const pageSize = 50, maxPages = 4;

type MarkState = {
  // Null until the recorded activity arrived, because the first place of the
  // mark comes from it.
  mark: Mark | null;
  setMark(next: Mark): void;
  // Loaded entries, newest first. Null when none could be loaded.
  entries: HistoryEntry[] | null;
  // Recorded after the mark. Null when that is not known.
  since: HistoryEntry[] | null;
  // The oldest loaded time, and whether the record itself starts there.
  loadedFrom: number | null;
  wholeRecord: boolean;
  // False when entries after the mark can be missing from `since`.
  complete: boolean;
  problem: string | null;
  // Loaded before the connection or the service failed.
  old: boolean;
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

function Provider({ children }: { children: ReactNode }) {
  const { view } = useWorkspace();
  // A draft survives a change of design and ends with a reset.
  const [mark, setMark] = useDraft<Mark | null>("d.mark", null);
  const { activity, online, old, loadMore, reload } = useActivity({}, pageSize);
  const { next, pages, loading, more, problem, version } = activity;
  const oldest = activity.entries?.at(-1)?.at ?? null;
  const short = mark !== null && next !== null && oldest !== null && oldest > Math.min(mark.at, view.now - tapeSpan(mark, view.now).ms);
  const filling = short && pages < maxPages && online && typeof more !== "object" && problem === null;

  useEffect(() => {
    if (mark === null && activity.entries && !loading && version === view.version) {
      setMark(firstMark(activity.entries, view.now));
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
  // Keep the last full list on screen while older pages load again.
  const last = useRef<Pick<typeof activity, "entries" | "next">>(null);
  useEffect(() => {
    if (!filling) last.current = activity;
  }, [filling, activity]);
  const shown = filling && last.current?.entries ? last.current : activity;

  const value = useMemo<MarkState>(() => {
    const { entries } = shown;
    const loadedFrom = entries?.at(-1)?.at ?? null;
    return {
      mark, setMark, entries, problem, reload, loadedFrom, wholeRecord: entries !== null && shown.next === null,
      since: mark && entries ? entries.filter(entry => entry.at > mark.at) : null,
      complete: shown.next === null || (mark !== null && loadedFrom !== null && loadedFrom <= mark.at),
      old: entries !== null && (!online || problem !== null)
    };
  }, [mark, shown, problem, online]);
  return <Context value={value}>{children}</Context>;
}
