// Which Codex program of this computer wakes a chat, and where it was found.
import type { Agent, CodexProgram, CodexSearch } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Outdated } from "./parts";
import { visible } from "./reach";

const places: Record<CodexProgram["from"], string> = {
  named: "Named when the dashboard was started", path: "Found on the PATH",
  vscode: "Found in the Codex extension of VS Code", "vscode-insiders": "Found in the Codex extension of VS Code Insiders"
};

// Beside how text reaches the chat. Nothing for a chat that no program wakes.
export function WakeProgram({ agent: { wakeProgram: used } }: { agent: Agent }) {
  if (!used) return null;
  const why = used.from === "named" ? "You named it, so it wakes every Codex chat."
    : used.insteadOf !== undefined ? `It takes the place of ${visible(used.insteadOf)}, which is not started now because of the folder of a chat. See Waking and chains.${
      used.fits ? "" : " It does not have the version that this chat says, or its version is not known."}`
    : used.fits ? "It has the version that this chat says it has."
    : "No program was found with the version that this chat says, so the first one of the list is used.";
  return <span className="text-muted">Codex program for its wake-ups: <code>{visible(used.program)}</code>. {places[used.from]}. {why}</span>;
}

type Folder = NonNullable<CodexSearch["folders"]>[number];
// A folder that keeps a program from being started, and the way to end that.
function FolderOfChat({ item: { folder, here, chats } }: { item: Folder }) {
  const names = chats.map(({ id, name }) => visible(name ?? id)).join(", ");
  return <li><code>{visible(folder)}</code>
    <span className="text-muted">{names} {here ? "says it works here." : "said it worked here."}</span>
    {here ? <span className="text-muted">It can be removed when no chat works here any more.</span>
      : <ActionDialog kind="forget_folder" title="Remove a folder of a chat" confirm="Remove the folder" tone="danger" trigger="Remove this folder" triggerTone="quiet"
        triggerLabel={`Remove the folder ${visible(folder)}`}
        impact={seen => {
          const blocked = seen.waking?.codex?.programs.filter(item => item.blockedBy?.includes(folder)) ?? [];
          return <>
            <p><strong>Look at the program first.</strong> A chat that worked here could have put it there or changed it. After this
              AgentRelay starts it with your rights to wake a Codex chat, unless another folder still keeps it.</p>
            <p>Folder: <code>{visible(folder)}</code></p>
            <ul>{blocked.map(item => <li key={item.program}><code>{visible(item.program)}</code>, or the program that runs it</li>)}</ul>
            <Outdated seen={seen} />
          </>;
        }}
        body={seen => ({ kind: "forget_folder", folder, policyVersion: seen.policyVersion })} />}</li>;
}

export function CodexPrograms({ search: { programs, refused, unchecked, folders = [] } }: { search: CodexSearch }) {
  const named = programs[0]?.from === "named";
  // Only on Windows, and only where no other program was found.
  const launcher = refused.some(item => item.launcher);
  return <span className="agent-stack">
    {programs.length === 0 && <span className="agent-why">No Codex program that AgentRelay may start was found, so no
      Codex chat can be woken. {launcher ? "Start" : "Install Codex, or start"} the dashboard
      with <code>--codex</code> and the full path of the program.{launcher && " It has to be a codex.exe. The package of npm may hold one."}</span>}
    {programs.length > 0 && <ul className="agent-texts" aria-label="Codex programs that wake chats">{programs.map(item =>
      <li key={item.program}><code>{visible(item.program)}</code>
        <span className="text-muted">{places[item.from]}. {named ? "Its version was not looked up." : item.version === null ? "Version not known." : `Version ${item.version}.`}</span>
        {!!item.blockedBy?.length && <span className="agent-why">Not started now. It, or the program that runs it, is in a folder where a chat works or has
          worked.</span>}</li>)}</ul>}
    {folders.length > 0 && <>
      <span className="agent-why">A chat could have put a program into the folders below or changed it, so AgentRelay starts none from there, also after you
        revoke that access. To wake Codex chats all the same, start the dashboard with <code>--codex</code> and the full path of a program elsewhere.</span>
      <ul className="agent-texts" aria-label="Folders of chats that keep a program from being started">{folders.map(item => <FolderOfChat key={item.folder} item={item} />)}</ul></>}
    {unchecked && !named && <span className="agent-why">On Windows AgentRelay cannot check who owns these programs or who may change them.
      Another user of this computer could place a codex.exe in a folder of the PATH that is open to all. To be sure, start the dashboard
      with <code>--codex</code> and the full path.</span>}
    {refused.length > 0 && <ul className="agent-texts" aria-label="Codex programs that are not used">{refused.map(item =>
      <li key={item.program}><code>{visible(item.program)}</code>
        <span className="agent-why">{places[item.from]}, but not used. {item.why}</span></li>)}</ul>}
    {programs.length > 1 && <span className="text-muted">A chat is woken by the program of its own version, otherwise by the
      first one here. The details of each chat name it.</span>}
    {!named && <span className="text-muted">To use another one for every chat, start the dashboard with <code>--codex</code> and its full path.</span>}
  </span>;
}
