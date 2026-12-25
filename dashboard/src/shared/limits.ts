// Limits between roles, in words. For text a limit is also the permission: the
// service takes no text between two roles without one, and none at tier A.
import type { Role, RouteRule, Tier, WorkspaceView } from "../contracts";

export type Direction = Pick<RouteRule, "from" | "to">;
export const limitOf = (view: WorkspaceView, { from, to }: Direction) =>
  view.routes.find(rule => rule.from === from && rule.to === to)?.tier ?? null;

export const roleOf = (role: Role) => `${role === "orchestrator" ? "an" : "a"} ${role}`;
export const textRule = (from: Role, to: Role, tier: Tier | null) => tier === null || tier === "A"
  ? `No agent that is ${roleOf(from)} may write messages to ${roleOf(to)}.`
  : `An agent that is ${roleOf(from)} may write messages to ${roleOf(to)}, unless its own tier is A.`;

// Both directions between one role and each of the others. A role with itself is one.
export const directions = (role: Role, others: readonly Role[]): Direction[] => others.flatMap(other =>
  [{ from: role, to: other }, ...other === role ? [] : [{ from: other, to: role }]]);
