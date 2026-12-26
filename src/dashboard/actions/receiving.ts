// The received folder, from whom this computer takes files, and the limit of transfers (AR7).
// Only the operator at the machine sends these. Nothing behind them is there yet.
import { refuse } from "./refusal.js";
import type { Body } from "./tasks.js";

export const noReceiving = "Receiving files is not connected to this workspace service.";
type Ours = Body<"receive_from" | "received_look" | "received_choose" | "received_check" | "received_reserve" | "received_name" | "received_delete" | "folder_check" | "transfer_limit">;
const kinds: Record<Ours["kind"], true> = { receive_from: true, received_look: true, received_choose: true, received_check: true,
  received_reserve: true, received_name: true, received_delete: true, folder_check: true, transfer_limit: true };
export const isAboutReceiving = (intent: { kind: string }): intent is Ours => Object.hasOwn(kinds, intent.kind);
export const aboutReceiving = (_: Ours): never => refuse("unavailable", noReceiving);
