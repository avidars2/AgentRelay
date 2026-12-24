// Which Codex program of this computer wakes a chat, and where it was found.
import type { Agent, CodexProgram, CodexSearch } from "../../contracts";
import { visible } from "./reach";

const places: Record<CodexProgram["from"], string> = {
  named: "Named when the dashboard was started", path: "Found on the PATH",
  vscode: "Found in the Codex extension of VS Code", "vscode-insiders": "Found in the Codex extension of VS Code Insiders"
};

// Beside how text reaches the chat. Nothing for a chat that no program wakes.
export function WakeProgram({ agent: { wakeProgram: used } }: { agent: Agent }) {
  if (!used) return null;
  const why = used.from === "named" ? "You named it, so it wakes every Codex chat."
    : used.fits ? "It has the version that this chat says it has."
    : "No program was found with the version that this chat says, so the first one of the list is used.";
  return <span className="text-muted">Codex program for its wakes: <code>{visible(used.program)}</code>. {places[used.from]}. {why}</span>;
}

export function CodexPrograms({ search: { programs, refused } }: { search: CodexSearch }) {
  const named = programs[0]?.from === "named";
  return <span className="agent-stack">
    {programs.length === 0 && <span className="agent-why">No Codex program that AgentRelay may start was found, so no
      Codex chat can be woken. Install Codex, or start the dashboard with <code>--codex</code> and the full path of the program.</span>}
    {programs.length > 0 && <ul className="agent-texts" aria-label="Codex programs that wake chats">{programs.map(item =>
      <li key={item.program}><code>{visible(item.program)}</code>
        <span className="text-muted">{places[item.from]}. {named ? "Its version was not looked up." : item.version === null ? "Version not known." : `Version ${item.version}.`}</span></li>)}</ul>}
    {refused.length > 0 && <ul className="agent-texts" aria-label="Codex programs that are not used">{refused.map(item =>
      <li key={item.program}><code>{visible(item.program)}</code>
        <span className="agent-why">{places[item.from]}, but not used. {item.why}</span></li>)}</ul>}
    {programs.length > 1 && <span className="text-muted">A chat is woken by the program of its own version, otherwise by the
      first one here. The details of each chat name it.</span>}
    {!named && <span className="text-muted">To use another one for every chat, start the dashboard with <code>--codex</code> and its full path.</span>}
  </span>;
}
