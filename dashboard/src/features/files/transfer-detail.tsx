// Everything about one transfer: where it lies here, what allowed it, its times, what each
// computer says about it, and its files in parts. Only for the page at this computer.
import { useId, type ReactNode } from "react";
import type { WorkspaceView } from "../../contracts";
import { Button, Facts, GivenName, Path, Unknown } from "../../components/ui";
import { moment } from "../../shared/format";
import { fileCount, sizeText } from "../../shared/questions";
import { shownPath, transferStates, type LeftOut, type NameParts, type TransferState } from "../../shared/transfer";
import type { AllowedBy, TransferFile } from "../../shared/transfer-record";
import { isOver, machineName, shownLine, stateWords, type AnyTransfer, type ShownLine } from "../../shared/transfers";
import { useWorkspace } from "../../shared/workspace";
import { KeepFocus } from "../history/keep-focus";
import { useDetail } from "./use-record";

export const byWords: Record<AllowedBy, string> = {
  folder: "An approved folder held all of it", once: "You allowed it once", added: "You allowed it and approved its folder"
};
export const leftWords: Record<LeftOut["reason"], string> = {
  link: "A link. What it leads to was not sent.",
  git_pointer: "A file that only says where a repository lies on the computer that sent."
};
// When it was first in each state.
export const timeWords: Record<TransferState, string> = { asked: "Asked", allowed: "Allowed", offered: "Offered", running: "Started", paused: "First paused", checking: "Check started",
  arrived: "Arrived", refused: "Refused", cancelled: "Cancelled", failed: "Failed", outcome_unknown: "Outcome unknown since" };
const programs = "Its settings can name programs that Git starts. Look at them before you use Git in this folder.";
// The mark comes also for a repository in a folder that is not named .git, see holdsGit() of the service.
const gitPlace = "in a .git folder or in a folder with another name";
// Of one that ended in another way than arrived, nothing here says that the folder went or came.
export function gitText({ direction, state }: Pick<ShownLine, "direction" | "state">) {
  const [now, arrived, other] = direction === "in" ? [`A Git repository comes with it, ${gitPlace}. ${programs}`, `A Git repository came with it, ${gitPlace}. ${programs}`, `It holds a Git repository, ${gitPlace}.`]
    : [`A Git repository goes with it, ${gitPlace}. Its whole history goes too, with any secret that was in an older version of a file.`,
      `A Git repository went with it, ${gitPlace}. Its whole history went too, with any secret that was in an older version of a file.`,
      `It holds a Git repository, ${gitPlace}, with its whole history. A secret can be in an older version of a file.`];
  return state === "arrived" ? arrived : isOver({ state }) ? other : now;
}
const inFolder = (name: NameParts) => name.map(shownPath).join("/");
const Digest = ({ children }: { children: string }) => <code className="fi-digest">{children}</code>;

type Row = [string, ReactNode];
function rows(view: WorkspaceView, { line, files }: { line: ShownLine; files: TransferFile[] }, nameOf: (id: string) => string): Row[] {
  const { path, by, askedThere, wordsOfChat: words, times, done, claimOfOther: claim, digest, direction, kind } = line, other = machineName(view, line, nameOf), over = isOver(line);
  return [
    [direction === "in" && path !== null ? "AgentRelay put it at" : "On this computer", path !== null ? <Path>{path}</Path> : kind === "files" && files.some(file => file.path !== null) ? "Each file has its own path, see below" : <Unknown>No path is recorded</Unknown>],
    ["Allowed by", by ? byWords[by] : direction === "out" ? "Nothing yet" : `${other} offered it. ${askedThere === undefined ? "Nothing is recorded about a yes of yours there."
      : `It says that ${askedThere ? "you said yes there" : "it did not have to ask you"}. Nothing on this computer can check that.`}`],
    ...direction === "out" ? [["The chat says", words === null ? <Unknown>It gave no reason</Unknown> : <span className="given"><bdi>{words}</bdi></span>] as Row] : [],
    ["Times", <ul className="fi-closed">{transferStates.filter(item => times[item] !== undefined).sort((a, b) => times[a]! - times[b]!)
      .map(item => <li key={item}>{timeWords[item]}: {moment(times[item]!)}</li>)}</ul>],
    // While it runs, its line above says how far it is.
    ...over ? [[direction === "out" ? "Sent from here" : "Arrived here", done ? `${fileCount(done.files)}, ${sizeText(done.bytes)}`
      : <Unknown>Nothing is recorded</Unknown>] as Row] : [],
    ...over || claim ? [[`${other} says`, claim ? <>{stateWords[claim.state][0]}, {fileCount(claim.files)}, {sizeText(claim.bytes)}, on {moment(claim.at)}
      {claim.digest !== null && done && done.digest !== null && (claim.digest === done.digest ? ". Its digest of the contents is the same as the one here" : ". Its digest of the contents is another one than the one here")}</>
      : <Unknown>It said nothing about how it ended</Unknown>] as Row] : [],
    ...over ? [["Digest of the contents", done?.digest ? <Digest>{done.digest}</Digest> : <Unknown>Not known</Unknown>] as Row] : [],
    ["Digest of the list", <Digest>{digest}</Digest>]
  ];
}

// The service writes the list of a folder only when the transfer starts. A list that was removed leaves its number of rows.
const neverListed = ({ rows, listKept }: ShownLine) => rows === 0 && !listKept;
function FileList({ line, files }: { line: ShownLine; files: TransferFile[] }) {
  return !line.listKept ? <p className="text-muted">{neverListed(line) ? "The list of files is written only when a transfer starts." : "The list of files was removed. Only the last 200 are kept."}</p>
    : <ul className="fi-files" tabIndex={0} aria-label="Files of this transfer">{files.map(({ n, kind, name, path, bytes }) => <li key={n}>
      <Path>{line.kind === "files" && path !== null ? path : inFolder(name)}</Path>{" "}
      <span className="text-muted">{kind === "folder" ? "Folder" : sizeText(bytes)}</span></li>)}</ul>;
}

export function Details({ transfer }: { transfer: AnyTransfer }) {
  const { view, nameOf } = useWorkspace(), title = useId();
  const { got, busy, failed, problem, more, again } = useDetail(transfer.machine, transfer.id, transfer.state);
  const line = got?.line && shownLine(got.line), left = got?.left ?? [];
  return <KeepFocus label="Details of this transfer" className="fi-details">
    {got && !line && <p role="status">This transfer is not in the record any more.</p>}
    {!got && busy && <p role="status" className="text-muted">Loading the details</p>}
    {got && line && <>
      {line.git && <p className="callout" data-tone="warn">{gitText(line)}</p>}
      <Facts rows={rows(view, { line, files: got.rows }, nameOf)} />
      {line.notSent !== undefined && <div>
        <h4 className="fi-small" id={title}>{line.notSent.toLocaleString("en-GB")} {line.notSent === 1 ? "thing" : "things"} left out</h4>
        {left.length > 0 ? <ul className="fi-files" aria-labelledby={title}>{left.map(({ parts, reason }, at) => <li key={at}>
          <GivenName name={inFolder(parts)} />{" "}<span className="text-muted">{leftWords[reason]}</span></li>)}</ul>
          : <p className="text-muted">{neverListed(line) ? "Their names are written together with the list of files." : "Their names went with the list of files."}</p>}
        {left.length > 0 && left.length < line.notSent && <p className="text-muted">Only the first {left.length.toLocaleString("en-GB")} are named here.</p>}</div>}
      <FileList line={line} files={got.rows} />
      {line.listKept && <p className="text-muted" aria-live="polite">{got.next === null ? line.rows === 1 ? "The only entry of the list is shown." : `All ${line.rows.toLocaleString("en-GB")} entries of the list are shown.`
        : `The first ${got.rows.length.toLocaleString("en-GB")} of ${line.rows.toLocaleString("en-GB")} entries are shown.`}</p>}
      {got.next !== null && !problem && <div><Button onClick={more}>{busy === "more" ? "Loading more files" : "Show more files"}</Button></div>}
    </>}
    {got && busy === "all" && <p className="text-muted">Loading the newest details</p>}
    {problem && <div role="alert" className="callout" data-tone="danger"><p>{!got ? "The details could not be loaded." : failed === "more" ? "More files could not be loaded." : "The newest details could not be loaded, so these may be old."} {problem}</p>
      <Button onClick={again}>Try again</Button></div>}
  </KeepFocus>;
}
