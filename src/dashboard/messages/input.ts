import { z } from "zod";
import { roles, type DenialCode, type Role } from "../../../dashboard/src/contracts.js";

export const bounds = {
  text: 1_600, reply: 3_200, reason: 240, recipients: 16, operation: 100, request: 200,
  // Texts that may wait or be under way for one agent at a time. The operator,
  // the other agents and the copies for the orchestrator each have so many.
  waiting: 50,
  // The same for texts of the operator from other computers of his, all together.
  own: 10
} as const;

// A refusal for the caller to report as { status: "denied", code, message }.
// Nothing was stored, changed or sent. The message is written for the operator
// and never repeats the refused input. Any other error is a fault, not a refusal.
export class MessageRefused extends Error {
  override readonly name = "MessageRefused";
  constructor(readonly code: DenialCode, message: string) { super(message); }
}

export const messageId = /^m-([1-9]\d{0,14})$/;
// Agent and task names are opaque here. Only their size and shape are bounded.
export const name = z.string().regex(/^[^\s\p{Cc}]{1,64}$/u);
// Stands for the recipient while nobody holds a role, in the words that the
// preview uses. It is no agent name, so no text can ever be handed to it.
export const nextPrimary = (role: Role) => `next primary ${role}`;
export const isNextPrimary = (agent: string) => roles.some(role => agent === nextPrimary(role));
const address = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("agent"), id: name }),
  z.strictObject({ kind: z.literal("role"), role: z.enum(roles) }),
  z.strictObject({ kind: z.literal("group"), ids: z.array(name).min(1).max(bounds.recipients) })
]);
const body = {
  operationId: z.string().min(1).max(bounds.operation),
  to: address,
  text: z.string().max(bounds.text).refine(text => text.trim().length > 0),
  taskId: name.nullable(),
  replyTo: z.string().regex(messageId).nullable(),
  ackRequested: z.boolean()
};
// Strict, so a sender or actor field from a browser is refused, not ignored.
// secretConfirmedFor exists here alone: what an agent writes has no such field.
export const intent = z.strictObject({ ...body, kind: z.literal("message"), expectedVersion: z.number(),
  secretConfirmedFor: z.array(name).min(1).max(bounds.recipients).optional() });
export const posted = z.strictObject({ ...body, sender: name,
  kind: z.enum(["instruction", "message", "coordination", "correction"]) });
export type Posted = z.infer<typeof posted>;
export const recipientList = z.array(z.union([name, z.enum(roles.map(nextPrimary))])).min(1).max(bounds.recipients);

export const historyQuery = z.strictObject({
  search: z.string().optional(), taskId: z.string().max(64).optional(), importantOnly: z.boolean().optional(),
  cursor: z.string().optional(), limit: z.number().optional()
});

const reason = z.string().min(1);
export const submission = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("submitted"), request: z.string().min(1).max(bounds.request) }),
  z.strictObject({ state: z.enum(["deferred", "failed", "unsupported"]), reason })
]);
const request = z.string().min(1).max(bounds.request);
export const transportEvent = z.union([
  z.strictObject({ type: z.literal("route"), agent: name }),
  z.strictObject({ type: z.literal("outcome"), request, state: z.literal("delivered"),
    reply: z.string().min(1).max(bounds.reply).nullable() }),
  z.strictObject({ type: z.literal("outcome"), request, state: z.enum(["acknowledged", "accepted"]) }),
  z.strictObject({ type: z.literal("outcome"), request, state: z.enum(["failed", "unknown", "waiting"]), reason }),
  z.strictObject({ type: z.literal("outcome"), request, state: z.literal("returned") })
]);

export function parse<T>(schema: z.ZodType<T>, input: unknown, what: string): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new MessageRefused("invalid", `${what} is not valid.`);
  return result.data;
}
