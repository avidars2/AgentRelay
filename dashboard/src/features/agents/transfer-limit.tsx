// The limit of transfers in a row (AR7): how many are counted, whom it stopped, and another number.
import { useState } from "react";
import type { StoppedTransfer } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Field } from "../../components/ui";
import { ago } from "../../shared/format";
import { goThere, limitReached, stoppedText, transfers } from "../../shared/transfer-limit";
import { useWorkspace } from "../../shared/workspace";
import { Outdated } from "./parts";
import { wholeNumber } from "./reach";

// Also with the comma that the hint has: 1,000.
const typed = (text: string) => wholeNumber(/^\d{1,3}(,\d{3})+$/.test(text) ? text.replaceAll(",", "") : text);

// As many as the service keeps.
const mostKept = 50, rowsShown = 5;
export function StoppedTransfers({ rows }: { rows: StoppedTransfer[] }) {
  const { view, nameOf } = useWorkspace();
  const line = (row: StoppedTransfer) => <li key={JSON.stringify([row.where, row.machine, row.from, row.to])}>
    {stoppedText(view, row, nameOf)} {ago(view, row.at)}.{row.where === "there" && ` ${goThere}`}</li>;
  return <>
    <ul className="agent-plain" aria-label="Transfers that a limit stopped">{rows.slice(0, rowsShown).map(line)}</ul>
    {rows.length > rowsShown && <details className="agent-more"><summary>{rows.length - rowsShown} more</summary>
      <ul className="agent-plain">{rows.slice(rowsShown).map(line)}</ul></details>}
    <p className="agent-hint">Each pair of chats stands here once, with its first transfer that was stopped.{rows.length >= mostKept && " There can be more of them."}</p>
  </>;
}

// The section with the limits is far down. An alert leads to this page, so its top says where to look.
export function StoppedAbove() {
  const { view } = useWorkspace();
  const stopped = !!view.transferLimit?.stopped.length;
  if (!stopped && !limitReached(view.transferLimit)) return null;
  const show = () => {
    const place = document.getElementById("agent-waking");
    place?.scrollIntoView?.({ block: "start" });
    place?.focus({ preventScroll: true });
  };
  return <div className="callout" data-tone="warn"><p><strong>{stopped ? "A limit stopped transfers between your computers." : "The limit of transfers in a row is reached."}</strong> “Waking
    and chains”, further down this page, says {stopped && "whose and "}what helps.</p><Button onClick={show}>Show it</Button></div>;
}

export function TransferLimitRow() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { transferLimit } = view;
  if (!transferLimit) return null;
  const limit = typed(text);
  return <span className="agent-stack">
    <span>{transferLimit.count.toLocaleString("en-GB")} of {transfers(transferLimit.limit)} in a row{limitReached(transferLimit) && <> <Chip tone="warn">Reached</Chip></>}</span>
    {limitReached(transferLimit) && <span className="agent-why">No other transfer starts until you write to an agent, resume one, or let them go on.</span>}
    <ActionDialog kind="transfer_limit" title="Change the limit of transfers" confirm="Save the limit" trigger="Change the limit of transfers" triggerTone="quiet"
      impact={seen => {
        const now = seen.transferLimit ?? transferLimit, range = `whole number from 1 to ${now.most.toLocaleString("en-GB")}.`;
        const same = limit === now.limit, fits = limit !== null && limit <= now.most && !same;
        return <>
          <p>Chats of this computer may take part in this many transfers in a row, sent and received together. Then none starts until
            you write to an agent, resume one, or let them go on. Now it is {now.limit.toLocaleString("en-GB")}. Another computer counts for itself.</p>
          <Field label="Most transfers in a row" hint={`A ${range}`}>
            <input inputMode="numeric" value={text} maxLength={7} required autoComplete="off" onChange={event => setText(event.target.value)} /></Field>
          {text !== "" && !fits && <p className="agent-why" role="status">{same ? "That is the number now." : `Choose a ${range}`}</p>}
          {fits && limit <= now.count && <p className="callout" data-tone="warn" role="status">{transfers(now.count)} {now.count === 1 ? "is" : "are"} counted
            already. With this number no other one starts until you let them go on. Those that run go on.</p>}
          <p>A new number does not start the count again.{fits && limit > now.limit && limit > now.count && now.stopped.some(row => row.where === "here") &&
            " Those that the limit of this computer stopped can ask again."}</p>
          <Outdated seen={seen} />
        </>;
      }}
      body={seen => limit === null || limit > (seen.transferLimit ?? transferLimit).most || limit === seen.transferLimit?.limit ? null : { kind: "transfer_limit", limit, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}
