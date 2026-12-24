// Which Codex program of this computer wakes a chat, and where it was found.
import type { Agent, CodexProgram, CodexSearch } from "../../contracts";
import { useWorkspace } from "../../shared/workspace";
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
  return <span className="text-muted">Codex program for its wakes: <code>{visible(used.program)}</code>. {places[used.from]}. {why}</span>;
}

export function CodexPrograms({ search: { programs, refused, unchecked } }: { search: CodexSearch }) {
  const { nameOf } = useWorkspace();
  const named = programs[0]?.from === "named";
  return <span className="agent-stack">
    {programs.length === 0 && <span className="agent-why">No Codex program that AgentRelay may start was found, so no
      Codex chat can be woken. Install Codex, or start the dashboard with <code>--codex</code> and the full path of the program.</span>}
    {programs.length > 0 && <ul className="agent-texts" aria-label="Codex programs that wake chats">{programs.map(item =>
      <li key={item.program}><code>{visible(item.program)}</code>
        <span className="text-muted">{places[item.from]}. {named ? "Its version was not looked up." : item.version === null ? "Version not known." : `Version ${item.version}.`}</span>
        {!!item.blockedBy?.length && <span className="agent-why">Not started now: {item.blockedBy.map(nameOf).join(", ")} {
          item.blockedBy.length === 1 ? "says it works" : "say they work"} in its folder, or in that of the program that runs it, or in the whole
          home folder. A chat could change it there. This ends when you revoke that access. Or start the dashboard with <code>--codex</code> and
          the full path of a program elsewhere.</span>}</li>)}</ul>}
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
