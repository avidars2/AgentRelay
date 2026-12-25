// How text reaches an agent, in words. What a client says about itself is
// always worded as its own claim. The service decides which way applies.
import type { Agent, Claims, EndedChain, Message, Reach, WakeCount, Wakes, WorkspaceView } from "../../contracts";
import { elsewhere } from "../../shared/elsewhere";
import { count } from "./model";

const clients: Record<Claims["client"], string> = {
  "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", other: "another client"
};
// from: the other computer whose word this is, for a chat that joined there.
export const saysItIs = ({ client, version }: Claims, from: string | null = null) =>
  `${from === null ? "Says it is" : `${from} says it is`} ${clients[client]}${version === null ? "" : ` ${visible(version)}`}`;

// Characters that show nothing or turn the direction of text around are drawn
// as escapes, as the connector does, so a name cannot be shown reversed.
export const visible = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu,
  found => found.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join(""));

export const wayText: Record<Reach["way"], string> = {
  "wakes": "When a message waits, its client starts a turn by itself.",
  "wakes while it listens": "When a message waits, its client starts a turn by itself, but only while the chat keeps " +
    "listening. A restart of the chat ends that, until you ask it to listen again.",
  "at the next turn": "It reads what waits when its next turn starts.",
  "listens": "It keeps a turn open and waits for messages in it.",
  "on request": "It reads what waits when you ask the chat to look."
};
export const sharedNote = "Another agent names the same Codex chat, so neither of the two is woken, also while one of them is " +
  "away. Revoke the access of the one that is false or old, and the other can be woken again. If one chat has the " +
  "connector twice, set it up only once.";
export const unwakeable = (claims: Agent["claims"]) => claims?.wake === "none"
  ? "Its connector says that nothing can wake it now. This choice counts once it names a way." : null;
// Beside the limits on wakes, wherever they are named as what still caps the work.
export const takenText = "Messages that a chat takes with the tool wait, or by looking at its inbox without a notice, count as a wake-up too.";
export const codexNote = "The notice that wakes it appears in the Codex chat as if you had typed it.";

const outcomes: Record<WakeCount["outcome"], string> = {
  read: "read", asked: "not read yet", unread: "not read within an hour", refused: "refused"
};
const routes: Record<WakeCount["route"], string> = {
  "claude-code": "the Claude Code plugin", codex: "the Codex queue", listen: "the listen tool",
  wait: "the wait tool, in a turn that went on", inbox: "its own look at the inbox"
};
// The service counts texts that a chat took by itself like wakes, and gives one number for
// the hour. Where such looks are among the days shown, that number can hold some.
export const lastHourText = ({ lastHour, days }: Wakes) => {
  const has = (own: WakeCount["route"]) => days.some(({ route, outcome }) => route === own && outcome !== "refused");
  const names = (end: string) => [`wake-up${end}`, ...has("inbox") ? [`look${end} at its inbox`] : [], ...has("wait") ? [`call${end} of the tool wait`] : []].join(" or ");
  return `${lastHour ? count(lastHour, names(""), names("s")) : "No wake-up"} in the last hour`;
};
// Whether the page says how often an agent was woken in the last hour: a chat of this computer that names a way.
export const showsWakes = (view: WorkspaceView, agent: Agent) => !!agent.wakes && agent.claims?.wake !== "none" && elsewhere(view, agent) === null;
// One line for each day and route, newest first. A refused wake never left, so
// it is named and not counted as a wake.
export function wakeLines(days: WakeCount[]) {
  const lines = new Map<string, WakeCount[]>();
  for (const row of days) {
    const key = `${row.day} ${row.route}`;
    lines.set(key, [...lines.get(key) ?? [], row]);
  }
  return [...lines].map(([key, rows]) => {
    const { day, route } = rows[0]!;
    const date = new Date(`${day}T00:00:00Z`);
    const left = rows.reduce((sum, row) => sum + (row.outcome === "refused" ? 0 : row.count), 0);
    return { key, total: left ? count(left, "wake-up") : "No wake-up",
      day: Number.isNaN(date.getTime()) ? day
        : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
      detail: rows.toSorted((a, b) => Number(a.outcome === "refused") - Number(b.outcome === "refused"))
        .map(row => `${row.count} ${outcomes[row.outcome]}${row.failed ? ` (the Codex program failed for ${row.failed})` : ""}`).join(", "), route: routes[route] };
  }).sort((a, b) => b.key.localeCompare(a.key));
}

export const waitingTexts = (view: WorkspaceView, agentId: string): Message[] => view.messages
  .filter(message => message.deliveries.some(item => item.agent === agentId && item.state === "queued"))
  .sort((a, b) => a.at - b.at);
// The service can count texts that this view leaves out.
export const waitingCount = (view: WorkspaceView, agent: Agent) =>
  Math.max(agent.textsWaiting ?? 0, waitingTexts(view, agent.id).length);

// Until when no chain is stopped, or null. A view that is old may still name a
// time that is over.
export function workUntil({ chains, now }: WorkspaceView) {
  const until = chains?.unattended?.until ?? null;
  return until !== null && until > now ? until : null;
}

// Digits only. Null while it is no whole number above zero. The service sets the highest.
export const wholeNumber = (text: string) => /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : null;

// Why the service took a text of an agent or not, in plain words. The service
// stores nothing for a refused text. It reports only the first two and copy_full.
export const refusals = {
  chain_ended: (most: number) => `The chain reached its limit of ${count(most, "message")} in a row.`,
  write_limit: (most: number | undefined, reader: "you" | "agents") =>
    `It wrote ${most === undefined ? "too many messages" : count(most, "message")} to ${reader} since you last took part.`,
  copy_full: (reader: string) => `Too many copies wait for ${reader}, who gets a copy of each message between other agents.`,
  reader_full: "When too many messages wait for it, the service refuses more until it reads them."
};
export const whyEnded = ({ to, limit, reported }: EndedChain, chains: NonNullable<WorkspaceView["chains"]>) => limit !== "perAgent"
  ? refusals.chain_ended(chains.limit) + (reported ? " Another computer says so. This one did not count that many itself." : "")
  : refusals.write_limit(chains.perAgent, to.kind === "agent" && to.id === "operator" ? "you" : "agents");
