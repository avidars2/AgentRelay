// Transfers on the page Files (AR7): those that are on their way, and the record of all of them. The
// service sends and decides. Here one can be cancelled, and the record can be cleared.
import { useEffect, useId, useRef, useState } from "react";
import type { WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, GivenName, Path, Progress, Unknown } from "../../components/ui";
import { ago, clockOn, moment } from "../../shared/format";
import type { TransferProgress } from "../../shared/progress";
import { isOver, keyOf, machineName, elsewhereOf, percent, sizeLine, soFar, stateLabel, stateNotes, stateWords, shownLine, transferTitle, type ShownLine } from "../../shared/transfers";
import { useWorkspace } from "../../shared/workspace";
import { KeepFocus } from "../history/keep-focus";
import { Details } from "./transfer-detail";
import { useRecord } from "./use-record";

type Live = TransferProgress | null;
const noRecord = { available: false as const, reason: "The record of transfers is not connected to this workspace service." };

// One transfer. live: how far it is, for one that waits or runs.
function Row({ transfer, live, at, onCancel }: { transfer: TransferProgress | ShownLine; live: Live; at: number; onCancel?: () => void }) {
  const { view, nameOf, selection, source, go, can } = useWorkspace();
  const chosen = selection.transfer === keyOf(transfer), box = useRef<HTMLLIElement>(null), name = useId(), panel = useId();
  const [open, setOpen] = useState(chosen);
  // Somebody came here from the bell.
  useEffect(() => {
    if (!chosen) return;
    setOpen(true);
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, [chosen]);
  const title = transferTitle(view, transfer, nameOf), [, tone] = stateWords[transfer.state];
  const waits = transfer.state === "asked" || transfer.state === "allowed";
  const question = waits && view.transferQuestions?.some(item => item.id === transfer.id);
  const [files, bytes] = [transfer.files, transfer.bytes].map(count => typeof count === "number" ? count : count.all);
  // It is what the other computer calls the folder. Without that word its record knows only what is in it, and never says that instead.
  const unnamed = "path" in transfer && transfer.direction === "in" && transfer.kind === "folder" && transfer.name === null;
  const path = "path" in transfer && transfer.direction === "in" && transfer.state === "arrived" ? transfer.path : null;
  return <li ref={box} className="fi-entry" aria-current={chosen ? "true" : undefined}>
    <div className="fi-state"><Chip tone={tone}>{stateLabel(view, transfer, nameOf)}</Chip>{" "}<span className="text-muted">{live && "Moved "}{ago(view, at)}</span></div>
    <h3>{title}</h3>
    <div><span id={name}>{unnamed ? <Unknown>The name of this folder is not recorded.</Unknown> : transfer.name === null ? <Unknown>Its name is not kept any more</Unknown> : <GivenName name={transfer.name} />}</span>
      <span className="text-muted fi-line">{sizeLine(transfer, files!, bytes!)}</span></div>
    {live && !waits && live.state !== "offered" && <div><Progress value={percent(live)} label={`${title}, bytes so far`} />
      <span className="text-muted fi-line">{soFar(live)}</span></div>}
    {stateNotes(view, transfer, nameOf, live !== null).map(note => <p key={note} className={transfer.state === "failed" ? "text-danger" : undefined}>{note}</p>)}
    {live?.state === "paused" && live.nextTry !== null && <p>AgentRelay tries again at {clockOn(view, live.nextTry)}.</p>}
    {/* A chat can have moved it since, so this says only what AgentRelay did and when. */}
    {path !== null && <p>On {moment(at)} AgentRelay put it at <Path>{path}</Path></p>}
    <div className="fi-actions">
      <Button gate={source.transferFiles ? undefined : noRecord} aria-expanded={open} aria-controls={open ? panel : undefined} aria-label={`Details: ${title}`} aria-describedby={name} onClick={() => setOpen(!open)}>Details</Button>
      {question && <Button aria-label={`Open under Approvals: ${title}`} aria-describedby={name} onClick={() => go("Approvals", { question: transfer.id })}>Open under Approvals</Button>}
      {onCancel && <Button tone="danger" gate={can("transfer_cancel")} aria-haspopup="dialog" aria-label={`Cancel: ${title}`} aria-describedby={name} onClick={onCancel}>Cancel</Button>}
    </div>
    {open && source.transferFiles && <div id={panel}><Details transfer={transfer} /></div>}
  </li>;
}

// The record shows those that are over. A source without a record leaves them here.
const shownNow = (view: WorkspaceView, hasRecord: boolean) => (view.transfers ?? []).filter(transfer => !hasRecord || !isOver(transfer));

export function CurrentTransfers() {
  const { view, nameOf, source } = useWorkspace();
  // The dialog stays about its transfer, also when that one ends while the answer is on its way.
  const [ending, setEnding] = useState<TransferProgress | null>(null);
  const all = shownNow(view, !!source.transferRecord);
  const now = ending && view.transfers?.find(item => keyOf(item) === keyOf(ending)), over = !now || isOver(now);
  return <KeepFocus label="Transfers on their way" className="fi-block">
    {all.length ? <ul className="fi-list" aria-label="Transfers on their way">{all.map(transfer => <Row key={keyOf(transfer)} transfer={transfer} live={isOver(transfer) ? null : transfer}
      at={transfer.movedAt} onCancel={isOver(transfer) ? undefined : () => setEnding(transfer)} />)}</ul> : <Empty>No transfer is on its way now.{source.transferRecord && " One that waits for your answer or has not started yet stands in the record below."}</Empty>}
    <ActionDialog kind="transfer_cancel" open={ending !== null} onOpenChange={open => { if (!open) setEnding(null); }} tone="danger"
      title="Cancel this transfer" confirm="Cancel this transfer" leave="Let it go on"
      impact={(_, acted) => ending && <>
        <Facts rows={[["Transfer", <>{transferTitle(view, ending, nameOf)}<GivenName name={ending.name} /></>], ...now && !over ? [["So far", soFar(now)] as [string, string]] : []]} />
        {over && !acted ? <p className="callout" data-tone="warn">This transfer is over already. Nothing is left to cancel.</p> : <>
          {now?.direction === "out" && (now.state === "checking" || now.state === "outcome_unknown") ? <p>Everything was sent already. This computer stops waiting for the answer of {machineName(view, ending, nameOf)}, and the outcome stays unknown. The files may or may not have arrived there under their name.</p>
            : <p>The transfer ends on both computers, and the unfinished part is deleted. The original stays.</p>}
          {now?.state === "checking" && now.direction === "in" && <p>All of it is there already and is being checked. It can arrive before you cancel it.</p>}
          {view.machines.find(machine => machine.id === elsewhereOf(ending))?.connected === false && <p>{machineName(view, ending, nameOf)} is not connected now, so it hears of this when it is back.</p>}</>}
      </>}
      body={() => ending && !over ? { kind: "transfer_cancel", machine: ending.machine, transferId: ending.id } : null} />
  </KeepFocus>;
}

const lines = (count: number) => `${count.toLocaleString("en-GB")} ${count === 1 ? "line" : "lines"}`;

const clearedText = (cleared: { at: number; lines: number }) => `You cleared the record on ${moment(cleared.at)}. ${lines(cleared.lines)} ${cleared.lines === 1 ? "was" : "were"} removed.`;

// The view knows that a transfer ended before the record is read again, and also when that fails.
const ended = (line: ShownLine, now: TransferProgress | undefined): ShownLine => now && isOver(now) && (!isOver(line) || now.movedAt > line.since)
  ? { ...line, state: now.state, reason: now.reason, saidBy: now.saidBy ?? line.saidBy, since: now.movedAt } : line;

export function PastTransfers() {
  const { view, selection } = useWorkspace(), { record, online, old, more, reload } = useRecord();
  const above = new Set(shownNow(view, true).map(keyOf)), known = new Map(view.transfers?.map(item => [keyOf(item), item]));
  const { loading, problem, moreProblem, next, cleared } = record, shown = record.lines?.filter(line => !above.has(keyOf(line))).map(line => ended(shownLine(line), known.get(keyOf(line))));
  const lost = shown && selection.transfer !== null && !above.has(selection.transfer) && !shown.some(line => keyOf(line) === selection.transfer);
  if (!shown) return problem === null ? <p role="status" className="empty">Loading the record of transfers</p>
    : <div role="alert" className="callout fi-old" data-tone="danger"><p>The record of transfers could not be loaded. {problem}</p><Button onClick={reload}>Try again</Button></div>;
  const over = shown.some(isOver) || next !== null;
  return <>
    {old && <div role="status" className="callout fi-old" data-tone="warn"><p>{!online ? "The workspace service is not connected. This record may be old."
      : `The newest lines could not be loaded. ${problem}`}</p>
      <Button onClick={reload}>Try again</Button></div>}
    {lost && <p role="status" className="callout">{next === null ? "The transfer that you opened is not in the record any more." : "The transfer that you opened is not among the lines that are loaded. Load older ones to find it."}</p>}
    <p className="text-muted"><span aria-live="polite">{!shown.length ? "" : next === null ? `Showing all ${lines(shown.length)}.` : `Showing the newest ${lines(shown.length)}. Older ones are not loaded.`}</span>
      {loading === "newest" && <span> Loading the newest lines.</span>}</p>
    {shown.length ? <ol className="fi-list" aria-label="Record of transfers, newest first" aria-busy={loading !== null}>
      {shown.map(line => <Row key={line.seq} transfer={line} live={null} at={line.since} />)}</ol>
      : <Empty>{next === null ? `${above.size ? "The record has no other line." : "The record is empty."} Each transfer that a chat asks for gets one.` : "None of the lines that are loaded is over."}</Empty>}
    <KeepFocus label="Older transfers" className="fi-block">
      {moreProblem !== null && <div role="alert" className="callout" data-tone="danger"><p>Older lines could not be loaded. {moreProblem}</p></div>}
      {next !== null && <div><Button onClick={more} gate={online ? undefined : { available: false, reason: "Not connected to the workspace service." }}>
        {loading === "more" ? "Loading older lines" : moreProblem !== null ? "Try again" : "Load older lines"}</Button></div>}
    </KeepFocus>
    {cleared[0] && <p className="text-muted">{clearedText(cleared[0])}</p>}
    {cleared.length > 1 && <details className="text-muted"><summary>Cleared before that</summary>
      <ul className="fi-closed" aria-label="Earlier times that you cleared the record">{cleared.slice(1).map((item, at) => <li key={at}>{clearedText(item)}</li>)}</ul></details>}
    <p className="text-muted">Programs on this computer can change this record, so it proves nothing.</p>
    <div><ActionDialog kind="record_clear" title="Clear the record of transfers" trigger="Clear the record" confirm="Clear the record" tone="danger"
      blocked={over ? null : "Nothing in the record is over, so there is nothing to clear."}
      impact={() => <p>This removes the lines of all transfers that are over. What waits or runs stays, and no limit starts again. Files stay where they are.</p>}
      body={seen => ({ kind: "record_clear", policyVersion: seen.policyVersion })} /></div>
  </>;
}
