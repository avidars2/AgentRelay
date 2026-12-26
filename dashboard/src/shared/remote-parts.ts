import { workKinds, type TaskView, type Work, type WorkspaceView } from "../contracts.js";
import { hasMark } from "./secret.js";

// The most waiting messages that one chain_resume can name, for the service and the page.
export const mostNamed = 10_000;

// Whether a remote browser got every text whole that the approval page shows of a task (#50). The
// page and the service ask this of the same view, the one that was sent.

type Texts = Pick<TaskView, "title" | "instruction" | "alternative" | "report" | "evidence" | "repository" | "milestone" | "resources">;
export const textsOf = (task: Texts): (string | null)[] =>
  [task.title, task.instruction, task.alternative, task.report, task.evidence, task.repository, task.milestone, ...task.resources];

// How the view marks a text that it had to cut, see src/dashboard/state/fit.ts. A text that ends
// like this by itself counts too, for the same reason as with the mark of a hidden part.
export const isCut = (text: string | null): boolean => text !== null && /… \[\d+ more characters are not shown\]$/.test(text);

// The kind of work of a task as it is stored or sent. null for every word that is none.
export const workOf = (word: unknown): Work | null => workKinds.find(kind => kind === word) ?? null;

// view is what the remote browser got, and task a row of it.
export function partsOf(view: Pick<WorkspaceView, "agents">, task: Texts & Pick<TaskView, "origin" | "owner">): { hidden: boolean; cut?: true } {
  // As the page names somebody, also without access. Without an entry it shows the id.
  const nameOf = (id: string | null) => view.agents.find(item => item.id === id)?.name ?? id;
  const shown = [...textsOf(task), nameOf(task.origin), nameOf(task.owner),
    nameOf(view.agents.find(item => item.primary && item.role === "builder")?.id ?? null)];
  return shown.some(isCut) ? { hidden: true, cut: true } : { hidden: shown.some(hasMark) };
}

// Whether it got the name of each of these agents whole. One that it did not get, or
// that is empty, is none. Nor is a label that stands in for a name, or one of which that is not known.
export const areReadersShown = (view: Pick<WorkspaceView, "agents">, ids: readonly (string | undefined)[]): boolean => ids.length > 0 && ids.every(id => {
  const agent = id === undefined ? undefined : view.agents.find(item => item.id === id), name = agent?.name;
  return agent?.named === true && typeof name === "string" && name !== "" && !hasMark(name) && !isCut(name);
});

// The receipt of the switch at the machine.
// open: whether a remote page is open now, which the change ends.
export const remoteViewSummary = (stricter: boolean, open: boolean) => `${stricter
  ? "Remote browsers now get the stricter view: no full folder paths, no search, and likely secrets hidden in every text."
  : "Remote browsers now get what this computer shows, with full folder paths and the search in the history."} It counts from now on. ${
  open ? "Their open pages connect again. " : ""}A page that is not connected may still show what it got before.`;
