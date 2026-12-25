// Other computers of the operator. text/own.ts keeps the facts and the rules.
import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import { restartLimits, type OwnComputers } from "../text/own.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export type OwnControls = Pick<OwnComputers, "keep" | "refuse" | "homeOf" | "setRestarts">;
export const noOwn = "Other computers of yours are not connected to this workspace service.";

// How often messages of the operator from there may lift a limit here. The
// receipt and the setting are stored together.
export function ownRestarts({ tx }: Step, { perHour, policyVersion }: Body<"own_restarts">, own: OwnControls): Committed {
  checkPolicy(tx, policyVersion);
  need(perHour === null || perHour <= restartLimits.most, "invalid", `Choose at most ${restartLimits.most} an hour, or no limit.`);
  own.setRestarts(perHour);
  return { target: null, result: { perHour }, summary: perHour === null
    ? "Your messages from another computer of yours let stopped chains here go on, and wake chats past the limits on wakes, every time."
    : `Your messages from another computer of yours let stopped chains here go on, or wake chats past the limits on wakes, ${perHour === 1 ? "once" : `${perHour} times`} an hour at most.` };
}

// Home decides about the role and the end of such a session. The next state from
// there would undo them, so they are refused here and say where to go.
export function checkHome(own: OwnControls | undefined, agentId: string, asked: { role?: Role; now?: () => Role | undefined; extend?: true; tier?: Tier }) {
  const home = own?.homeOf(agentId);
  if (!home) return;
  need(!asked.extend, "forbidden", `This working session comes from ${home.name}. Extend it there.`);
  need(!asked.role || asked.role === asked.now?.(), "forbidden", `The role of this chat comes from ${home.name}. Change it there.`);
  need(!asked.tier || asked.tier <= home.tier, "forbidden", `It has tier ${home.tier} on ${home.name}, so it cannot have more here. Raise it there first.`);
}
