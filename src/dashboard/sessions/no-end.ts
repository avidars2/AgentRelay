// Which chats may have a working session without an end, and what the operator confirms
// for one. This is the only place that decides it. It asks where a chat joined, by what
// the service itself stored and proved, and never by what a chat says about itself.
import type { AgentKind, Capability, Tier } from "../../../dashboard/src/contracts.js";
import { oldStore } from "../../task-authority.js";
import { need, refuse } from "../actions/refusal.js";

// here: a chat that joined on this computer. own: one that joined on another computer,
// while both count as the operator's own. other: any other chat, and every managed guest.
export type Place = "here" | "own" | "other" | "unknown";
// A client that waits for a session, by its key, or an agent that has one.
export type Asked = { key: string; remoteChat?: true } | { agent: string };
export type PlaceOf = (asked: Asked, machine: string | null) => Place;

// kind: what the service settled for it, or null while it does not know.
// self: the id of this computer. agreed: whether both marks count for a machine.
export function placeOf(kind: AgentKind | null, machine: string | null, self: string | null, agreed: (machine: string) => boolean): Place {
  if (kind === "guest") return "other";
  if (kind === null || machine === null || self === null) return "unknown";
  if (kind === "client") return machine === self ? "here" : "other";
  return machine !== self && agreed(machine) ? "own" : "other";
}

export const noEndCapability = (takesNoEnd: boolean): Capability =>
  takesNoEnd ? { available: true } : { available: false, reason: oldStore };

export function checkPlace(place: Place) {
  if (place === "unknown") {
    refuse("unavailable", "It is not known now where this chat joined, so its working session needs an end. Try again once the chat is connected, or choose a length.");
  }
  need(place === "here" || place === "own", "forbidden",
    "A working session without an end is only for chats on this computer and on computers marked as your own. Choose a length.");
}

// Whatever the rule at the door says. A remote browser neither gives a working session without
// an end nor confirms tier C for one. It can still give one that has none an end, or revoke it.
export function checkOrigin(intent: { operationId: string; durationMs?: number | null; noEndConfirmed?: true }) {
  need(!intent.operationId.startsWith("relay:") || (intent.durationMs !== null && intent.noEndConfirmed === undefined), "forbidden",
    "A working session without an end is given and confirmed only at the machine.");
}

// Each time that tier C and no end come together, whichever of the two came first. The
// other confirmation of tier C says nothing about the time, so it never stands for this one.
export function checkTierC(tier: Tier, noEnd: boolean, intent: { noEndConfirmed?: true }) {
  need(tier !== "C" || !noEnd || intent.noEndConfirmed === true, "confirmation_required",
    "Confirm that this agent may work at tier C without an end.");
}
