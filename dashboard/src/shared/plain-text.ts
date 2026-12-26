// What agents and other computers wrote, as the page shows it.
import type { Agent, Delivery, HistoryEntry, Message, Outcome, WorkspaceView } from "../contracts";

// A text as it can be read. Characters that show nothing or turn the direction around
// are drawn as escapes, as in the connector, or the operator would read something else
// than the chat does. Lines and tabs stay, and so do whole emoji. A digit is part of an
// emoji only as a keycap.
const hidden = /(?!\n|\t|\r\n|(?<=\p{Extended_Pictographic})\ufe0f|(?<=[0-9#*])\ufe0f(?=\u20e3)|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?)\u200d(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;
export const plainText = (text: string) => text.replace(hidden,
  found => found.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join(""));
// One line of it, cut to a number of whole characters. It is drawn before the spaces go,
// because some hidden characters count as spaces, and after the cut, which can end inside an emoji.
export function plainLine(text: string, limit: number) {
  const line = plainText(text).replace(/\s+/g, " ").trim(), all = [...line];
  return all.length > limit ? plainText(`${all.slice(0, limit - 1).join("").trimEnd()}…`) : line;
}

// These fields with plainText. The same row again where nothing had to change.
function plain<T extends object>(row: T, ...keys: (keyof T)[]): T {
  let next = row;
  for (const key of keys) {
    const value = row[key];
    const drawn = typeof value === "string" ? plainText(value) as typeof value : value;
    if (drawn !== value) next = { ...next, [key]: drawn };
  }
  return next;
}
function within<T extends object, K extends keyof T>(row: T, key: K, draw: (value: NonNullable<T[K]>) => T[K]): T {
  const value = row[key];
  const drawn = value === null || value === undefined ? value : draw(value);
  return drawn === value ? row : { ...row, [key]: drawn };
}

// A row that stays the same between two views is drawn once and keeps its identity.
const drawnOf = new WeakMap<object, object>(), originals = new WeakMap<object, object>();
function once<T extends object>(row: T, draw: (row: T) => T): T {
  const known = drawnOf.get(row) as T | undefined;
  if (known) return known;
  const drawn = draw(row);
  drawnOf.set(row, drawn);
  if (drawn !== row) originals.set(drawn, row);
  return drawn;
}
const each = <T extends object>(rows: T[], draw: (row: T) => T) => {
  const drawn = rows.map(row => once(row, draw));
  return drawn.every((row, index) => row === rows[index]) ? rows : drawn;
};
// The row of the service behind one that is shown. For what is sent back or compared
// with a text that somebody typed. It knows the row itself, so a copy of it gives the drawn text.
export const asWritten = <T extends object>(row: T): T => (originals.get(row) as T | undefined) ?? row;

const deliveries = (rows: Delivery[]) => each(rows, row => plain(row, "reason"));
const reasonOf = <T extends object>(value: T) => plain(value, "reason" as keyof T);
const agent = (row: Agent) => {
  const next = within(within(plain(row, "name", "provider", "model"), "messaging", reasonOf), "usage", usage => plain(usage, "unit"));
  return within(next, "reach", reach => within(reasonOf(reach), "yours", reasonOf));
};

// The view that every section gets. The text of a message stays as it is, because the
// thread shows the operator what he wrote himself unchanged, and draws the others. So do
// the prompts that he edits, and the paths, which have the stricter rule of the agents section.
export function readable(view: WorkspaceView): WorkspaceView {
  return { ...view,
    tasks: each(view.tasks, row => plain(row, "title", "instruction", "alternative", "repository", "milestone", "report", "evidence")),
    approvals: each(view.approvals, row => plain(row, "action", "target")),
    // The service has cleaned the paths of a question, with the stricter rule for names.
    ...view.transferQuestions && { transferQuestions: each(view.transferQuestions, row => plain(row, "reason")) },
    agents: each(view.agents, agent),
    machines: each(view.machines, row => plain(row, "name", "route")),
    messages: each<Message>(view.messages, row => within(row, "deliveries", deliveries)) };
}
export const readableEntries = (entries: HistoryEntry[]) =>
  each(entries, row => within(plain(row, "summary", "evidence"), "deliveries", deliveries));
// The answer of the service names tasks and agents.
export const readableOutcome = (outcome: Outcome): Outcome =>
  outcome.status === "confirmed" ? plain(outcome, "summary") : plain(outcome, "message");
