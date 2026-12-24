import { expect, test } from "vitest";
import * as service from "../../../src/task-policy";
import { workKinds } from "../contracts";
import { mayVerify, needsApproval, requiredCheck } from "./rules";

test("the preview policy tables equal those of the real service", () => {
  for (const work of workKinds) {
    expect(requiredCheck(work)).toBe(service.requiredCheck(work));
    for (const tier of ["A", "B", "C"] as const) {
      expect(needsApproval(tier, work)).toBe(service.needsApproval(tier, work));
    }
  }
  for (const check of ["self", "review", "build", "independent", "human"] as const) {
    for (const actor of ["operator", "origin", "owner", "reviewer"] as const) {
      expect(mayVerify(check, actor)).toBe(service.mayVerify(check, actor, "seen"));
    }
  }
});
