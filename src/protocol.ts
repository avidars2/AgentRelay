import { z } from "zod";

export const workspace = "ar1";
export const role = z.enum(["game", "unreal"]);
export type Role = z.infer<typeof role>;
const correlation = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const id = { id: correlation };
const waitMs = z.int().min(1).max(45_000);

export const operation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("status") }),
  z.strictObject({ op: z.literal("submit"), ...id }),
  z.strictObject({ op: z.literal("inbox"), id: correlation.optional() }),
  z.strictObject({ op: z.literal("wait"), id: correlation.optional(), ms: waitMs }),
  z.strictObject({ op: z.literal("ack"), ...id }),
  z.strictObject({ op: z.literal("claim"), ...id }),
  z.strictObject({ op: z.literal("reply"), ...id,
    sha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/) }),
  z.strictObject({ op: z.literal("disconnect"), ms: waitMs })
]);
export type Operation = z.infer<typeof operation>;
export type Result = Record<string, unknown>;

export class Denied extends Error {}
export function failure(error: unknown): Result {
  return { error: error instanceof Denied ? error.message : "unavailable" };
}
