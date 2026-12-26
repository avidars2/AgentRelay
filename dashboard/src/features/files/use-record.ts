// The record of transfers and the files of one transfer, both in parts. Newest lines first.
import { useCallback, useEffect, useRef, useState } from "react";
import type { TransferDetail, TransferLine, TransferRecordPage } from "../../shared/transfer-record";
import { isOver } from "../../shared/transfers";
import { useWorkspace } from "../../shared/workspace";

const reason = (error: unknown) => error instanceof Error && error.message ? error.message : "The workspace service did not answer.";
export type Loading = "first" | "newest" | "more" | null;

type Record = {
  // Null until a first page arrived.
  lines: TransferLine[] | null; next: number | null; cleared: TransferRecordPage["cleared"];
  // The version of the record that the newest first page was asked for.
  version: number | undefined;
  loading: Loading; problem: string | null; moreProblem: string | null;
};
const blank: Record = { lines: null, next: null, cleared: null, version: undefined, loading: "first", problem: null, moreProblem: null };

// The older lines stay when a newer first page comes. All go when the record was cleared, when the two do not
// meet, or when an older line can have moved on since it was read.
function join(old: Record, { lines, next, cleared }: TransferRecordPage): Pick<Record, "lines" | "next" | "cleared"> {
  const last = lines.at(-1)?.seq, older = old.lines?.filter(line => last !== undefined && line.seq < last) ?? [];
  const meet = next !== null && old.lines?.some(line => line.seq === last) && old.cleared?.at === cleared?.at && older.every(isOver);
  return meet && older.length ? { lines: [...lines, ...older], next: old.next, cleared } : { lines, next, cleared };
}

// It follows the record, one request at a time.
export function useRecord() {
  const { source, view, connection, scenario } = useWorkspace();
  const [record, setRecord] = useState(blank);
  const online = connection.state === "online", { recordVersion } = view;
  // An answer to an older question must never land in a newer list.
  const ticket = useRef(0), latest = useRef({ record, recordVersion });
  latest.current = { record, recordVersion };

  const load = useCallback((newest: boolean) => {
    const mine = ++ticket.current, version = latest.current.recordVersion;
    setRecord(old => newest && old.lines ? { ...old, loading: "newest", moreProblem: null } : blank);
    source.transferRecord!(null).then(page => {
      if (mine === ticket.current) setRecord(old => ({ ...blank, ...join(old, page), version, loading: null }));
    }, error => { if (mine === ticket.current) setRecord(old => ({ ...old, loading: null, problem: reason(error) })); });
  }, [source]);
  const more = useCallback(() => {
    const { next, loading } = latest.current.record;
    if (next === null || loading === "first" || loading === "more") return;
    // A newer first page that is on its way is dropped, and asked for again after this.
    const mine = ++ticket.current;
    setRecord(old => ({ ...old, loading: "more", moreProblem: null }));
    source.transferRecord!(next).then(page => {
      if (mine !== ticket.current) return;
      setRecord(old => {
        const have = new Set(old.lines?.map(line => line.seq));
        return { ...old, lines: [...old.lines ?? [], ...page.lines.filter(line => !have.has(line.seq))], next: page.next, loading: null };
      });
    }, error => { if (mine === ticket.current) setRecord(old => ({ ...old, loading: null, moreProblem: reason(error) })); });
  }, [source]);

  useEffect(() => {
    load(false);
    return () => { ticket.current++; };
  }, [load, view.id, scenario]);
  // Also after an answer, because the record can have moved on while that one was on its way.
  useEffect(() => {
    const { version, problem, loading } = latest.current.record;
    if (online && !loading && problem === null && version !== recordVersion) load(true);
  }, [online, recordVersion, record.loading, load]);
  // Back online: ask once, also when the last try failed.
  useEffect(() => { if (online && latest.current.record.problem !== null) load(true); }, [online, load]);
  const old = record.lines !== null && !record.loading && (!online || record.problem !== null);
  return { record, online, old, more, reload: () => load(true) };
}

type Detail = { got: TransferDetail | null; loading: boolean; problem: string | null };
// state: a change of it asks again from the first part, because then other facts are there.
export function useDetail(machine: string, id: string, state: string) {
  const { source } = useWorkspace();
  const [detail, setDetail] = useState<Detail>({ got: null, loading: true, problem: null });
  const ticket = useRef(0);
  const load = useCallback((from: number) => {
    const mine = from ? ticket.current : ++ticket.current;
    setDetail(old => ({ ...old, loading: true, problem: null }));
    source.transferDetail!({ machine, id }, from).then(part => {
      if (mine !== ticket.current) return;
      setDetail(old => ({ loading: false, problem: null, got: from && old.got ? { ...old.got, files: [...old.got.files, ...part.files.filter(file => file.n >= from)], next: part.next } : part }));
    }, error => { if (mine === ticket.current) setDetail(old => ({ ...old, loading: false, problem: reason(error) })); });
  }, [source, machine, id]);
  useEffect(() => {
    load(0);
    return () => { ticket.current++; };
  }, [load, state]);
  return { ...detail, more: () => { if (detail.got?.next != null && !detail.loading) load(detail.got.next); }, again: () => load(detail.got?.next ?? 0) };
}
