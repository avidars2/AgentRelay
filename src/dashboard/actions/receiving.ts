// The received folder, from whom this computer takes files, and the limit of transfers (AR7).
// Only the operator at the machine sends these. No summary, target or result here holds a path or
// the name of a file. transfer/received-desk.ts, receives.ts and limit.ts keep the facts.
//
// Some of these change the disk, and that cannot be undone when the database step is refused after
// it. So they check the rules before, and the step then only records what was done.
import type { Denied } from "../transfer/desk.js";
import type { TransferLimits } from "../transfer/limit.js";
import type { ReceivedDesk } from "../transfer/received-desk.js";
import type { Receives } from "../transfer/receives.js";
import { transferLimitBounds } from "../../../dashboard/src/shared/transfer.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need, refuse } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export const noReceiving = "Receiving files is not connected to this workspace service.";
export type ReceivingControls = {
  folder: ReceivedDesk["actions"]; from: Pick<Receives, "bar" | "boundTo" | "startOn" | "switchOn" | "switchOff">; limit: Pick<TransferLimits, "set" | "view">;
  // The name of a paired computer, or null.
  nameOf(machine: string): string | null;
};
type Ours = Body<"receive_from" | "received_look" | "received_choose" | "received_check" | "received_reserve" | "received_name" | "received_delete" | "transfer_limit">;
const kinds: Record<Ours["kind"], true> = { receive_from: true, received_look: true, received_choose: true, received_check: true,
  received_reserve: true, received_name: true, received_delete: true, transfer_limit: true };
export const isAboutReceiving = (intent: { kind: string }): intent is Ours => Object.hasOwn(kinds, intent.kind);

const bars = {
  pairing: "This computer is not paired with that one, or pairing is off.",
  not_own: "Files are taken only from your own computers. Mark both computers as your own first, each on the page of the other one.",
  not_connected: "That computer is not connected now, or has not confirmed both marks yet. Switch it on when it is connected."
};
function sure<T>(answer: T | Denied): T {
  if (answer && typeof answer === "object" && "words" in answer && "code" in answer) return refuse(answer.code, answer.words as string);
  return answer as T;
}
const otherFolder = "The received folder is another one than the one that you saw. Look at it and decide again.";
const leftThere = "A received transfer without a final name is not kept any more. Something with its name is still in the received folder, because it could not be deleted or AgentRelay did not make it. Its files may lie there or somewhere else.";
const GB = (bytes: number) => `${Math.round(bytes / 100_000_000) / 10} GB`;

// Always possible, also from a view that is out of date and for a computer that is gone. It needs no disk, so the
// actions that wait for one never hold it up.
export const isOff = (intent: Ours): intent is Extract<Ours, { kind: "receive_from" }> => intent.kind === "receive_from" && !intent.enabled;
export function switchOff(machineId: string, { from, nameOf }: Pick<ReceivingControls, "from" | "nameOf">): Committed {
  const was = from.switchOff(machineId), name = nameOf(machineId) ?? "that computer";
  return { target: machineId, result: { was }, summary: was ? `This computer takes no files from ${name} any more.` : `This computer took no files from ${name} already.` };
}

// Does what needs the disk, and gives the database step. fresh: refuses rules that are out of date.
export async function prepareReceiving(intent: Ours, controls: ReceivingControls, fresh: (seen: number) => void): Promise<(step: Step) => Committed> {
  const { folder, from, limit, nameOf } = controls;
  const done = (summary: string, result: Committed["result"] = {}, target: string | null = null) => () => ({ target, result, summary });
  switch (intent.kind) {
    case "receive_from": {
      const { machineId, path, policyVersion } = intent;
      if (isOff(intent)) return () => switchOff(machineId, controls);
      fresh(policyVersion);
      const may = () => { const bar = from.bar(machineId); if (bar) refuse("unavailable", bars[bar]); };
      may();
      need(path !== null, "invalid", "Name the received folder that you saw.");
      need(path === folder.shown(), "stale", otherFolder);
      const bound = from.boundTo(machineId), start = from.startOn(machineId);
      try { sure(await folder.ready(path)); } finally { start.over(); }
      return ({ tx }) => {
        checkPolicy(tx, policyVersion);
        need(start.isWanted(), "stale", "You switched this off while the folder was being tested, so it stays off.");
        may();
        need(from.boundTo(machineId) === bound, "stale", "The marks or the key of that computer changed meanwhile. Look at it and decide again.");
        need(path === folder.shown(), "stale", otherFolder);
        from.switchOn(machineId, tx.now);
        return { target: machineId, result: {}, summary: `This computer takes files from ${nameOf(machineId) ?? "that computer"} now. They go into the received folder and nowhere else.` };
      };
    }
    case "received_look": {
      const show = sure(await folder.look(intent.path));
      return () => { show(); return { target: null, result: {}, summary: "Looked at a folder that may become the received folder. Nothing was changed." }; };
    }
    case "received_choose":
      fresh(intent.policyVersion);
      sure(await folder.choose(intent.lookId, intent.path, intent.filled, intent.endRunning));
      return done("Changed the received folder. What arrived before stays in the old one.");
    case "received_check": return done(sure(await folder.check())?.words ?? "The received folder is still being tested. The page shows what comes of it.");
    case "received_reserve": return ({ tx }) => {
      checkPolicy(tx, intent.policyVersion);
      sure(folder.setReserve(intent.bytes));
      return { target: null, result: { bytes: intent.bytes }, summary: `Transfers leave ${GB(intent.bytes)} free on the drive of the received folder.` };
    };
    case "received_name":
      fresh(intent.policyVersion);
      return done(sure(await folder.name(intent.partId)) ? "A received transfer has its final name now." : "A received transfer is getting its final name. The page shows when it has it.");
    case "received_delete": {
      fresh(intent.policyVersion);
      const removed = sure(await folder.remove(intent.partId));
      return done(removed === "left" ? leftThere : removed ? "Deleted a received transfer that had no final name." : "A received transfer that had no final name is being deleted.");
    }
    case "transfer_limit": return ({ tx }) => {
      checkPolicy(tx, intent.policyVersion);
      need(intent.limit <= transferLimitBounds.most, "invalid", `Choose at most ${transferLimitBounds.most.toLocaleString("en-US")} transfers.`);
      limit.set(intent.limit);
      const { count } = limit.view();
      return { target: null, result: { limit: intent.limit }, summary: `Chats may take part in ${intent.limit} ${intent.limit === 1 ? "transfer" : "transfers"} in a row without you. ${count} ${count === 1 ? "is" : "are"} counted, and that stays.` };
    };
  }
}
