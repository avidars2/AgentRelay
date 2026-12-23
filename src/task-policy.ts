export type Tier = "A" | "B" | "C";
export const workKinds = [
  "research", "documentation", "edit", "build", "commit", "assign", "push", "merge",
  "upload", "spend", "deploy", "destructive", "security"
] as const;
export type Work = typeof workKinds[number];
export type Check = "self" | "review" | "build" | "independent" | "human";

// Tier A requires approval for all work
// Tier B requires approval for: push, merge, upload, spend, deploy, destructive
// Tier C requires approval for: deploy, destructive
export function needsApproval(tier: Tier, work: string): boolean {
  if (!workKinds.some(kind => kind === work)) return true;
  if (tier === "A") return true;
  if (tier === "B") {
    return ["push", "merge", "upload", "spend", "deploy", "destructive"].includes(work);
  }
  if (tier === "C") return ["deploy", "destructive"].includes(work);
  return true; // fail closed on unknown tier
}

// Map work to required check type
export function requiredCheck(work: Work): Check {
  if (work === "research" || work === "documentation") return "self";
  if (work === "security") return "independent";
  if (work === "build") return "build";
  if (["deploy", "destructive"].includes(work)) return "human";
  return "review"; // edit, commit, assign, push, merge, upload, spend
}

// Verify actor eligibility for check with evidence
export function mayVerify(
  check: Check, actor: "operator" | "origin" | "owner" | "reviewer", evidence: string
): boolean {
  // Evidence must be nonblank
  if (!evidence || evidence.trim().length === 0) return false;

  switch (check) {
    case "self":
      return actor === "owner";
    case "review":
      return actor === "origin" || actor === "operator";
    case "build":
      return actor === "origin";
    case "independent":
      return actor === "reviewer";
    case "human":
      return actor === "operator";
    default:
      return false; // fail closed on unknown check
  }
}
