import { createHash } from "node:crypto";
import { z } from "zod";
import {
  roles, sessionPresets, workKinds, type Intent
} from "../../../dashboard/src/contracts.js";
import { rolePromptBounds } from "../../../dashboard/src/shared/role-prompts.js";

// Task and agent names follow the task service: opaque keys, never paths.
const key = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,47}$/);
// Identities that the browser or another module made.
const token = z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/);
const note = z.string().trim().min(1).max(240);
const label = z.string().trim().min(1).max(80).nullable();
const version = z.int().positive();
const tier = z.enum(["A", "B", "C"]);
const role = z.enum(roles);
// null is said on purpose. A missing length is refused.
const duration = z.literal([...sessionPresets, null]);
const noEndConfirmed = z.literal(true).optional();
const distinct = (items: string[]) => new Set(items).size === items.length;
const keys = z.array(key).max(8).refine(distinct);
const task = { taskId: key, taskVersion: version };
const policy = { policyVersion: version };
// Only a whole number of a sane size. The highest value of each limit is kept
// where the limit is, and the refusal names it.
const amount = z.int().min(1).max(1_000_000);
const perHour = amount;

const address = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("agent"), id: key }),
  z.strictObject({ kind: z.literal("role"), role }),
  z.strictObject({ kind: z.literal("group"), ids: z.array(key).min(1).max(16) })
]);

// Nobody is named by leaving this out: every chat is a choice of its own (M25).
const users = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("every") }),
  z.strictObject({ kind: z.literal("named"), roles: z.array(role).max(roles.length).refine(distinct),
    agents: z.array(key).max(16).refine(distinct) }).refine(({ roles: named, agents }) => named.length + agents.length > 0)
]);

// No actor field exists. A strict object refuses one that is sent anyway.
function intent<K extends string, S extends z.ZodRawShape>(kind: K, shape: S) {
  return z.strictObject({
    operationId: token, expectedVersion: z.int().nonnegative(), kind: z.literal(kind), ...shape
  });
}

const schema = z.discriminatedUnion("kind", [
  intent("freeze", { enabled: z.boolean(), ...policy }),
  intent("decide", { approvalId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
    // decide() says which decision needs one, in words for the operator.
    approved: z.boolean(), note: z.string().trim().max(240).optional(), ...task, ...policy }),
  intent("message", { to: address, text: z.string().trim().min(1).max(1600),
    taskId: key.nullable(), replyTo: token.nullable(), ackRequested: z.boolean(),
    secretConfirmedFor: z.array(key).min(1).max(16).refine(distinct).optional() }),
  intent("create", { task: z.strictObject({
    title: z.string().trim().min(1).max(120), instruction: note, work: z.enum(workKinds),
    repository: label, milestone: label, priority: z.literal([1, 2, 3]).nullable(),
    requires: keys, resources: keys
  }) }),
  intent("deliver", task),
  intent("correct", { instruction: note, ...task }),
  intent("cancel", task),
  intent("interrupt", task),
  intent("verify", { evidence: note, ...task }),
  intent("resolve", { evidence: note, ...task }),
  intent("reconcile", { evidence: note, ...task,
    outcome: z.enum(["no_effect", "effect_observed", "partial", "stopped"]) }),
  intent("handoff", { target: key, evidence: note, ...task }),
  intent("retire", { outcome: z.enum(["failed", "superseded"]), evidence: note, ...task }),
  intent("grant", { clientId: token, name: z.string().trim().min(1).max(40), role, tier,
    confirmed: z.boolean(), durationMs: duration, noEndConfirmed, ...policy,
    wake: z.strictObject({ enabled: z.boolean(), perHour }).optional(), keepHere: z.boolean().optional() }),
  intent("role", { agentId: key, role, primary: z.boolean(), ...policy }),
  intent("replace", { agentId: key, replacementId: key, evidence: note, ...policy,
    tasks: z.array(z.strictObject(task)).max(50)
      .refine(items => distinct(items.map(item => item.taskId))) }),
  intent("remove", { agentId: key, failing: z.int().min(0).max(1_000_000), ...policy,
    tasks: z.array(z.strictObject(task)).max(50)
      .refine(items => distinct(items.map(item => item.taskId))) }),
  intent("tier", { agentId: key, tier, confirmed: z.boolean(), noEndConfirmed, ...policy }),
  intent("route", { from: role, to: role, tier: tier.nullable(), ...policy }),
  intent("pause", { agentId: key, paused: z.boolean(), ...policy }),
  intent("session", { agentId: key, confirmed: z.boolean(), durationMs: duration, noEndConfirmed, ...policy }),
  intent("revoke", { agentId: key, ...policy }),
  intent("wake", { agentId: key, enabled: z.boolean(), perHour, ...policy }),
  intent("wake_all", { enabled: z.boolean(), ...policy }),
  intent("wake_total", { perHour, ...policy }),
  intent("forget_folder", { folder: z.string().min(1).max(4_096), ...policy }),
  intent("inbox_hold", { minutes: z.int().min(1).max(1_000), ...policy }),
  intent("chain", { limit: amount, ...policy }),
  intent("chain_resume", policy),
  intent("own_restarts", { perHour: z.int().min(1).max(1_000).nullable(), ...policy }),
  intent("unattended", { hours: amount.nullable(), ...policy }),
  intent("write_limit", { limit: amount, ...policy }),
  intent("text_wait", { hours: amount, failing: z.int().min(0).max(1_000_000), ...policy }),
  // Only so long that the request stays small. The action names what is wrong with a text.
  intent("role_prompt", { role, promptVersion: version, prompt: z.string().max(rolePromptBounds.prompt + 4_000).nullable(), ...policy }),
  intent("role_reminder", { role, promptVersion: version, reminder: z.string().max(6_000).nullable(),
    every: z.int().min(1).max(rolePromptBounds.mostEvery).nullable(), ...policy }),
  intent("folder_look", { path: z.string().min(1).max(4_096) }),
  intent("folder_add", { lookId: z.uuidv4(), path: z.string().min(1).max(4_096), users, ...policy }),
  intent("folder_users", { folderId: z.uuidv4(), folderVersion: version, users, ...policy }),
  intent("folder_secrets", { folderId: z.uuidv4(), folderVersion: version, enabled: z.boolean(), ...policy }),
  intent("folder_remove", { folderId: z.uuidv4() }),
  intent("transfer_allow", { questionId: z.uuidv4(), questionVersion: version, add: z.string().min(1).max(4_096).nullable(), ...policy }),
  intent("transfer_refuse", { questionId: z.uuidv4(), silence: z.boolean() }),
  intent("transfer_cancel", { machine: token, transferId: z.uuidv4() }),
  intent("record_clear", policy),
  intent("receive_from", { machineId: token, enabled: z.boolean(), path: z.string().min(1).max(4_096).nullable(), ...policy }),
  intent("received_look", { path: z.string().min(1).max(4_096) }),
  intent("received_choose", { lookId: z.uuidv4(), path: z.string().min(1).max(4_096), filled: z.boolean(), endRunning: z.boolean(), ...policy }),
  intent("received_check", {}),
  intent("received_reserve", { bytes: z.int().min(1), ...policy }),
  intent("received_name", { partId: z.uuidv4(), ...policy }),
  intent("received_delete", { partId: z.uuidv4(), ...policy }),
  intent("folder_check", { folderId: z.uuidv4() }),
  intent("transfer_limit", { limit: amount, ...policy }),
  intent("device", { machineId: token, fingerprint: token.nullable(),
    warning: z.strictObject({ fingerprint: token, firstAt: z.int().nonnegative() }).optional(),
    currentSettings: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    action: z.enum(["trust", "accept_change", "revoke", "forget", "own", "disown"]) })
    // Refused here, before a revoke that carries it could end a session.
    .refine(({ action, currentSettings }) => !currentSettings || action === "accept_change")
]);

// False here stops the build when the schema and the shared contract differ.
type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const mirrorsContract: Same<z.infer<typeof schema>, Intent> = true;

// The problem names the field only. It never repeats what was sent.
export function parseIntent(input: unknown): { intent: Intent } | { problem: string } {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { intent: parsed.data };
  const field = parsed.error.issues[0]?.path.filter(part => typeof part !== "symbol").join(".");
  return { problem: field ? `This action is not valid. Check “${field.slice(0, 60)}”.`
    : "This action is not valid." };
}

// What a retry must repeat exactly. Key order must not matter. A digest, so
// no instruction or message text is stored a second time.
export function requestDigest(intent: Intent): string {
  const { operationId: _, expectedVersion: __, ...body } = intent;
  const ordered = JSON.stringify(body, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value);
  return digest(ordered);
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// A retry of a create that was rolled back may reuse the name.
export const taskIdFor = (operationId: string) => "task-" + digest(operationId).slice(0, 16);

// Names for the service commands of one intent. The task service keeps its
// own receipt for each, so they must be stable and must not collide.
export function commandIds(operationId: string) {
  const stem = "d" + digest(operationId).slice(0, 32);
  return (step = 0) => `${stem}.${step}`;
}
