// Approved folders and the answers to transfer questions (AR7). transfer/desk.ts keeps the
// facts and the rules. Only these actions reach it, and no summary here holds a path or the
// name of a file (M20).
import type { FolderUsers } from "../../../dashboard/src/contracts.js";
import type { Denied, FolderControls } from "../transfer/desk.js";
import type { RunningTransfers } from "../transfer/running.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, refuse } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export type { FolderControls } from "../transfer/desk.js";
// Ends one that goes on. See transfer/running.ts.
export type TransferControls = Pick<RunningTransfers["cancel"], "run" | "after" | "isSent">;
export const noFolders = "Sending files is not connected to this workspace service.";
type Ours = Body<"folder_look" | "folder_add" | "folder_users" | "folder_secrets" | "folder_remove" | "folder_check" | "transfer_allow" | "transfer_refuse" | "record_clear">;
const kinds: Record<Ours["kind"], true> = { folder_look: true, folder_add: true, folder_users: true, folder_secrets: true,
  folder_remove: true, folder_check: true, transfer_allow: true, transfer_refuse: true, record_clear: true };
export const isAboutFiles = (intent: { kind: string }): intent is Ours => Object.hasOwn(kinds, intent.kind);

function sure<T>(answer: T | Denied): T {
  if (answer && typeof answer === "object" && "words" in answer && "code" in answer) return refuse(answer.code, answer.words);
  return answer as T;
}
const who = (users: FolderUsers) => users.kind === "every" ? "every chat of this computer with a working session" : [
  ...users.roles.map(role => `the role ${role}`), ...users.agents.length ? [`${users.agents.length} named ${users.agents.length === 1 ? "chat" : "chats"}`] : []].join(", ");

// The number and the computer that sends name it. What was sent stays, and the unfinished part goes at the other end.
export function cancelTransfer({ tx }: Step, { machine, transferId }: Body<"transfer_cancel">, transfers: TransferControls): Committed {
  const sent = transfers.isSent(machine, transferId);
  sure(transfers.run(machine, transferId, tx.now));
  return { target: null, result: {}, summary: sent ? "Stopped waiting for the answer to a transfer that was sent in full. Its files may or may not have arrived under their name on the other computer."
    : "Cancelled a transfer. The unfinished part is deleted, and the original stays." };
}

// What looks at the disk, before the commit. Gives what the commit then does with it.
export async function prepare(intent: Ours, folders: FolderControls): Promise<() => void> {
  const nothing = () => {};
  switch (intent.kind) {
    case "folder_look": return sure(await folders.look(intent.path));
    case "folder_add": sure(await folders.beforeAdd(intent.lookId, intent.path)); return nothing;
    case "folder_check": sure(await folders.check(intent.folderId)); return nothing;
    case "transfer_allow": sure(await folders.beforeAllow(intent.questionId, intent.add)); return nothing;
    default: return nothing;
  }
}

export function aboutFiles({ tx }: Step, intent: Ours, folders: FolderControls, prepared: () => void): Committed {
  switch (intent.kind) {
    case "folder_look":
      prepared();
      return { target: null, result: {}, summary: "Looked at the folder. Nothing was approved." };
    case "folder_add": {
      checkPolicy(tx, intent.policyVersion);
      const folderId = sure(folders.add(intent.lookId, intent.path, intent.users, tx.now));
      return { target: null, result: { folderId }, summary: `Added an approved folder for ${who(intent.users)}. Its secret check is on.` };
    }
    case "folder_users":
      checkPolicy(tx, intent.policyVersion);
      sure(folders.setUsers(intent.folderId, intent.folderVersion, intent.users, tx.now));
      return { target: null, result: {}, summary: `An approved folder is for ${who(intent.users)} now.` };
    case "folder_secrets":
      // Turning it on must always work, also from a view that is out of date.
      if (!intent.enabled) checkPolicy(tx, intent.policyVersion);
      sure(folders.setSecrets(intent.folderId, intent.folderVersion, intent.enabled, tx.now));
      return { target: null, result: {}, summary: intent.enabled ? "The secret check of an approved folder is on."
        : "The secret check of an approved folder is off. Places that are closed to AgentRelay stay closed." };
    case "folder_remove":
      sure(folders.remove(intent.folderId));
      return { target: null, result: {}, summary: "Removed an approved folder. What has not started from it ends." };
    case "folder_check": return { target: null, result: {}, summary: "Looked at an approved folder again." };
    case "transfer_allow": {
      checkPolicy(tx, intent.policyVersion);
      const { from, role } = sure(folders.allow(intent.questionId, intent.questionVersion, intent.add, tx.now));
      const once = "Allowed this transfer once. The yes ends after 10 minutes if nothing started.";
      return { target: from, result: { added: intent.add !== null }, summary: intent.add === null ? once
        : `${once} The folder is approved for the role ${role}, with its secret check on.` };
    }
    case "transfer_refuse": {
      const { from } = sure(folders.refuse(intent.questionId, intent.silence, tx.now));
      return { target: from, result: {}, summary: intent.silence
        ? "Refused this transfer, and all questions about files from this chat in this working session." : "Refused this transfer." };
    }
    case "record_clear": {
      checkPolicy(tx, intent.policyVersion);
      const lines = folders.clearRecord(tx.now);
      return { target: null, result: { lines }, summary: `Cleared the record of transfers, ${lines} ${lines === 1 ? "line" : "lines"}. What waits or runs stays in it, and no limit starts again.` };
    }
  }
}
