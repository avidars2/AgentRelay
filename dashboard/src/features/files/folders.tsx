// The approved folders of this computer (AR7): add one in two steps, change who may send, switch
// the secret check and remove. The service looks at the disk and decides.
import { useState, type FormEvent } from "react";
import type { ApprovedFolder, FolderLook, FolderUsers, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, Field } from "../../components/ui";
import { ago } from "../../shared/format";
import { fileCount, sizeText } from "../../shared/questions";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { canBeNamed, lookFor, losesCheck, sameUsers, takenOff, usersText } from "./model";
import { choiceOf, noChoice, UsersField, usersOf, type Choice } from "./users";

const stateText = {
  moved: "This path leads to another folder now, so nothing is sent from it. Remove it and add the right one.",
  away: "This folder is missing or cannot be read. Nothing is sent from it."
};
const checkOn = "Files from this folder are looked at for passwords and keys. One that looks like it holds a secret stops its whole transfer.";
const checkOff = "Files from this folder are sent without a look for passwords and keys. Folders for keys stay closed. The check still runs where another approved folder of the same chat covers the file and has it on.";

function Found({ look }: { look: FolderLook }) {
  const { closed, moreClosed } = look;
  return <Facts rows={[
    ["Folder", <><bdi className="fi-path">{look.path}</bdi>{look.path !== look.given && <span className="text-muted fi-line">The path that you typed leads here.</span>}</>],
    ["In it", <>{look.whole ? "" : "At least "}{fileCount(look.files)}, {sizeText(look.bytes)}{!look.whole && <span className="text-muted fi-line">AgentRelay stopped counting there.</span>}</>],
    ["Stays closed", closed.length ? <ul className="fi-closed">{closed.map(path => <li key={path}><bdi className="fi-path">{path}</bdi></li>)}
      {moreClosed > 0 && <li>{moreClosed.toLocaleString("en-GB")} more</li>}</ul> : "Nothing that AgentRelay found"]
  ]} />;
}

function AddFolder() {
  const { view, submit, can, nameOf } = useWorkspace();
  const [path, setPath] = useDraft("files.path", "");
  const [choice, setChoice] = useDraft<Choice>("files.users", noChoice);
  const [looking, setLooking] = useState(false);
  const [refused, setRefused] = useState<{ path: string; text: string } | null>(null);
  const typed = path.trim(), look = lookFor(view, typed), users = usersOf(choice), able = can("folder_look");
  async function find(event: FormEvent) {
    event.preventDefault();
    if (!typed || looking || !able.available) return;
    setLooking(true);
    setRefused(null);
    const outcome = await submit({ kind: "folder_look", path: typed });
    setLooking(false);
    if (outcome.status === "denied") setRefused({ path: typed, text: outcome.message });
  }
  return <section className="fi-add" aria-label="Add an approved folder">
    <h3 className="fi-small">Add a folder</h3>
    <form onSubmit={find}>
      <Field label="Full path of the folder" hint="Looking approves nothing. On a Mac the system may ask whether AgentRelay may use the folder.">
        <input type="text" value={path} maxLength={4_096} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={event => setPath(event.target.value)} /></Field>
      <Button type="submit" gate={!able.available ? able : typed ? undefined : { available: false, reason: "Type the full path of a folder first." }}>
        {looking ? "Looking" : "Look at the folder"}</Button>
    </form>
    <div role="status">{refused?.path === typed && !look && <p className="callout" data-tone="danger">{refused.text}</p>}
      {look && <p>Nothing is approved yet. Check what AgentRelay found, then choose who may send from it.</p>}</div>
    {look && <div className="fi-found">
      <Found look={look} />
      <UsersField choice={choice} onChange={setChoice} />
      <ActionDialog kind="folder_add" title="Approve this folder" confirm="Approve this folder" trigger="Approve this folder" triggerTone="primary"
        blocked={users ? null : "Choose who may send from this folder first."}
        impact={seen => {
          const shown = lookFor(seen, typed);
          return !shown || !users ? <p className="callout" data-tone="warn">This look at the folder is too old. Look at the folder again.</p> : <>
            <Found look={shown} />
            <Facts rows={[["Who may send", usersText(users, nameOf)]]} />
            <p>They can send what is in this folder to your other computers without asking you. Tier A still asks. This holds until you remove the folder.</p>
            <p>{checkOn}</p></>;
        }}
        body={seen => {
          const shown = lookFor(seen, typed);
          return shown && users ? { kind: "folder_add", lookId: shown.id, path: shown.path, users, policyVersion: seen.policyVersion } : null;
        }}
        onDone={outcome => { if (outcome.status === "confirmed") { setPath(undefined); setChoice(undefined); } }} />
    </div>}
  </section>;
}

type What = "users" | "secrets" | "remove";
const titles: Record<What, string> = { users: "Change who may send from this folder", secrets: "", remove: "Remove this folder" };
const find = (view: WorkspaceView, id: string) => view.approvedFolders?.find(item => item.id === id);

// after: who may send once this is saved. Absent: the entry is removed.
function Unchecked({ seen, entry, after }: { seen: WorkspaceView; entry: ApprovedFolder; after?: FolderUsers }) {
  const { around, inside } = losesCheck(seen.approvedFolders ?? [], entry, after ? takenOff(entry.users, after) : entry.users);
  return <>{around && <p className="callout" data-tone="warn">{after ? "Whoever you take off can then send its files without the check" : "Its files can then go without the check"}, because
      the folder around it has the check off.</p>}
    {inside.map(path => <p key={path} className="callout" data-tone="warn">{after && "Whoever you take off can then send files"}{!after && "Files"} in <bdi className="fi-path">{path}</bdi> {!after && "can then go "}without the check, because
      that folder has it off.</p>)}</>;
}

function Entry({ entry, start }: { entry: ApprovedFolder; start: (what: What) => void }) {
  const { view, nameOf, can } = useWorkspace();
  const { path, users, secrets, state, usedAt, addedAt } = entry;
  const label = (text: string) => `${text}: ${path}`;
  return <li className="fi-entry">
    <h3 className="fi-path"><bdi>{path}</bdi></h3>
    {state === "moved" || state === "away" ? <p className="callout" data-tone="danger">{stateText[state]}</p>
      : state === null && <p className="text-muted">Not looked at since AgentRelay started.</p>}
    <Facts rows={[["Who may send", usersText(users, nameOf)],
      ["Secret check", <Chip tone={secrets ? "ok" : "warn"}>{secrets ? "On" : "Off"}</Chip>],
      ["Last used", usedAt === null ? "Never" : ago(view, usedAt)], ["Added", ago(view, addedAt)]]} />
    <div className="fi-actions">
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
  const [choice, setChoice] = useState(noChoice);
  const [dropped, setDropped] = useState<string[]>([]);
  const folders = view.approvedFolders, able = can("folder_look");
  if (!folders) return <Empty>{able.available ? "Sending files is not connected to this workspace service." : able.reason}</Empty>;
  const start = (entry: ApprovedFolder, what: What) => {
    const old = choiceOf(entry.users), named = new Set(view.agents.filter(agent => canBeNamed(view, agent)).map(agent => agent.id));
    // The service takes no chat by name whose session is over, so it would refuse the whole change.
    setChoice({ ...old, agents: old.agents.filter(id => named.has(id)) });
    setDropped(old.agents.filter(id => !named.has(id)));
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
        return <>
          <Facts rows={[["Folder", <bdi className="fi-path">{entry.path}</bdi>], ["Now for", usersText(entry.users, nameOf)]]} />
          {what === "remove" && <><p>Removing it stops its transfers. The folder and its files stay on the disk.</p><Unchecked seen={seen} entry={entry} /></>}
          {what === "secrets" && <p>{turn === "on" ? checkOn : checkOff}</p>}
          {what === "users" && <>
            {!entry.secrets && <p className="callout" data-tone="warn">The secret check of this folder is off, also for those whom you add.</p>}
            {dropped.length > 0 && <p className="callout" data-tone="warn">{dropped.map(nameOf).join(", ")} {dropped.length === 1 ? "has" : "have"} no working session on this computer now. Saving takes {dropped.length === 1 ? "it" : "them"} off this folder.</p>}
            {users && <Unchecked seen={seen} entry={entry} after={users} />}</>}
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
