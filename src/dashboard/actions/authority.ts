import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import type { End } from "../../../dashboard/src/shared/session-end.js";
import type { OperatorConsole } from "../../task-service.js";
import { checkOrigin, checkTierC } from "../sessions/no-end.js";
import { checkRaise, type Backing } from "./afar.js";
import type { Committed } from "./ledger.js";
import type { TaskBar } from "./own.js";
import { checkPolicy, command, need, refuse, Refusal } from "./refusal.js";
import { noTasks, seenTask, type Body, type Done, type Step } from "./tasks.js";

export type ActiveSession = { session: string; role: Role; tier: Tier; expires: End; primary: boolean };

// Sessions whose working time has not ended. Revoked and expired ones are absent.
export function activeSessions(tx: OperatorConsole) {
  return command(tx, { op: "status" }).sessions as ActiveSession[];
}

const policyOf = (result: Record<string, unknown>) => ({ policyVersion: result.version });
// Such an action needs no proof, and it comes again as often as somebody likes. When the value
// stays the same it must not end approvals, or the operator at the machine could give none.
const isFromAfar = (operationId: string) => operationId.startsWith("relay:");

export function freeze({ tx }: Step, intent: Body<"freeze">): Committed {
  // Stopping must always work, also from a view that is out of date.
  if (!intent.enabled) checkPolicy(tx, intent.policyVersion);
  // From afar no limit may refuse a freeze, so a repeated one keeps the version. It ends the open
  // requests for a proof all the same, see onFreeze in task-authority.ts.
  const result = command(tx, { op: "freeze", enabled: intent.enabled, keepVersion: isFromAfar(intent.operationId) });
  return { target: null, result: { ...policyOf(result), frozen: result.frozen },
    summary: intent.enabled ? "Froze all new work. Running tasks can still report."
      : "Resumed work. Earlier approvals must be given again." };
}

// A raise answers no question that is open or that an earlier tier asked.
const stillAsks = " A task that waits for your approval, or needed it when it was sent, still asks.";

export function tier({ tx }: Step, intent: Body<"tier">, backing: Backing): Committed {
  checkOrigin(intent);
  checkPolicy(tx, intent.policyVersion);
  if (backing !== "here") {
    const held = tx.session(intent.agentId);
    if (held) checkRaise(backing, held.tier, intent.tier);
  }
  if (intent.tier === "C" && !intent.confirmed) {
    // Confirming could not help an agent that has no session.
    need(tx.session(intent.agentId), "unknown_target", "That agent has no working session in this workspace.");
    refuse("confirmation_required", "Confirm that this agent may work with few questions.");
  }
  // The row is still written. It is the receipt, and lastTiers() passes over it, because nobody chose anything.
  if (isFromAfar(intent.operationId) && tx.session(intent.agentId)?.tier === intent.tier) {
    return { target: intent.agentId, result: { ...policyOf(tx.policy()), unchanged: true }, summary: `The agent works at tier ${intent.tier} already. Nothing changed.` };
  }
  if (intent.tier === "C") checkTierC(intent.tier, tx.session(intent.agentId)?.expires === null, intent);
  const result = command(tx, { op: "tier", session: intent.agentId, tier: intent.tier });
  return { target: intent.agentId, result: policyOf(result),
    summary: `The agent now works at tier ${intent.tier}.${result.raised ? stillAsks : ""} Earlier approvals must be given again.` };
}

// limitOf reads the stored limit in the transaction of the action.
export function route({ tx }: Step, intent: Body<"route">, limitOf: (from: Role, to: Role) => Tier | null): Committed {
  checkPolicy(tx, intent.policyVersion);
  const { from, to } = intent;
  if (intent.tier && isFromAfar(intent.operationId) && limitOf(from, to) === intent.tier) {
    return { target: `${from}>${to}`, result: policyOf(tx.policy()),
      summary: `The role communication limit from ${from} to ${to} is tier ${intent.tier} already. Nothing changed.` };
  }
  const result = command(tx, { op: "route", from, to, tier: intent.tier });
  return { target: `${from}>${to}`, result: policyOf(result),
    summary: (intent.tier ? `The role communication limit from ${from} to ${to} is tier ${intent.tier} now.`
      : `There is no role communication limit from ${from} to ${to} now.`) + (result.raised ? stillAsks : "") };
}

// The primary orchestrator directs new tasks and gets a copy of the texts between
// agents. The primary builder is offered the tasks. Neither crosses to another
// machine, but the tasks do to another computer of the operator, see barOf(). The
// primary reviewer only gets the texts for its role, and those cross.
const onlySupporting: Partial<Record<Role, string>> = {
  orchestrator: "A chat on another computer can only be a supporting orchestrator here.",
  builder: "A chat on another computer can only be a supporting builder here. Tasks do not go there."
};
// Directing stays on this computer in any case.
const noDirecting = "A chat on another computer cannot direct tasks here.";
function checkPrimary(role: Role, agentId: string, barOf: TaskBar, isRemoteChat: (agentId: string) => boolean) {
  const reason = onlySupporting[role];
  if (!reason || !isRemoteChat(agentId)) return;
  const bar = role === "builder" ? barOf(agentId) : ["forbidden", reason] as const;
  if (bar) refuse(bar[0], bar[1] === noTasks ? reason : bar[1]);
}

export function role({ tx }: Step, intent: Body<"role">, barOf: TaskBar, isRemoteChat: (agentId: string) => boolean): Done {
  checkPolicy(tx, intent.policyVersion);
  if (intent.primary) checkPrimary(intent.role, intent.agentId, barOf, isRemoteChat);
  const from = intent.primary ? tx.holder(intent.role) : null;
  const result = command(tx, {
    op: "role", session: intent.agentId, role: intent.role, primary: intent.primary
  }, code => code === "unpaired" ? ["expired",
    "That agent has no active working session. Extend it or start a new one first."] : undefined);
  return {
    target: intent.agentId,
    ...(intent.primary && from !== intent.agentId ? { primary: { role: intent.role, from, to: intent.agentId } } : {}),
    result: { ...policyOf(result), role: result.role, primary: result.primary, tier: result.tier },
    summary: `The agent is now ${intent.primary ? "primary" : "supporting"} ${intent.role}. It keeps its accepted tasks.` +
      (result.lowered ? " Its tier went from C to B. Confirm C again if you want it." : "")
  };
}

export function revoke({ tx }: Step, intent: Body<"revoke">): Committed {
  // Taking access away must always work, also from a view that is out of date.
  const result = command(tx, { op: "revoke", session: intent.agentId });
  const lost = Number(result.interrupted);
  return { target: intent.agentId, result: { ...policyOf(result), interrupted: lost },
    summary: "Revoked access. Its tasks stay assigned until you move them." + (lost
      ? ` The outcome of ${lost} running ${lost === 1 ? "task" : "tasks"} is unknown now. Settle it before the work is repeated.`
      : "") };
}

// All or nothing. The first refusal rolls every earlier step back.
export function replace({ tx, name }: Step, intent: Body<"replace">, barOf: TaskBar, isRemoteChat: (agentId: string) => boolean): Done {
  const { agentId, replacementId, evidence, tasks } = intent;
  checkPolicy(tx, intent.policyVersion);
  need(agentId !== replacementId, "invalid", "Choose a different agent as the replacement.");
  const sessions = activeSessions(tx);
  const next = sessions.find(item => item.session === replacementId);
  need(next, "expired", "The replacement has no active working session. Start or extend one first.");
  const prior = sessions.find(item => item.session === agentId);
  // An active session that changed role still holds tasks from its old one.
  // Each listed task is checked below, so only an empty list needs the match.
  need(!prior || prior.role === next.role || tasks.length, "forbidden",
    `The replacement is not ${prior?.role === "orchestrator" ? "an" : "a"} ${prior?.role}.`);
  // An ended or revoked session still holds its role until somebody takes it.
  const takesRole = tx.holder(next.role) === agentId;
  need(takesRole || tasks.length, "invalid",
    "There is nothing to move. That agent is not primary and no task is listed.");
  need(next.role !== "reviewer" || !tasks.length, "forbidden", "A reviewer cannot take over tasks.");
  const directs = next.role === "orchestrator";
  if (takesRole) checkPrimary(next.role, replacementId, barOf, isRemoteChat);
  const bar = tasks.length ? barOf(replacementId) : null;
  // What no waiting lifts comes first.
  if (bar?.[0] === "forbidden") refuse(...bar);
  need(!tasks.length || !directs || !isRemoteChat(replacementId), "forbidden", noDirecting);
  if (bar) refuse(...bar);

  tasks.forEach(({ taskId, taskVersion }, index) => {
    try {
      const { job } = seenTask(tx, taskId, taskVersion);
      need((directs ? job.origin : job.owner) === agentId, "forbidden", "It does not belong to that agent.");
      const unfit = barOf(replacementId, () => job);
      if (unfit) refuse(...unfit);
      command(tx, {
        op: directs ? "transferOrigin" : "handoff", opId: name(index + 1),
        id: taskId, version: taskVersion, target: replacementId, evidence
      }, code => code !== "forbidden" ? undefined
        : directs ? ["forbidden", "The replacement owns it, so it cannot direct it."]
        : job.activeRevision !== null ? ["conflict", "It may still have effects. Settle its outcome first."]
        : ["forbidden", "The replacement directs it, so it cannot own it."]);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      throw new Refusal(error.code, `Task ${taskId} cannot move. ${error.message} Nothing was changed.`);
    }
  });
  // The replacement keeps its own tier. It never inherits a higher one.
  const moved = takesRole ? command(tx, { op: "primary", session: replacementId }) : tx.policy();
  const count = `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`;
  return {
    target: agentId,
    ...(takesRole ? { primary: { role: next.role, from: agentId, to: replacementId } } : {}),
    result: { ...policyOf(moved), moved: tasks.length, primary: takesRole, tier: next.tier },
    summary: `The replacement took over ${count}${takesRole ? ` and is now primary ${next.role}` : ""}. ` +
      `It keeps tier ${next.tier}.${directs || !tasks.length ? "" : " It must take each task on before work continues."}`
  };
}
