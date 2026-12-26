// How far agents may write to each other without the operator. The message
// provider keeps the numbers and the counts.
import { mostSince, mostWindowHours, textLimits, type MessageService } from "../messages/index.js";
import type { StoppedTransfer } from "../../../dashboard/src/contracts.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, command, need } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

// Inside the transaction, so the receipt and the limit are stored together.
// It gives no authority, so the policy version stays.
export function chain({ tx }: Step, { limit, policyVersion }: Body<"chain">, setLimit: MessageService["setTextLimit"]): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.chain;
  need(limit <= most, "invalid", `Choose at most ${most} messages for a chain.`);
  setLimit("chain", limit);
  return { target: null, result: { limit }, summary: `Agents may write ${limit} ${limit === 1 ? "text" : "texts"} in a row without you.` };
}

// For the next hours no chain is stopped. Everything else that holds agents back
// stays. null ends it, and that works also from a view that is out of date.
export function unattended({ tx }: Step, { hours, policyVersion }: Body<"unattended">, letWork: MessageService["letWork"]): Committed {
  if (hours === null) {
    letWork(null);
    return { target: null, result: { until: null }, summary: "The limit of a chain holds again. Chains count from the start." };
  }
  checkPolicy(tx, policyVersion);
  need(hours <= mostWindowHours, "invalid", `Choose at most ${mostWindowHours} hours.`);
  need(!command(tx, { op: "status" }).frozen, "frozen", "Everything is frozen. Resume before you let agents work without you.");
  letWork(hours);
  return { target: null, result: { hours },
    summary: `Agents may write to each other without the limit of a chain for ${hours} ${hours === 1 ? "hour" : "hours"}. All counts start again.` };
}

// How many texts one agent may write to agents, and as many to the operator.
export function writeLimit({ tx }: Step, { limit, policyVersion }: Body<"write_limit">, setLimit: MessageService["setTextLimit"]): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.perAgent;
  need(limit <= most, "invalid", `Choose at most ${most} messages for one agent.`);
  setLimit("perAgent", limit);
  return { target: null, result: { limit },
    summary: `One agent may write ${limit} ${limit === 1 ? "message" : "messages"} to agents without you, and as many to you.` };
}

// How long a text may wait. failing: how many waiting texts the operator was told
// will fail because of it. More than that are never failed without a word.
export function textWait({ tx }: Step, { hours, failing, policyVersion }: Body<"text_wait">,
  messages: Pick<MessageService, "setTextLimit" | "tooOldAfter">): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.wait;
  need(hours <= most, "invalid", `Choose at most ${most} hours.`);
  const old = messages.tooOldAfter(hours);
  const texts = `${old}${old === mostSince ? " or more" : ""} waiting ${old === 1 ? "message" : "messages"}`;
  need(old <= failing, "stale", `This limit would fail ${texts} now. Look at the latest state and decide again.`);
  messages.setTextLimit("wait", hours);
  return { target: null, result: { hours, failed: old },
    summary: `A message that waits fails after ${hours} ${hours === 1 ? "hour" : "hours"}.${old ? ` ${texts} failed because of this.` : ""}` };
}

// The counts start again after the commit.
// stopped: the transfers that a limit stopped, here or on another computer. The count of this one starts again with the chains.
export function chainResume({ tx }: Step, { policyVersion }: Body<"chain_resume">, stopped: readonly Pick<StoppedTransfer, "where">[] = []): Committed {
  checkPolicy(tx, policyVersion);
  const has = (place: StoppedTransfer["where"]) => stopped.some(({ where }) => where === place);
  return { target: null, result: {}, summary: "Agents may go on writing to each other. All chains start again." +
    (has("here") ? " The count of transfers starts again too, and those that the limit of this computer stopped can be asked for again." : "") +
    (has("there") ? " The limit of transfers on another computer is not changed. What it stopped only leaves this list." : "") };
}
