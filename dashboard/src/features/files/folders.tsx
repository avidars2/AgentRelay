// The approved folders of this computer (AR7): add one in two steps, change who may send, switch
// the secret check and remove. The service looks at the disk and decides.
import { useState, type FormEvent, type ReactNode } from "react";
import type { ApprovedFolder, FolderLook, FolderUsers, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, Field, Path } from "../../components/ui";
import { ago } from "../../shared/format";
import { fileCount, sizeText } from "../../shared/questions";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { isGit, lookFor, losesCheck, roleIn, sameUsers, someoneOnly, usersText } from "./model";
import { choiceOf, Ended, noChoice, UsersField, useRunning, usersOf, type Choice } from "./users";

const stateText = {
  moved: ["this path led to another folder", "If you want that folder, remove this entry and add the right one."],
  away: ["this folder was missing or could not be read", ""]
};
const checkOn = "Files from this folder are looked at for passwords and keys. One that looks like it holds a secret stops its whole transfer. The check does not see into the stored history of a repository, so a key that was committed once can go along in a .git folder. A repository can also lie in a folder with another name. It goes along in the same way, but AgentRelay does not name it when it looks at a folder here.";
const stopsAtPiece = "One that runs stops at its next piece. What the other computer already has stays there as an unfinished part, which is deleted after seven days.";
const checkOff = "Files from this folder are sent without a look for passwords and keys. Folders for keys stay closed. The check still runs where another approved folder of the same chat covers the file and has it on.";

function Found({ look }: { look: FolderLook }) {
  const { moreClosed } = look, git = look.closed.filter(isGit), closed = look.closed.filter(path => !isGit(path));
  return <Facts rows={[
    ["Folder", <><Path>{look.path}</Path>{look.path !== look.given && <span className="text-muted fi-line">The path that you typed leads here.</span>}</>],
    ["In it", <>{look.whole ? "" : "At least "}{fileCount(look.files)}, {sizeText(look.bytes)}{!look.whole && <span className="text-muted fi-line">AgentRelay stopped counting there.</span>}</>],
    ...git.length ? [["Goes along", <><ul className="fi-closed">{git.map(path => <li key={path}><Path>{path}</Path></li>)}</ul>
      <span className="text-muted fi-line">The history of a repository. It goes along when the folder around it is sent, and what is in it is not counted above. If it is a file or a link, it is left out.</span></>] as [string, ReactNode]] : [],
    ["Stays closed", closed.length || moreClosed ? <ul className="fi-closed">{closed.map(path => <li key={path}><Path>{path}</Path></li>)}
      {moreClosed > 0 && <li>{moreClosed.toLocaleString("en-GB")} more, not named here. A .git folder among them goes along all the same.</li>}</ul> : "Nothing that AgentRelay found"]
  ]} />;
}

function AddFolder() {
  const { view, submit, can, nameOf } = useWorkspace();
  const [path, setPath] = useDraft("files.path", "");
  const [chosen, setChoice] = useDraft<Choice>("files.users", noChoice);
  const { choice, ended, forget } = useRunning(chosen, setChoice);
  const [looking, setLooking] = useState(false);
  const [refused, setRefused] = useState<{ path: string; text: string; before: string | undefined } | null>(null);
  const typed = path.trim(), found = lookFor(view, typed);
  // A refused look is the newer answer, so the older result goes with its button.
  const no = refused?.path === typed && (!found || found.id === refused.before) ? refused : null, look = no ? null : found;
  const users = usersOf(choice), able = can("folder_look");
  async function find(event: FormEvent) {
    event.preventDefault();
    if (!typed || looking || !able.available) return;
    setLooking(true);
    setRefused(null);
    const before = view.folderLook?.id;
    const outcome = await submit({ kind: "folder_look", path: typed });
    setLooking(false);
    if (outcome.status === "denied") setRefused({ path: typed, text: outcome.message, before });
  }
  return <section className="fi-add" aria-label="Add an approved folder">
    <h3 className="fi-small">Add a folder</h3>
    <form onSubmit={find}>
      <Field label="Full path of the folder" hint="Looking approves nothing. On a Mac the system may ask whether AgentRelay may use the folder.">
        <input type="text" value={path} maxLength={4_096} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={event => setPath(event.target.value)} /></Field>
      <Button type="submit" gate={!able.available ? able : typed ? undefined : { available: false, reason: "Type the full path of a folder first." }}>
        {looking ? "Looking" : "Look at the folder"}</Button>
    </form>
    <div role="status">{no && <p className="callout" data-tone="danger">{no.text}</p>}
      {look && <p>Nothing is approved yet. Check what AgentRelay found, then choose who may send from it.</p>}</div>
    {look && <div className="fi-found">
      <Found look={look} />
      <UsersField choice={choice} onChange={setChoice} />
      <Ended chats={ended} />
      <ActionDialog kind="folder_add" title="Approve this folder" confirm="Approve this folder" trigger="Approve this folder" triggerTone="primary"
        blocked={users ? null : "Choose who may send from this folder first."}
        impact={seen => {
          const shown = lookFor(seen, typed);
          return !shown ? <p className="callout" data-tone="warn">This look at the folder is too old. Look at the folder again.</p> : <>
            <Facts rows={[["Who may send", users ? <bdi>{usersText(users, nameOf)}</bdi> : "Nobody is chosen"]]} />
            <Ended chats={ended} />
            <Found look={shown} />
            <p>They can send what is in this folder to your other computers without asking you. Tier A still asks. This holds until you remove the folder.</p>
            <p>Files in this folder that you refused to one of these chats before can then be sent by it.</p>
            <p>{checkOn}</p></>;
        }}
        body={seen => {
          const shown = lookFor(seen, typed);
          return shown && users ? { kind: "folder_add", lookId: shown.id, path: shown.path, users, policyVersion: seen.policyVersion } : null;
        }}
        onDone={outcome => { if (outcome.status === "confirmed") { setPath(undefined); setChoice(undefined); forget(); } }} />
    </div>}
  </section>;
}

type What = "users" | "secrets" | "remove";
const titles: Record<What, string> = { users: "Change who may send from this folder", secrets: "", remove: "Remove this folder" };
const find = (view: WorkspaceView, id: string) => view.approvedFolders?.find(item => item.id === id);

// after: who may send once this is saved. Null: the entry is removed. From the view of now: the
// service refuses neither action when another entry changed after the dialog was opened.
function Unchecked({ entry, after }: { entry: ApprovedFolder; after: FolderUsers | null }) {
  const { view } = useWorkspace(), open = losesCheck(view.approvedFolders ?? [], entry, after, roleIn(view));
  return open.length ? <div className="callout" data-tone="warn">
    <p>{after ? "Someone whom you take off can then send files in this folder" : "Files in this folder can then go"} without the check for passwords and keys. {open.length === 1
      ? "Another approved folder around it or in it has" : "Other approved folders around it or in it have"} that check off:</p>
    <ul className="fi-closed">{open.map(path => <li key={path}><Path>{path}</Path></li>)}</ul></div> : null;
}
function Entry({ entry, start }: { entry: ApprovedFolder; start: (what: What) => void }) {
  const { view, nameOf, can, submit } = useWorkspace();
  const { path, users, secrets, state, lookedAt, usedAt, addedAt } = entry;
  const wrong = state === "moved" || state === "away" ? stateText[state] : null;
  const label = (text: string) => `${text}: ${path}`;
  // Two presses are one look.
  const [looking, setLooking] = useState(false);
  async function again() {
    if (looking) return;
    setLooking(true);
    await submit({ kind: "folder_check", folderId: entry.id });
    setLooking(false);
  }
  return <li className="fi-entry">
    <h3><Path>{path}</Path></h3>
    {wrong ? <p className="callout" data-tone="danger">When AgentRelay last looked{lookedAt !== null && `, ${ago(view, lookedAt)}`}, {wrong[0]}. It looks again before each use. {wrong[1]}</p>
      : state === null && <p className="text-muted">Not looked at since AgentRelay started.</p>}
    <Facts rows={[["Who may send", <bdi>{usersText(users, nameOf)}</bdi>],
      ["Secret check", <Chip tone={secrets ? "ok" : "warn"}>{secrets ? "On" : "Off"}</Chip>],
      ["Last used", usedAt === null ? "Never" : ago(view, usedAt)], ["Added", ago(view, addedAt)]]} />
    <div className="fi-actions">
      {state !== "works" && <Button gate={can("folder_check")} aria-label={label("Look again")} onClick={() => void again()}>{looking ? "Looking" : "Look again"}</Button>}
      <Button gate={can("folder_users")} aria-haspopup="dialog" aria-label={label("Change who may send")} onClick={() => start("users")}>Change who may send</Button>
      <Button gate={can("folder_secrets")} aria-haspopup="dialog" aria-label={label(`Turn the secret check ${secrets ? "off" : "on"}`)} onClick={() => start("secrets")}>
        Turn the secret check {secrets ? "off" : "on"}</Button>
      <Button tone="danger" gate={can("folder_remove")} aria-haspopup="dialog" aria-label={label("Remove")} onClick={() => start("remove")}>Remove</Button>
    </div>
  </li>;
}

export function ApprovedFolders() {
  const { view, can, nameOf } = useWorkspace();
  // The dialog stays about its entry, also when that one leaves the list while the answer is on its way.
  const [acting, setActing] = useState<{ id: string; what: What; on: boolean } | null>(null);
  const [chosen, setChoice] = useState(noChoice);
  const { choice, ended, forget } = useRunning(chosen, setChoice);
  const folders = view.approvedFolders, able = can("folder_look");
  if (!folders) return <Empty>{able.available ? "Sending files is not connected to this workspace service." : able.reason}</Empty>;
  const start = (entry: ApprovedFolder, what: What) => {
    forget();
    setChoice(choiceOf(entry.users));
    setActing({ id: entry.id, what, on: !entry.secrets });
  };
  const what = acting?.what ?? "remove", users = usersOf(choice), turn = acting?.on ? "on" : "off";
  return <>
    {folders.length ? <ul className="fi-list" aria-label="Approved folders">{folders.map(entry => <Entry key={entry.id} entry={entry} start={next => start(entry, next)} />)}</ul>
      : <Empty>No folder is approved. A chat asks you for each file that it wants to send.</Empty>}
    <AddFolder />
    <ActionDialog kind={`folder_${what}`} open={acting !== null} onOpenChange={open => { if (!open) setActing(null); }}
      title={what === "secrets" ? `Turn the secret check ${turn}` : titles[what]} tone={what === "remove" || what === "secrets" && turn === "off" ? "danger" : "primary"}
      confirm={what === "users" ? "Save who may send" : what === "secrets" ? `Turn it ${turn}` : "Remove this folder"}
      impact={(seen, acted) => {
        const entry = acting && find(seen, acting.id), now = acting && find(view, acting.id);
        if (!entry) return <p className="callout" data-tone="warn">This folder is not in the list of approved folders any more.</p>;
        const named = entry.users.kind === "named" ? entry.users.agents : [], dropped = ended.filter(chat => named.includes(chat.id));
        return <>
          <Facts rows={[["Folder", <Path>{entry.path}</Path>], ["Now for", <bdi>{usersText(entry.users, nameOf)}</bdi>]]} />
          {what === "remove" && <><p>A transfer from it ends, also one that runs, unless another approved folder of that chat holds its files. {stopsAtPiece}</p>
            <p>The folder and its files stay on the disk.</p><Unchecked entry={now ?? entry} after={null} /></>}
          {what === "secrets" && <p>{turn === "on" ? checkOn : checkOff}</p>}
          {what === "users" && <>
            {!entry.secrets && <p className="callout" data-tone="warn">The secret check of this folder is off, also for those whom you add.</p>}
            {dropped.length > 0 && <p className="callout" data-tone="warn"><bdi>{dropped.map(chat => chat.name).join(", ")}</bdi> {dropped.length === 1 ? "has" : "have"} no working session on this computer now. Saving takes {dropped.length === 1 ? "it" : "them"} off this folder.</p>}
            <Ended chats={ended.filter(chat => !named.includes(chat.id))} />
            {users && someoneOnly(entry.users, users, roleIn(view)) && <p>For someone whom you take off, a transfer from this folder ends, also one that runs,
              unless another approved folder of that chat holds its files. {stopsAtPiece}</p>}
            {users && someoneOnly(users, entry.users, roleIn(view)) && <p>Whoever you add can then also send files in this folder that you refused to it before.</p>}
            {users && <Unchecked entry={now ?? entry} after={users} />}</>}
          {what !== "remove" && !acted && (now?.version !== entry.version || view.policyVersion !== seen.policyVersion) && !(what === "secrets" && turn === "on") &&
            <p className="callout" data-tone="warn">This changed after you opened it. The service refuses an action that is built on the old state. Open it again to see the current one.</p>}
        </>;
      }}
      body={seen => {
        const entry = acting && find(seen, acting.id);
        if (!entry) return null;
        const named = { folderId: entry.id, folderVersion: entry.version, policyVersion: seen.policyVersion };
        return what === "remove" ? { kind: "folder_remove", folderId: entry.id }
          : what === "secrets" ? { kind: "folder_secrets", ...named, enabled: acting.on }
          : users && !sameUsers(users, entry.users) ? { kind: "folder_users", ...named, users } : null;
      }}>
      {what === "users" && <UsersField choice={choice} onChange={setChoice} />}
    </ActionDialog>
  </>;
}
