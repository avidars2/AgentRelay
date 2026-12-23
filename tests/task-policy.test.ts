import assert from "node:assert/strict";
import { test } from "node:test";
import {
  needsApproval,
  requiredCheck,
  mayVerify,
} from "../src/task-policy.js";

import type { Tier, Check, Work } from "../src/task-policy.js";
type Actor = "operator" | "origin" | "owner" | "reviewer";

const needsApprovalTable: Array<[Tier, string, boolean]> = [
  // Tier A: always ask
  ["A", "research", true],
  ["A", "edit", true],
  ["A", "build", true],
  ["A", "commit", true],
  ["A", "assign", true],
  ["A", "push", true],
  ["A", "merge", true],
  ["A", "upload", true],
  ["A", "spend", true],
  ["A", "deploy", true],
  ["A", "destructive", true],
  ["A", "security", true],
  ["A", "unknown", true],
  // Tier B: ask push merge upload spend deploy destructive
  ["B", "research", false],
  ["B", "edit", false],
  ["B", "commit", false],
  ["B", "assign", false],
  ["B", "build", false],
  ["B", "security", false],
  ["B", "push", true],
  ["B", "merge", true],
  ["B", "upload", true],
  ["B", "spend", true],
  ["B", "deploy", true],
  ["B", "destructive", true],
  ["B", "unknown", true],
  // Tier C: ask deploy destructive
  ["C", "research", false],
  ["C", "edit", false],
  ["C", "commit", false],
  ["C", "assign", false],
  ["C", "build", false],
  ["C", "push", false],
  ["C", "merge", false],
  ["C", "upload", false],
  ["C", "spend", false],
  ["C", "security", false],
  ["C", "deploy", true],
  ["C", "destructive", true],
  ["C", "unknown", true],
];

const requiredCheckTable: Array<[Work, Check]> = [
  ["research", "self"],
  ["security", "independent"],
  ["build", "build"],
  ["deploy", "human"],
  ["destructive", "human"],
  ["edit", "review"],
  ["commit", "review"],
  ["assign", "review"],
  ["push", "review"],
  ["merge", "review"],
  ["upload", "review"],
  ["spend", "review"],
];

const mayVerifyTable: Array<[Check, Actor, string, boolean]> = [
  // self: owner only
  ["self", "owner", "proof", true],
  ["self", "operator", "proof", false],
  ["self", "origin", "proof", false],
  ["self", "reviewer", "proof", false],
  ["self", "owner", "", false],
  // independent: reviewer only
  ["independent", "reviewer", "proof", true],
  ["independent", "owner", "proof", false],
  ["independent", "operator", "proof", false],
  ["independent", "origin", "proof", false],
  ["independent", "reviewer", "", false],
  // build: origin only
  ["build", "origin", "proof", true],
  ["build", "owner", "proof", false],
  ["build", "operator", "proof", false],
  ["build", "reviewer", "proof", false],
  ["build", "origin", "", false],
  // human: operator only
  ["human", "operator", "proof", true],
  ["human", "owner", "proof", false],
  ["human", "origin", "proof", false],
  ["human", "reviewer", "proof", false],
  ["human", "operator", "", false],
  // review: origin or operator
  ["review", "origin", "proof", true],
  ["review", "operator", "proof", true],
  ["review", "owner", "proof", false],
  ["review", "reviewer", "proof", false],
  ["review", "origin", "", false],
  ["review", "operator", "", false],
];

test("policy matrix and unknown operations", () => {
  for (const [tier, work, expected] of needsApprovalTable) {
    assert.equal(needsApproval(tier, work), expected, tier + "/" + work);
  }
  for (const [work, check] of requiredCheckTable) {
    assert.equal(requiredCheck(work), check, work);
  }
  for (const [check, actor, evidence, expected] of mayVerifyTable) {
    assert.equal(mayVerify(check, actor, evidence), expected, check + "/" + actor);
    assert.equal(mayVerify(check, actor, "  "), false);
  }
});
