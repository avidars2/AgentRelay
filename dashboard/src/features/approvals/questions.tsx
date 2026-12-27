// A transfer that asks the operator (AR7): its row, its details and the answers. The service
// decides. Nothing here sends a file, and each path was cleaned by the service.
import { useEffect, useId, useState, type ReactNode } from "react";
import type { Outcome, TransferQuestion, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Facts, GivenName, Path, Unknown } from "../../components/ui";
import { ago, clockOn, moment } from "../../shared/format";
import { fileCount, givenName, openQuestions, questionTitle, sizeText, waitingCount, whyAsked } from "../../shared/questions";
import { addBars, outsideReasons } from "../../shared/transfer";
import { limitReached, noYes } from "../../shared/transfer-limit";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { count, selectionOf, waitingItems } from "./model";
import { Outdated } from "./parts";

// A folder with a .git folder is not approved with one answer. He adds it in the list, where he sees what is in it.
const canAdd = ({ add, git }: TransferQuestion) => git ? null : add;
const gitBar = "It holds a Git repository. Add it in the list of approved folders if you still want it.";
const barOf = ({ add, noAdd, git }: TransferQuestion) => git && (add || noAdd === "closed") ? gitBar : noAdd && addBars[noAdd];
const find = (view: WorkspaceView, id: string) => view.transferQuestions?.find(item => item.id === id);

// What is asked, in our words, with the name of the file or folder under it.
function Name({ question, id }: { question: TransferQuestion; id?: string }) {
  const name = givenName(question);
  return name === null ? null : <span id={id}><GivenName name={name} /></span>;
}

export function QuestionRow({ question, current, onOpen }: { question: TransferQuestion; current: boolean; onOpen: () => void }) {
  const { view, nameOf } = useWorkspace();
  return <button type="button" className="ap-row" aria-current={current ? "true" : undefined} onClick={onOpen}>
    <span className="ap-row-top"><Chip>Transfer</Chip><span className="text-muted">{ago(view, question.askedAt)}</span></span>
    <strong>{questionTitle(question, nameOf)}</strong>
    <Name question={question} />
    <span className="text-muted">{fileCount(question.files)}, {sizeText(question.bytes)}. {whyAsked(question).join(" ")}</span>
  </button>;
}

// A yes that nothing has started on. It asks nothing, but it can be taken back.
export function Allowed({ link }: { link: boolean }) {
  const { view, nameOf, go, select } = useWorkspace();
  const allowed = (view.transferQuestions ?? []).filter(question => question.state === "allowed");
  if (!allowed.length) return null;
  return <div className="ap-work">
    <h3 className="ap-label">Transfers that you allowed and that have not started ({allowed.length})</h3>
    <ul>{allowed.map(question => <li key={question.id}><button type="button" className="ap-link"
      onClick={() => link ? go("Approvals", { question: question.id }) : select({ question: question.id })}>
      {questionTitle(question, nameOf)}<Name question={question} /></button></li>)}</ul>
  </div>;
}

// Every place, because he may only say yes to what he saw.
function Places({ question }: { question: TransferQuestion }) {
  const { places, more, kind } = question;
  return <><ul className="ap-places">{places.map(({ path, given, outside, bytes, modifiedAt, otherName }) => <li key={path}>
    <Path>{path}</Path>
    {given !== null && <span className="text-muted">The chat named it as <Path>{given}</Path></span>}
    {kind !== "folder" && <span className="text-muted">{sizeText(bytes)}, changed {moment(modifiedAt)}{kind === "files" && outside && `. ${outsideReasons[outside]}`}</span>}
    {otherName && <span className="text-muted">This file has another name elsewhere on the disk, and AgentRelay cannot see where. It is sent as an ordinary file.</span>}
  </li>)}</ul>{more > 0 && <p className="callout" data-tone="warn">{fileCount(more)} more {more === 1 ? "is" : "are"} not shown.</p>}</>;
}

function rows(view: WorkspaceView, question: TransferQuestion, nameOf: (id: string) => string): [string, ReactNode][] {
  const { kind, files, bytes, modifiedAt, leftOut, notSent = 0, git, from, role, to, machine, reason, askedAt } = question;
  return [
    ["Asks because", whyAsked(question).join(" ")],
    [kind === "folder" ? "Folder" : kind === "files" ? "Files" : "File", <Places question={question} />],
    ["In all", <>{fileCount(files)}, {sizeText(bytes)}{kind !== "file" && modifiedAt !== null && `, last changed ${moment(modifiedAt)}`}
      {leftOut > 0 && `. ${fileCount(leftOut)} that the system made for itself ${leftOut === 1 ? "is" : "are"} left out`}</>],
    ...git ? [["Goes along", "A Git repository with its history, in a .git folder or in a folder with another name. The check for passwords and keys does not see into all of its files."] as [string, ReactNode]] : [],
    ...notSent > 0 ? [["Left out", `${notSent.toLocaleString("en-GB")} ${notSent === 1 ? "link or .git file. The other computer is told its name" : "links or .git files. The other computer is told their names"}.`] as [string, ReactNode]] : [],
    ["From", <><bdi>{nameOf(from)}</bdi>, {role}</>],
    ["To", <><bdi>{nameOf(to)}</bdi> on <bdi>{nameOf(machine)}</bdi></>],
    ["The chat says", reason === null ? <Unknown>It gave no reason</Unknown> : <span className="given"><bdi>{reason}</bdi></span>],
    ["Asked", ago(view, askedAt)]
  ];
}

type Choice = "once" | "folder" | "refuse" | "back";
const labels: Record<Choice, string> = { once: "Allow once", folder: "Allow and add the folder", refuse: "Refuse", back: "Take it back" };
const titles: Record<Choice, string> = { once: "Allow this transfer once", folder: "Allow this transfer and add its folder",
  refuse: "Refuse this transfer", back: "Take back your yes" };
type Result = { id: string; label: string; outcome: Exclude<Outcome, { status: "unknown" }> };
const noMore = "The chat is told. In this working session it cannot ask again for this place, or for one in it or around it. If you later approve a folder that holds this place, and the chat does not have that folder yet, it can send from there.";
const wasAllowed = "This is not waiting any more. The transfer may have started, or the yes ended.";
const notAll = "Not all files of this question are shown, so it cannot be allowed.";

function Impact({ seen, id, choice }: { seen: WorkspaceView; id: string; choice: Choice }) {
  const { nameOf, view } = useWorkspace();
  const question = find(seen, id);
  if (!question) return <p className="callout" data-tone="warn">This question is not waiting any more.</p>;
  const { role, from } = question, add = canAdd(question);
  if (choice === "back") return <>{find(view, id) ? <p>The transfer does not start.</p>
    : <p className="callout" data-tone="warn">{wasAllowed}</p>}<Places question={question} /><p>{noMore}</p></>;
  const others = openQuestions(seen).filter(item => item.from === from && item.id !== id).length;
  if (choice === "refuse") return <><p>{questionTitle(question, nameOf)}.</p><Places question={question} /><p>{noMore}</p>
    {others > 0 && <p>{nameOf(from)} has {others === 1 ? "another question that waits" : `${others} more questions that wait`}. The box below refuses {others === 1 ? "it" : "them"} too.</p>}</>;
  // What he adds stands first. A long list of files would push it out of sight.
  return <>
    {choice === "folder" && add && <>
      <Facts rows={[["Folder to add", <Path>{add.path}</Path>], ["In it", fileCount(add.files)], ["For", `The role ${role}`]]} />
      <p>Every chat of this computer with that role can then send from this folder without a question, but tier A still asks. Its
        secret check is on. If you want a folder above it, allow this once and add that one under Files.</p>
      <p>Files in this folder that you refused to one of these chats before can then be sent by it.</p></>}
    <Facts rows={rows(seen, question, nameOf)} />
    <p>Exactly this, as it is now, to this chat. A change before it starts needs a new answer.</p>
    <Outdated seen={seen} questionId={id} />
  </>;
}

export function QuestionDetail({ id }: { id: string }) {
  const { view, selection, select, go, notices, can, nameOf } = useWorkspace();
  const [result, setResult] = useDraft<Result | null>("approvals.question", null);
  // The dialog stays about its question, also when that one leaves the list while the answer is on its way.
  const [deciding, setDeciding] = useState<{ id: string; choice: Choice } | null>(null);
  const [silence, setSilence] = useState(false);
  // The last one that was seen as allowed. When it leaves, its transfer may have started.
  const [allowed, setAllowed] = useDraft<string | null>("approvals.allowed", null);
  const heading = useId();
  const question = find(view, id);
  useEffect(() => { if (question?.state === "allowed" && allowed !== id) setAllowed(id); });
  // The one shown by default is chosen, so no other one takes its place when it is answered.
  useEffect(() => { if (selection.question !== id) select({ question: id }); });
  const lost = notices.some(({ intent }) => (intent?.kind === "transfer_allow" || intent?.kind === "transfer_refuse") && intent.questionId === id);
  const next = waitingItems(view).find(item => item.question?.id !== id);
  const allow = can("transfer_allow"), bar = view.frozen ? "Everything is frozen. Resume before you allow a transfer."
    : limitReached(view.transferLimit) ? `${noYes} The button for it is under Agents.` : question && question.more > 0 ? notAll : null;
  const full = !view.frozen && limitReached(view.transferLimit);
  const gate = allow.available && bar ? { available: false as const, reason: bar } : allow;
  const refuse = can("transfer_refuse");
  // Of the chat that the dialog is about. No time ends the refusal of one without an end.
  const from = deciding && find(view, deciding.id)?.from, noEnd = view.agents.find(item => item.id === from)?.session?.expires === null;
  const start = (choice: Choice) => { setSilence(false); setDeciding({ id, choice }); };
  const choice = deciding?.choice ?? "refuse", isYes = choice === "once" || choice === "folder";
  return <div className="ap-detail">
    {lost && <p className="callout" data-tone="unknown"><strong>No answer yet.</strong> Your answer to this question may have
      counted. Check what stands here, then retry the same request from the notice.</p>}
    {result?.id === id && <div className="callout ap-result" data-tone={result.outcome.status === "confirmed" ? "ok" : "danger"}>
      <p>{result.outcome.status === "confirmed" ? <><strong>Confirmed by the service.</strong> {result.outcome.summary}</>
        : result.label === labels.back && !question ? <><strong>Your yes was not taken back.</strong> {wasAllowed}</>
        : <><strong>Refused by the service. Nothing was decided.</strong> {result.outcome.message}</>}
        <br /><span className="text-muted">Your decision: {result.label}</span></p>
      <Button tone="quiet" onClick={() => setResult(undefined)}>Dismiss</Button>
    </div>}
    {!question && <div className="ap-panel">
      <p>{allowed === id && !(result?.id === id && result.outcome.status === "confirmed") ? wasAllowed : "This question is not waiting any more."}</p>
      {next ? <div className="ap-actions"><Button onClick={() => select(selectionOf(next))}>
          Show the next of {count(waitingCount(view), "request")}</Button></div>
        : <p className="text-muted">Nothing else waits for your decision.</p>}
    </div>}
    {question && <article className="ap-panel ap-request" aria-labelledby={`${heading} ${heading}-name`}>
      <div className="ap-request-head"><Chip>Transfer</Chip>
        <h3 id={heading} className="ap-heading">{questionTitle(question, nameOf)}</h3></div>
      <Name question={question} id={`${heading}-name`} />
      {question.state === "allowed" && <p className="callout" data-tone="ok">You allowed this. If it has not started
        by {clockOn(view, question.ends)}, the yes ends.</p>}
      <Facts rows={rows(view, question, nameOf)} />
      {question.state === "allowed" ? <div className="ap-actions">
        <Button tone="danger" gate={refuse} aria-haspopup="dialog" onClick={() => start("back")}>{labels.back}</Button></div> : <>
        {barOf(question) && <p className="text-muted">You cannot add its folder with this answer. {barOf(question)}</p>}
        {full && <p className="callout" data-tone="warn">{noYes} Until then you can only refuse.{" "}
          <button type="button" className="ap-link" onClick={() => go("Agents")}>Open Agents</button></p>}
        <p className="text-muted">Without an answer the question ends at {clockOn(view, question.ends)}.</p>
        <div className="ap-actions">
          <Button tone="primary" gate={gate} aria-haspopup="dialog" onClick={() => start("once")}>{labels.once}</Button>
          {canAdd(question) && <Button gate={gate} aria-haspopup="dialog" onClick={() => start("folder")}>{labels.folder}</Button>}
          <Button tone="danger" gate={refuse} aria-haspopup="dialog" onClick={() => start("refuse")}>{labels.refuse}</Button>
        </div></>}
    </article>}
    <ActionDialog kind={isYes ? "transfer_allow" : "transfer_refuse"} open={deciding !== null}
      onOpenChange={open => { if (!open) setDeciding(null); }} title={titles[choice]} confirm={labels[choice]} tone={isYes ? "primary" : "danger"}
      blocked={isYes ? bar : null}
      impact={seen => deciding && <Impact seen={seen} id={deciding.id} choice={choice} />}
      body={seen => {
        const now = deciding && find(seen, deciding.id);
        if (!now) return null;
        if (!isYes) return { kind: "transfer_refuse", questionId: now.id, silence: choice === "refuse" && silence };
        if (choice === "folder" && !canAdd(now)) return null;
        return { kind: "transfer_allow", questionId: now.id, questionVersion: now.version, add: choice === "folder" ? now.add!.path : null, policyVersion: seen.policyVersion };
      }}
      onDone={outcome => { if (deciding) setResult(outcome.status === "unknown" ? undefined : { id: deciding.id, label: labels[choice], outcome }); }}>
      {choice === "refuse" && <label className="check"><input type="checkbox" checked={silence} onChange={event => setSilence(event.target.checked)} />
        Refuse all further questions about files from this chat{noEnd ? ". Its working session has no end, so this lasts until you revoke it" : " in this working session"}</label>}
    </ActionDialog>
  </div>;
}
