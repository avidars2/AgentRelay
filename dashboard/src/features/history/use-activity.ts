import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HistoryEntry, HistoryQuery } from "../../contracts";
import { readableEntries } from "../../shared/plain-text";
import { useWorkspace } from "../../shared/workspace";

export type ActivityFilter = { search?: string; taskId?: string; importantOnly?: boolean };

export type Activity = {
  // Null until a first page for this filter arrived.
  entries: HistoryEntry[] | null;
  next: string | null;
  pages: number;
  // The view that was current when the newest first page was asked for.
  version: number | null;
  loadedAt: number | null;
  loading: boolean;
  // Why the last first page did not arrive.
  problem: string | null;
  more: "idle" | "loading" | { problem: string };
};

const blank: Activity = {
  entries: null, next: null, pages: 0, version: null, loadedAt: null, loading: true, problem: null, more: "idle"
};
const reason = (error: unknown) =>
  error instanceof Error && error.message ? error.message : "The workspace service did not answer.";
const follows = ({ pages, more }: Activity) => pages === 1 && more === "idle";

// Pages of recorded activity, newest first. While only the first page is
// shown it follows the workspace, one request at a time. From "load more" on
// it stays as loaded, and `old` tells the caller to say so. A page holds 1 to
// 50 entries.
export function useActivity({ search = "", taskId = "", importantOnly = false }: ActivityFilter, limit: number) {
  const { source, view, connection, scenario, learnNames } = useWorkspace();
  const [activity, setActivity] = useState(blank);
  const online = connection.state === "online";
  const text = search.trim();
  const size = Math.min(50, Math.max(1, Math.trunc(limit) || 1));
  const query = useMemo<HistoryQuery>(() => ({
    limit: size, ...(text ? { search: text } : {}), ...(taskId ? { taskId } : {}), ...(importantOnly ? { importantOnly } : {})
  }), [size, text, taskId, importantOnly]);
  // Answers to an older question must never land in a newer list.
  const ticket = useRef(0);
  const flying = useRef(false);
  // "Load more" was chosen while a newer first page was on its way.
  const wanted = useRef(false);
  const latest = useRef({ view, activity, online });
  latest.current = { view, activity, online };

  const loadOlder = useCallback((cursor: string) => {
    const mine = ticket.current;
    source.history({ ...query, cursor }).then(page => {
      if (mine !== ticket.current) return;
      learnNames(page.names ?? []);
      setActivity(old => {
        const have = new Set(old.entries?.map(entry => entry.id));
        return { ...old, entries: [...old.entries ?? [], ...readableEntries(page.entries).filter(entry => !have.has(entry.id))],
          next: page.next, pages: old.pages + 1, more: "idle" };
      });
    }, error => {
      if (mine === ticket.current) setActivity(old => ({ ...old, more: { problem: reason(error) } }));
    });
  }, [source, query, learnNames]);

  const load = useCallback((refresh: boolean) => {
    const mine = ++ticket.current;
    const asked = latest.current.view;
    flying.current = true;
    if (!refresh) wanted.current = false;
    setActivity(old => refresh ? { ...old, loading: true } : blank);
    source.history(query).then(page => {
      if (mine !== ticket.current) return;
      flying.current = false;
      const older = wanted.current ? page.next : null;
      wanted.current = false;
      learnNames(page.names ?? []);
      setActivity({ entries: readableEntries(page.entries), next: page.next, pages: 1, version: asked.version, loadedAt: asked.now,
        loading: false, problem: null, more: older === null ? "idle" : "loading" });
      if (older !== null) return loadOlder(older);
      // The workspace moved on while this was on its way.
      if (latest.current.online && latest.current.view.version !== asked.version) load(true);
    }, error => {
      if (mine !== ticket.current) return;
      flying.current = false;
      wanted.current = false;
      setActivity(old => ({ ...old, loading: false, problem: reason(error),
        more: old.more === "loading" ? "idle" : old.more }));
    });
  }, [source, query, loadOlder, learnNames]);

  // Another workspace or scenario is another history, also for the same filter.
  useEffect(() => {
    load(false);
    return () => { ticket.current++; };
  }, [load, view.id, scenario]);

  useEffect(() => {
    const { activity } = latest.current;
    if (!online || flying.current || activity.version === null || activity.version === view.version) return;
    // A lower version is a workspace that started again. Older pages are not its history.
    if (view.version < activity.version) load(false);
    else if (follows(activity)) load(true);
  }, [view.version, online, load]);
  // Back online: ask once, also when the last try failed.
  useEffect(() => {
    const { activity } = latest.current;
    if (online && !flying.current && activity.problem !== null) load(activity.entries !== null);
  }, [online, load]);

  const loadMore = useCallback(() => {
    const { next, more, loading } = latest.current.activity;
    if (!next || more === "loading") return;
    setActivity(old => ({ ...old, more: "loading" }));
    if (loading) wanted.current = true;
    else loadOlder(next);
  }, [loadOlder]);

  // Loaded, but no longer known to match the workspace.
  const old = activity.entries !== null && !activity.loading && (!online || activity.problem !== null ||
    (!follows(activity) && activity.version !== view.version));
  return { activity, online, old, loadMore, reload: () => load(activity.entries !== null) };
}
