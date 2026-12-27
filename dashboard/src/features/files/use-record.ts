// The record of transfers and the files of one transfer, both in parts. Newest lines first.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TransferFilePage, TransferLine, TransferLinePage } from "../../shared/transfer-record";
import { isOver } from "../../shared/transfers";
import { useWorkspace } from "../../shared/workspace";

const reason = (error: unknown) => error instanceof Error && error.message ? error.message : "The workspace service did not answer.";
export type Loading = "first" | "newest" | "more" | null;

type Record = {
  // Null until a first page arrived.
  lines: TransferLine[] | null; next: number | null; cleared: TransferLinePage["cleared"];
  // The version of the record that the newest first page was asked for.
  version: number | undefined;
  // The same for the newest try that failed.
  failedAt: number | undefined;
  loading: Loading; problem: string | null; moreProblem: string | null;
};
const blank: Record = { lines: null, next: null, cleared: [], version: undefined, failedAt: undefined, loading: "first", problem: null, moreProblem: null };

// The older lines stay when a newer first page comes. All go when the record was cleared, when the two do not
// meet, or when an older line can have moved on since it was read.
function join(old: Record, { lines, next, cleared }: TransferLinePage): Pick<Record, "lines" | "next" | "cleared"> {
  const last = lines.at(-1)?.seq, older = old.lines?.filter(line => last !== undefined && line.seq < last) ?? [];
  const meet = next !== null && old.lines?.some(line => line.seq === last) && old.cleared[0]?.at === cleared[0]?.at && older.every(isOver);
  return meet && older.length ? { lines: [...lines, ...older], next: old.next, cleared } : { lines, next, cleared };
}

// It follows the record, one request at a time.
export function useRecord() {
  const { source, view, connection, scenario, learnNames } = useWorkspace();
  const [record, setRecord] = useState(blank);
  const online = connection.state === "online", { recordVersion } = view;
  // An answer to an older question must never land in a newer list.
  const ticket = useRef(0), latest = useRef({ record, recordVersion });
  latest.current = { record, recordVersion };

  const load = useCallback((newest: boolean) => {
    const mine = ++ticket.current, version = latest.current.recordVersion;
    setRecord(old => newest && old.lines ? { ...old, loading: "newest", moreProblem: null } : blank);
    source.transferRecord!({}).then(page => {
      if (mine !== ticket.current) return;
      learnNames(page.names ?? []);
      setRecord(old => ({ ...blank, ...join(old, page), version, loading: null }));
    }, error => { if (mine === ticket.current) setRecord(old => ({ ...old, loading: null, problem: reason(error), failedAt: version })); });
  }, [source, learnNames]);
  const more = useCallback(() => {
    const { next, loading } = latest.current.record;
    if (next === null || loading === "first" || loading === "more") return;
    // A newer first page that is on its way is dropped, and asked for again after this.
    const mine = ++ticket.current;
    setRecord(old => ({ ...old, loading: "more", moreProblem: null }));
    source.transferRecord!({ before: next }).then(page => {
      if (mine !== ticket.current) return;
      learnNames(page.names ?? []);
      setRecord(old => {
        const have = new Set(old.lines?.map(line => line.seq));
        return { ...old, lines: [...old.lines ?? [], ...page.lines.filter(line => !have.has(line.seq))], next: page.next, loading: null };
      });
    }, error => { if (mine === ticket.current) setRecord(old => ({ ...old, loading: null, moreProblem: reason(error) })); });
  }, [source, learnNames]);

  useEffect(() => {
    load(false);
    return () => { ticket.current++; };
  }, [load, view.id, scenario]);
  // Also after an answer, because the record can have moved on while that one was on its way. A try that failed
  // is not made again for the same version.
  useEffect(() => {
    const { version, failedAt, problem, loading } = latest.current.record;
    if (online && !loading && (problem === null ? version : failedAt) !== recordVersion) load(true);
  }, [online, recordVersion, record.loading, load]);
  // Back online: ask once more for the same version when the last try failed.
  useEffect(() => {
    const { problem, failedAt } = latest.current.record;
    if (online && problem !== null && failedAt === latest.current.recordVersion) load(true);
  }, [online, load]);
  const old = record.lines !== null && !record.loading && (!online || record.problem !== null);
  return { record, online, old, more, reload: () => load(true) };
}

// busy: "all" asks again from the first part, "more" for the files after those that are here. failed: which of the two failed.
type Detail = { got: TransferFilePage | null; busy: "all" | "more" | null; failed: "all" | "more" | null; problem: string | null };
// The list of a transfer never changes, so files that were loaded stay. With another state their paths can be new.
function renew(old: TransferFilePage | null, part: TransferFilePage): TransferFilePage {
  const same = old?.line && part.line?.listKept && old.line.digest === part.line.digest && old.line.state === part.line.state && old.rows.length > part.rows.length;
  return same ? { ...part, rows: [...part.rows, ...old.rows.slice(part.rows.length)], next: old.next } : part;
}
// It follows the state of the transfer and the record, because the word of the other computer can come later. One request at a time.
export function useDetail(machine: string, id: string, state: string) {
  const { source, view, learnNames } = useWorkspace(), now = `${state} ${view.recordVersion}`;
  const [detail, setDetail] = useState<Detail>({ got: null, busy: "all", failed: null, problem: null });
  // askedAt: what was so when the facts were last asked for, also when that failed.
  const ticket = useRef(0), askedAt = useRef(now), latest = useRef(now);
  latest.current = now;
  const load = useCallback((from: number) => {
    const mine = ++ticket.current, busy = from ? "more" : "all";
    if (!from) askedAt.current = latest.current;
    setDetail(old => ({ ...old, busy, failed: null, problem: null }));
    source.transferFiles!({ machine, id, from }).then(part => {
      if (mine !== ticket.current) return;
      learnNames(part.names ?? []);
      setDetail(({ got }) => ({ busy: null, failed: null, problem: null, got: from && got ? { ...got, rows: [...got.rows, ...part.rows.filter(file => file.n >= from)], next: part.next } : renew(got, part) }));
    }, error => { if (mine === ticket.current) setDetail(old => ({ ...old, busy: null, failed: busy, problem: reason(error) })); });
  }, [source, learnNames, machine, id]);
  useEffect(() => {
    load(0);
    return () => { ticket.current++; };
  }, [load]);
  useEffect(() => { if (!detail.busy && askedAt.current !== now) load(0); }, [now, detail.busy, load]);
  const more = () => { if (detail.got?.next != null && !detail.busy) load(detail.got.next); };
  return { ...detail, more, again: detail.failed === "more" ? more : () => load(0) };
}
