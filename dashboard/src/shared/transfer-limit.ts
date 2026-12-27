// The limit of transfers in a row and whom it stopped (AR7), in words. The page and the bell say the same.
import type { StoppedTransfer, TransferLimit, WorkspaceView } from "../contracts";
import type { TransferKind } from "./transfer";

export const limitReached = (limit: TransferLimit | undefined) => !!limit && limit.count >= limit.limit;
export const transfers = (count: number) => `${count.toLocaleString("en-GB")} ${count === 1 ? "transfer" : "transfers"}`;
// The same words as the service has for a yes that comes then.
export const noYes = "The limit of transfers in a row is reached. Let them go on first.";
export const goThere = "Write to an agent there, or go there.";

const kinds: Record<TransferKind, string> = { file: "A file", files: "Several files", folder: "A folder" };
// No name and no size is known of it, because nobody looked at the disk.
export function stoppedText(view: WorkspaceView, { from, to, kind, where, machine }: StoppedTransfer, nameOf: (id: string) => string) {
  // It asked only whether there is room, so it named no chat.
  if (where === "here" && from === null && to === null) return `${nameOf(machine)} wanted to send files here, stopped by the limit of this computer`;
  const chat = (id: string | null) => id === null ? "a chat" : view.agents.some(agent => agent.id === id) ? nameOf(id) : "a chat that is not listed any more";
  return `${kind ? kinds[kind] : "A transfer"} from ${chat(from)} to ${chat(to)}, stopped by the limit ${where === "here" ? "of this computer" : `on ${nameOf(machine)}`}`;
}
