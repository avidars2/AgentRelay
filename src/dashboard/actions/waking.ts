// Whether and how often AgentRelay may wake a chat. The wake service enforces
// it. None of these gives authority, so the policy version stays.
import type { WakeSetting } from "../../../dashboard/src/contracts.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need, refuse } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export interface WakeControls {
  // The highest limit accepted.
  most: number;
  mostTotal: number;
  // The range of minutes between two looks at a limit.
  hold: { least: number; most: number };
  // False for a managed guest, which has no chat to wake, and for a chat on
  // another machine, which only that one can wake.
  applies(agentId: string): boolean;
  set(agentId: string, setting: WakeSetting): void;
  setAll(enabled: boolean): void;
  setTotal(perHour: number): void;
  setHold(minutes: number): void;
  // until: the time of day until which its chat may still come back after a start of the service.
  dropFolder(folder: string): { agent: string } | { until: string } | "here" | "unknown";
}
export const noWaking = "Waking chats is not connected to this workspace service.";

// Inside the transaction of the action that starts the session, too.
export function setWake(agentId: string, { enabled, perHour }: WakeSetting, waking: WakeControls) {
  // To turn it off must never fail because of the number that goes with it.
  need(!enabled || perHour <= waking.most, "invalid", `Choose at most ${waking.most} wake-ups an hour.`);
  need(waking.applies(agentId), "invalid", "This agent is a managed guest, or a chat on another computer. Nothing here can wake it.");
  waking.set(agentId, { enabled, perHour: Math.min(perHour, waking.most) });
}

export function wake({ tx }: Step, { agentId, enabled, perHour, policyVersion }: Body<"wake">, waking: WakeControls): Committed {
  // Turning it off must always work, also from a view that is out of date.
  if (enabled) checkPolicy(tx, policyVersion);
  need(tx.session(agentId), "unknown_target", "That agent has no working session in this workspace.");
  setWake(agentId, { enabled, perHour }, waking);
  return { target: agentId, result: { enabled, perHour }, summary: enabled
    ? `AgentRelay may wake this chat up to ${perHour} ${perHour === 1 ? "time" : "times"} an hour.`
    : "AgentRelay does not wake this chat any more. Its messages wait." };
}

export function wakeAll({ tx }: Step, { enabled, policyVersion }: Body<"wake_all">, waking: WakeControls): Committed {
  if (enabled) checkPolicy(tx, policyVersion);
  waking.setAll(enabled);
  return { target: null, result: { enabled }, summary: enabled ? "AgentRelay may wake chats again, each within its own setting."
    : "AgentRelay wakes no chat any more. Messages wait." };
}

// The limit for all agents together. It never lifts the limit of one agent.
export function wakeTotal({ tx }: Step, { perHour, policyVersion }: Body<"wake_total">, waking: WakeControls): Committed {
  checkPolicy(tx, policyVersion);
  need(perHour <= waking.mostTotal, "invalid", `Choose at most ${waking.mostTotal} wake-ups an hour for the whole workspace.`);
  waking.setTotal(perHour);
  return { target: null, result: { perHour },
    summary: `AgentRelay may wake the chats of this workspace up to ${perHour} ${perHour === 1 ? "time" : "times"} an hour together.` };
}

// How often a look at the inbox gets texts of agents while a limit is reached.
export function inboxHold({ tx }: Step, { minutes, policyVersion }: Body<"inbox_hold">, waking: WakeControls): Committed {
  checkPolicy(tx, policyVersion);
  const { least, most } = waking.hold;
  need(minutes >= least && minutes <= most, "invalid", `Choose ${least} to ${most} minutes between two looks at a limit.`);
  waking.setHold(minutes);
  return { target: null, result: { minutes },
    summary: `At a limit on wake-ups, a chat that looks at its inbox gets messages of agents once in ${minutes} minutes.` };
}

// A folder where a chat worked keeps programs from being started until the operator
// says otherwise. The history names the chat and not the folder.
export function forgetFolder({ tx }: Step, { folder, policyVersion }: Body<"forget_folder">, waking: WakeControls): Committed {
  checkPolicy(tx, policyVersion);
  const kept = waking.dropFolder(folder);
  need(kept !== "here", "conflict", "A chat works in this folder now. Its folder counts until it has gone.");
  need(kept !== "unknown", "unknown_target", "No chat is remembered for this folder.");
  if ("until" in kept) return refuse("conflict", `The service has just started, and a chat that worked in this folder may still work there. Try again at ${kept.until}, or close that chat and revoke its access.`);
  return { target: kept.agent, result: {}, summary: "A folder where this chat worked no longer keeps Codex programs from being started." };
}
