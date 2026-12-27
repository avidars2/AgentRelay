import { z } from "zod";
import { workKinds } from "./task-policy.js";

// A service owns exactly one workspace. Keys are opaque names, never paths.
const key = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}$/);
const note = z.string().trim().min(1).max(240);
const tier = z.enum(["A", "B", "C"]);
const role = z.enum(["orchestrator", "builder", "reviewer"]);
const fingerprint = z.string().regex(/^[a-f0-9]{32}$/);
const change = { opId: key, id: key, version: z.int().positive() };
// Display labels for the operator dashboard. No rule reads them.
const label = z.string().trim().min(1).max(80).nullable().optional();
const evidence = { ...change, evidence: note };

export const taskCommand = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("status") }),
  z.strictObject({ op: z.literal("list"), after: z.int().nonnegative().optional() }),
  z.strictObject({ op: z.literal("read"), id: key, version: z.int().positive().optional() }),
  z.strictObject({
    op: z.literal("create"), opId: key, id: key, work: z.enum(workKinds),
    instruction: note, resources: z.array(key).max(8).default([]),
    requires: z.array(key).max(8).default([]),
    timeoutMs: z.int().min(1000).max(7_200_000).default(7_200_000),
    title: z.string().trim().min(1).max(120).optional(), repository: label, milestone: label,
    priority: z.literal([1, 2, 3]).nullable().optional()
  }),
  z.strictObject({ op: z.enum(["deliver", "accept", "start", "acknowledge",
    "cancel", "interrupt"]), ...change }),
  z.strictObject({ op: z.literal("correct"), ...change, instruction: note }),
  z.strictObject({ op: z.enum(["report", "verify", "conflict", "block"]), ...evidence })
]);

// These commands are accepted on the operator's stdin only.
export const operatorCommand = z.union([
  taskCommand,
  // keepVersion: a freeze while everything is frozen leaves the version of the rules as it is.
  z.strictObject({ op: z.literal("freeze"), enabled: z.boolean(), keepVersion: z.boolean().optional() }),
  z.strictObject({ op: z.literal("grant"), fingerprint, role,
    tier: tier.default("B"), ttlMs: z.int().min(1000).max(604_800_000).default(28_800_000),
    // Never takes the primary place of the role, also while nobody holds it.
    supporting: z.literal(true).optional() }),
  z.strictObject({ op: z.literal("primary"), session: key }),
  z.strictObject({ op: z.literal("role"), session: key, role, primary: z.boolean() }),
  z.strictObject({ op: z.literal("revoke"), session: key }),
  z.strictObject({ op: z.literal("tier"), session: key, tier }),
  z.strictObject({ op: z.literal("route"), from: role, to: role, tier: tier.nullable() }),
  // Only the operator approves, and needs no reason for it.
  z.strictObject({ op: z.literal("approve"), ...change, evidence: note.optional() }),
  z.strictObject({ op: z.enum(["resolve", "fail", "supersede"]), ...evidence }),
  z.strictObject({ op: z.literal("handoff"), ...evidence, target: key }),
  z.strictObject({ op: z.literal("transferOrigin"), ...evidence, target: key }),
  z.strictObject({ op: z.literal("reconcile"), ...evidence,
    outcome: z.enum(["no_effect", "effect_observed", "partial", "stopped"]) })
]);

export type OperatorCommand = z.infer<typeof operatorCommand>;
export type Mutation = Extract<OperatorCommand, { opId: string }>;
export type Grant = Extract<OperatorCommand, { op: "grant" }>;
export type Role = Grant["role"];
