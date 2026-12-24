// How far agents may write to each other without the operator. The message
// provider keeps the numbers and the counts.
import { textLimits, type MessageService } from "../messages/index.js";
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

// The counts start again after the commit.
export function chainResume({ tx }: Step, { policyVersion }: Body<"chain_resume">): Committed {
  checkPolicy(tx, policyVersion);
  return { target: null, result: {}, summary: "Agents may go on writing to each other. All chains start again." };
}
