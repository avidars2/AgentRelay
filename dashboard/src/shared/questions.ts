// Transfers that ask the operator (AR7), in words. Every path here was cleaned by the service.
import type { TransferQuestion, WorkspaceView } from "../contracts";
import { outsideReasons } from "./transfer";

// Those that wait for an answer. The others were allowed and have not started.
export const openQuestions = ({ transferQuestions = [] }: Pick<WorkspaceView, "transferQuestions">) =>
  transferQuestions.filter(question => question.state === "asked");
// Everything under Approvals that waits for the operator.
export const waitingCount = (view: Pick<WorkspaceView, "approvals" | "transferQuestions">) =>
  view.approvals.length + openQuestions(view).length;

// As the texts of the service count it: 1 MB is a million bytes.
export function sizeText(bytes: number) {
  const units = ["bytes", "kB", "MB", "GB", "TB"];
  let at = 0, size = bytes;
  // The rounded size decides, so that no size reads as 1000 of the unit below.
  while (at < units.length - 1 && Math.round(size * 10) >= 10_000) { size /= 1_000; at++; }
  return at === 0 ? `${bytes} ${bytes === 1 ? "byte" : "bytes"}` : `${Math.round(size * 10) / 10} ${units[at]}`;
}
export const fileCount = (files: number) => `${files.toLocaleString("en-GB")} ${files === 1 ? "file" : "files"}`;

// The last part of a path. On a Mac a name can hold a backslash, so the start of the path decides.
export const lastName = (path: string) => path.split(path.startsWith("/") ? "/" : /[\\/]/).filter(Boolean).at(-1) ?? path;

type NameOf = (id: string) => string;
export const whatText = ({ kind, places, files }: TransferQuestion) => kind === "files" ? fileCount(files)
  : `${kind === "folder" ? "the folder " : ""}“${lastName(places[0]?.path ?? "")}”`;
export const questionTitle = (question: TransferQuestion, nameOf: NameOf) =>
  `${nameOf(question.from)} wants to send ${whatText(question)} to ${nameOf(question.to)} on ${nameOf(question.machine)}`;

export const tierWhy = "Tier A asks for every transfer.";
// Why he is asked. With several files each one also says it for itself.
export function whyAsked({ kind, places, more, outside, tierA }: TransferQuestion): string[] {
  const reasons = [...new Set(places.flatMap(place => place.outside ?? []))].map(code => outsideReasons[code]);
  const total = places.length + more;
  return [
    ...!outside ? [] : kind === "files" && total > 1 ? [outside === total ? "None of these files is covered by an approved folder."
      : `${outside} of these ${total} files ${outside === 1 ? "is" : "are"} not covered by an approved folder.`] : reasons,
    ...tierA ? [tierWhy] : []
  ];
}
