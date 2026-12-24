// The wake part of the shared contract, with the names and shapes of #63. It
// is here because #62 changes nothing under dashboard/. Once both are merged,
// delete this file and import the same names from dashboard/src/contracts.ts.
import type { Intent as SharedIntent, IntentKind as SharedKind, WakeRoute } from "../../../dashboard/src/contracts.js";

export type { WakeRoute };
export type Reach = {
  way: "wakes" | "wakes while it listens" | "at the next turn" | "listens" | "on request";
  // Why nothing can wake this agent now. Null while something can.
  reason: string | null;
};
export type WakeSetting = { enabled: boolean; perHour: number };
export type WakeOutcome = "read" | "asked" | "unread" | "refused";
export type WakeCount = { day: string; route: WakeRoute; outcome: WakeOutcome; count: number };
export type Wakes = { lastHour: number; days: WakeCount[] };
export type Waking = { enabled: boolean; perHour: number; mostPerHour: number };

type Target = { operationId: string; expectedVersion: number; policyVersion: number };
type WithWake<T> = T extends { kind: "grant" } ? Omit<T, "wake"> & { wake?: WakeSetting } : T;
export type Intent = Exclude<WithWake<SharedIntent>, { kind: "wake" | "wake_all" }>
  | ({ kind: "wake"; agentId: string } & WakeSetting & Target)
  | ({ kind: "wake_all"; enabled: boolean } & Target);
export type IntentKind = SharedKind | "wake" | "wake_all";
