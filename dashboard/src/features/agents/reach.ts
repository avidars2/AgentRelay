// How text reaches an agent, in words. What a client says about itself is
// always worded as its own claim. The service decides which way applies.
import type { Agent, Claims, Message, Reach, WakeCount, WorkspaceView } from "../../contracts";
import { count } from "./model";

const clients: Record<Claims["client"], string> = {
  "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", other: "another client"
};
export const saysItIs = ({ client, version }: Claims) =>
  `Says it is ${clients[client]}${version === null ? "" : ` ${version}`}`;

export const wayText: Record<Reach["way"], string> = {
  "wakes": "When a text waits, its client starts a turn by itself.",
  "wakes while it listens": "When a text waits, its client starts a turn by itself, but only while the chat keeps " +
    "listening. A restart of the chat ends that, until you ask it to listen again.",
  "at the next turn": "It reads what waits when its next turn starts.",
  "listens": "It keeps a turn open and waits for text in it.",
  "on request": "It reads what waits when you ask the chat to look."
};
export const codexNote = "The notice that wakes it appears in the Codex chat as if you had typed it.";

const outcomes: Record<WakeCount["outcome"], string> = {
  read: "read", asked: "not answered yet", unread: "not read", refused: "refused"
};
const routes: Record<WakeCount["route"], string> = {
  "claude-code": "the Claude Code plugin", codex: "the Codex queue", listen: "the listen tool"
};
// One line for each day and route, newest first.
export function wakeLines(days: WakeCount[]) {
  const lines = new Map<string, WakeCount[]>();
  for (const row of days) {
    const key = `${row.day} ${row.route}`;
    lines.set(key, [...lines.get(key) ?? [], row]);
  }
  return [...lines].map(([key, rows]) => {
    const { day, route } = rows[0]!;
    const date = new Date(`${day}T00:00:00Z`);
    return { key, total: count(rows.reduce((sum, row) => sum + row.count, 0), "wake"),
      day: Number.isNaN(date.getTime()) ? day
        : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
      detail: rows.map(row => `${row.count} ${outcomes[row.outcome]}`).join(", "), route: routes[route] };
  }).sort((a, b) => b.key.localeCompare(a.key));
}

export const waitingTexts = (view: WorkspaceView, agentId: string): Message[] => view.messages
  .filter(message => message.deliveries.some(item => item.agent === agentId && item.state === "queued"))
  .sort((a, b) => a.at - b.at);
// The service can count texts that this view leaves out.
export const waitingCount = (view: WorkspaceView, agent: Agent) =>
  Math.max(agent.textsWaiting ?? 0, waitingTexts(view, agent.id).length);

// Null while it is no whole number above zero. The service sets the highest.
export function wholeNumber(text: string) {
  const value = Number(text);
  return text.trim() && Number.isInteger(value) && value > 0 ? value : null;
}
