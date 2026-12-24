// How far agents may write to each other without the operator. The message
// provider keeps the numbers and the counts.
import { mostSince, textLimits, type MessageService } from "../messages/index.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

// Inside the transaction, so the receipt and the limit are stored together.
// It gives no authority, so the policy version stays.
export function chain({ tx }: Step, { limit, policyVersion }: Body<"chain">, setLimit: MessageService["setTextLimit"]): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.chain;
  need(limit <= most, "invalid", `Choose at most ${most} texts for a chain.`);
  setLimit("chain", limit);
  return { target: null, result: { limit }, summary: `Agents may write ${limit} ${limit === 1 ? "text" : "texts"} in a row without you.` };
}

// How many texts one agent may write to agents, and as many to the operator.
export function writeLimit({ tx }: Step, { limit, policyVersion }: Body<"write_limit">, setLimit: MessageService["setTextLimit"]): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.perAgent;
  need(limit <= most, "invalid", `Choose at most ${most} texts for one agent.`);
  setLimit("perAgent", limit);
  return { target: null, result: { limit },
    summary: `One agent may write ${limit} ${limit === 1 ? "text" : "texts"} to agents without you, and as many to you.` };
}

// How long a text may wait. failing: how many waiting texts the operator was told
// will fail because of it. More than that are never failed without a word.
export function textWait({ tx }: Step, { hours, failing, policyVersion }: Body<"text_wait">,
  messages: Pick<MessageService, "setTextLimit" | "tooOldAfter">): Committed {
  checkPolicy(tx, policyVersion);
  const { most } = textLimits.wait;
  need(hours <= most, "invalid", `Choose at most ${most} hours.`);
  const old = messages.tooOldAfter(hours);
  const texts = `${old}${old === mostSince ? " or more" : ""} waiting ${old === 1 ? "text" : "texts"}`;
  need(old <= failing, "stale", `This limit would fail ${texts} now. Look at the latest state and decide again.`);
  messages.setTextLimit("wait", hours);
  return { target: null, result: { hours, failed: old },
    summary: `A text that waits fails after ${hours} ${hours === 1 ? "hour" : "hours"}.${old ? ` ${texts} failed because of this.` : ""}` };
}

// The counts start again after the commit.
export function chainResume({ tx }: Step, { policyVersion }: Body<"chain_resume">): Committed {
  checkPolicy(tx, policyVersion);
  return { target: null, result: {}, summary: "Agents may go on writing to each other. All chains start again." };
}
