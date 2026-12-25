import { expect, test } from "vitest";
import type { Intent, IntentBody } from "../contracts";
import { fixture } from "../fixtures";
import { describeIntent } from "./describe";

test("an action is named with its target, also when that has left the view", () => {
  const view = fixture("Normal day");
  const say = (body: IntentBody) => describeIntent(view, { ...body, operationId: "o", expectedVersion: 1 } as Intent);
  expect(say({ kind: "revoke", agentId: "sable", policyVersion: 1 })).toBe("Revoke the working session of Sable");
  expect(say({ kind: "freeze", enabled: false, policyVersion: 1 })).toBe("Resume all");
  expect(say({ kind: "message", to: { kind: "group", ids: ["rowan", "moss"] }, text: "x".repeat(80), taskId: null,
    replyTo: null, ackRequested: false })).toBe(`Message “${"x".repeat(59)}…” to Rowan, Moss`);
  expect(say({ kind: "device", machineId: "gone", action: "forget", fingerprint: null })).toBe("Forget gone");
  expect(say({ kind: "cancel", taskId: view.tasks[0]!.id, taskVersion: 1 })).toBe(`Cancel “${view.tasks[0]!.title}”`);
});
