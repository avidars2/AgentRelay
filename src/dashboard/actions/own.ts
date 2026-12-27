// Other computers of the operator. text/own.ts keeps the facts and the rules.
import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import { restartLimits, type OwnComputers } from "../text/own.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need, type Reading } from "./refusal.js";
import { barredFrom, type TaskJob } from "../text/task-frames.js";
import { noTasks, type Body, type Step } from "./tasks.js";

export type OwnControls = Pick<OwnComputers, "keep" | "pausedBefore" | "refuse" | "homeOf" | "chose" | "setRestarts" | "tasksTo" | "any">;
export const noOwn = "Other computers of yours are not connected to this workspace service.";

// How often messages of the operator from there may lift a limit here. The
// receipt and the setting are stored together.
export function ownRestarts({ tx }: Step, { perHour, policyVersion }: Body<"own_restarts">, own: OwnControls): Committed {
  checkPolicy(tx, policyVersion);
  need(perHour === null || perHour <= restartLimits.most, "invalid", `Choose at most ${restartLimits.most} an hour, or no limit.`);
  own.setRestarts(perHour);
  return { target: null, result: { perHour }, summary: perHour === null
    ? "Your messages from another computer of yours let stopped chains here go on, and wake chats past the limits on wake-ups, every time."
    : `Your messages from another computer of yours let stopped chains here go on, or wake chats past the limits on wake-ups, ${perHour === 1 ? "once" : `${perHour} times`} an hour at most.` };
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

// Why this agent gets no task here now, or null when it can. A chat on another computer
// gets one only while that computer is the operator's as well, is connected and says so.
// job: the task, when it is about one that it would own.
export type TaskBar = (agentId: string, job?: () => TaskJob) => Reading | null;
export const ownerChecks = "Only the owner can check research and documentation, and a chat on another computer cannot do that. Give this task to a builder on this computer.";
export const holdsSecret = "This task has text that looks like a password or token, which does not go to another computer. Change the instruction, or give the task to a builder on this computer.";
export const barOf = (own: OwnControls | undefined, isRemoteChat: (agentId: string) => boolean): TaskBar => (agentId, job) => {
  if (!isRemoteChat(agentId)) return null;
  const to = own?.tasksTo(agentId);
  if (!to) return ["forbidden", noTasks];
  if (to.ready === true) {
    const bar = job ? barredFrom(job()) : null;
    return bar && ["forbidden", bar === "credential" ? holdsSecret : ownerChecks];
  }
  return ["unavailable", to.ready === "unlisted"
    ? `${to.name} does not list this chat as a builder with a working session, so it could do no task. Start its working session there as a builder first.`
    : to.ready === "older" ? `${to.name} has an older AgentRelay, which takes no tasks. Update it there first.`
    : `${to.name} is not connected, or has not said yet that both computers are your own. Try again when it has.`];
};
