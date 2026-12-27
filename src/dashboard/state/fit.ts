// Keeps the JSON of a view inside one frame, whatever its text contains.
// Row limits do not: JSON writes a control character or a lone surrogate as
// six bytes. Only the measured size counts. In this order:
// 0. The look at a folder lists fewer closed places, and counts the rest in moreClosed. No
//    transfer question and no approved folder leaves or gets shorter, because the operator says
//    yes only to files that he was shown. Their room is limited where they are made.
// 1. The oldest closed tasks leave, then the oldest messages. They count in
//    omitted and stay readable through history.
// 2. If that is not enough, the longest texts of the rows that stay are cut.
//    Each ends with a marker that says how many characters are left out.
// 3. If even that is not enough, there is no view. An error says so.
// An open task and its approval never leave without that error.
import { isTerminal } from "../../task-lifecycle.js";
import type { Agent, WorkspaceView } from "../../../dashboard/src/contracts.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";

// Room for the frame around a view, and for the id lists of a delta that
// replaces every row.
export const viewBytes = limits.frameBytes - 65_536;
// The most bytes of one text that is cut, before its marker.
const longestCut = 1_024, shortestCut = 64;

// Every id that the tasks, the messages and what belongs to transfers name in a view.
export function named({ tasks, messages, approvedFolders = [], transferQuestions = [], transferLimit, transfers = [] }: Pick<WorkspaceView,
  "tasks" | "messages" | "approvedFolders" | "transferQuestions" | "transferLimit" | "transfers">) {
  const ids = new Set<string>();
  for (const { origin, owner } of tasks) for (const id of [origin, owner]) if (id) ids.add(id);
  for (const { sender, to, deliveries } of messages) {
    for (const id of [sender, ...to.kind === "agent" ? [to.id] : to.kind === "group" ? to.ids : [],
      ...deliveries.map(row => row.agent)]) ids.add(id);
  }
  for (const { users } of approvedFolders) if (users.kind === "named") for (const id of users.agents) ids.add(id);
  for (const { from, to, askedBy } of [...transferQuestions, ...transferLimit?.stopped ?? []] as { from: string | null; to: string | null; askedBy?: { sender: string } | null }[]) {
    for (const id of [from, to, askedBy?.sender]) if (id) ids.add(id);
  }
  for (const { from, to } of transfers) ids.add(from.chat).add(to.chat);
  return ids;
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function fit(whole: WorkspaceView, budget: number): WorkspaceView {
  const view = bytes(whole) <= budget ? whole : withShortLook(whole);
  const small = withoutOldRows(view, budget);
  if (bytes(small) <= budget) return small;
  for (let most = longestCut; most >= shortestCut; most /= 2) {
    const cut = shorten(small, most);
    if (bytes(cut) <= budget) return cut;
  }
  throw Error("The workspace is too large for one view. Close tasks or remove machines, then try again.");
}

const listed = 3;
function withShortLook(view: WorkspaceView): WorkspaceView {
  const { folderLook: look } = view;
  return { ...view,
    ...look && { folderLook: { ...look, closed: look.closed.slice(0, listed), moreClosed: look.moreClosed + Math.max(0, look.closed.length - listed) } } };
}

function withoutOldRows(view: WorkspaceView, budget: number): WorkspaceView {
  const oldest = [
    ...view.tasks.filter(isTerminal).sort((a, b) => a.changedAt - b.changedAt),
    ...[...view.messages].sort((a, b) => a.at - b.at)
  ];
  const left = new Set<unknown>();
  let fitted = view;
  // A row and its comma are an estimate, so the result is measured again.
  for (let excess = bytes(view) - budget; excess > 0 && left.size < oldest.length; excess = bytes(fitted) - budget) {
    while (excess > 0 && left.size < oldest.length) {
      const row = oldest[left.size];
      left.add(row);
      excess -= bytes(row) + 1;
    }
    const tasks = view.tasks.filter(row => !left.has(row));
    const messages = view.messages.filter(row => !left.has(row));
    // A name goes with the last row that needs it.
    const needed = named({ ...view, tasks, messages });
    fitted = {
      ...view, tasks, messages, ...view.past && { past: view.past.filter(row => needed.has(row.id)) }, omitted: {
        tasks: view.omitted.tasks + view.tasks.length - tasks.length,
        messages: view.omitted.messages + view.messages.length - messages.length
      }
    };
  }
  return fitted;
}

// Free text only. An id, key, fingerprint or resource name is never cut.
function shorten(view: WorkspaceView, most: number): WorkspaceView {
  const cut = (text: string) => shortText(text, most);
  const maybe = (text: string | null) => text === null ? null : cut(text);
  const said = ({ claims }: Pick<Agent, "claims">) => claims && { claims: { ...claims, folder: maybe(claims.folder) } };
  return {
    ...view,
    machines: view.machines.map(row => ({ ...row, name: cut(row.name), route: maybe(row.route) })),
    clients: view.clients.map(row => ({ ...row, ...said(row) })),
    ...view.past && { past: view.past.map(row => ({ ...row, name: cut(row.name) })) },
    agents: view.agents.map(row => ({
      ...row, ...said(row), name: cut(row.name), provider: maybe(row.provider), model: maybe(row.model),
      messaging: row.messaging.available ? row.messaging
        : { available: false, reason: cut(row.messaging.reason) }
    })),
    tasks: view.tasks.map(row => ({
      ...row, title: cut(row.title), instruction: cut(row.instruction), alternative: maybe(row.alternative),
      report: maybe(row.report), evidence: maybe(row.evidence), repository: maybe(row.repository),
      milestone: maybe(row.milestone)
    })),
    approvals: view.approvals.map(row => ({ ...row, action: cut(row.action), target: cut(row.target) }))
  };
}

function shortText(text: string, most: number) {
  let kept = text;
  for (let size = bytes(kept); size > most; size = bytes(kept)) {
    // Never end inside a surrogate pair.
    kept = kept.slice(0, Math.floor(kept.length * most / size)).replace(/[\ud800-\udbff]$/, "");
  }
  return kept === text ? text : `${kept}… [${text.length - kept.length} more characters are not shown]`;
}
