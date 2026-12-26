// Who may write to whom. Only the stored grants and routes decide, both when a
// text is taken and again when it is handed over.
import type { DatabaseSync } from "node:sqlite";
import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import type { End } from "../../../dashboard/src/shared/session-end.js";
import { running } from "../../task-authority.js";
import type { RefusalCode } from "./client-frames.js";

export type Grant = { session: string; role: Role; tier: Tier; expires: End };
// leads: 1 when it holds the primary place of its role.
export type Placed = Grant & { leads: number };
export type Denial = { code: Extract<RefusalCode, "no_route" | "route_tier">; reason: string };

// What the store says about a waiting text, in one statement. from: null once the
// access of its sender was revoked. to: the role that it is for, or null when its
// reader's was. pausedSender: the operator paused the sender.
export type Standing = { from: Pick<Grant, "role" | "tier"> | null; to: Role | null; route: Tier | null; pausedSender: boolean };

export const article = (role: Role) => role === "orchestrator" ? `an ${role}` : `a ${role}`;

// The limit that another computer of the operator has for a text between a chat of
// it and one of this machine, or null. See own.ts.
export type Elsewhere = (sender: string, reader: string, from: Role, to: Role) => Tier | null;
// One of both is enough. When both computers have one, the stricter counts.
const together = (here: Tier | null, there: Tier | null) => here && there ? (here < there ? here : there) : here ?? there;

export function createTextRules(db: DatabaseSync, elsewhere: Elsewhere = () => null) {
  const placed = `SELECT session, role, tier, expires,
    EXISTS (SELECT 1 FROM task_primaries AS p WHERE p.role=g.role AND p.session=g.session) AS leads FROM task_grants AS g`;
  const byKey = db.prepare(`${placed} WHERE fingerprint=?`);
  const bySession = db.prepare(`${placed} WHERE session=?`);
  const senderOf = db.prepare(`SELECT session, role, tier, expires, (SELECT p.session FROM task_primaries AS p JOIN task_grants AS g
    ON g.session=p.session WHERE p.role='orchestrator' AND ${running("g.expires", "?2")}) AS lead, (SELECT role FROM task_grants WHERE session=?3) AS reader,
    (SELECT json_group_array(session) FROM task_grants WHERE role='orchestrator' AND ${running("expires", "?2")}) AS orchestrators FROM task_grants WHERE session=?1`);
  const routeOf = db.prepare("SELECT tier FROM task_routes WHERE sender=? AND recipient=?");
  const holderOf = db.prepare("SELECT session FROM task_primaries WHERE role=?");
  const active = db.prepare(`SELECT session, expires FROM task_grants WHERE ${running()}`);
  const others = db.prepare(`SELECT g.session, g.role, g.tier, g.expires, p.session IS NOT NULL AS leads
    FROM task_grants AS g LEFT JOIN task_primaries AS p ON p.role=g.role AND p.session=g.session
    WHERE ${running("g.expires")} AND g.session<>? ORDER BY g.role, g.session LIMIT 50`);

  const standing = db.prepare(`WITH reader AS (SELECT COALESCE(?3, (SELECT role FROM task_grants WHERE session=?2)) AS role)
    SELECT reader.role AS toRole, g.role, g.tier, r.tier AS route, s.paused FROM reader
      LEFT JOIN task_grants AS g ON g.session=?1
      LEFT JOIN task_routes AS r ON r.sender=g.role AND r.recipient=reader.role
      LEFT JOIN dash_sessions AS s ON s.session=g.session`);

  function judge(from: Pick<Grant, "role" | "tier">, to: Role, route: Tier | null): Denial | null {
    const pair = `${article(from.role)} write to ${article(to)}`;
    if (!route) return { code: "no_route", reason: `No role communication limit lets ${pair}. The operator can add one under Approvals.` };
    if ([from.tier, route].every(tier => tier === "B" || tier === "C")) return null;
    return { code: "route_tier", reason: `Tier A does not let ${pair}. The operator can raise the tier of the ${
      from.tier === "A" ? "agent" : "role communication limit"} under Approvals.` };
  }

  return {
    // Stored grants, also after they ended. Null once access was revoked.
    grantOfKey: (key: string) => byKey.get(key) as Placed | undefined ?? null,
    grantOf: (session: string) => bySession.get(session) as Placed | undefined ?? null,
    // The session of a sender, the primary orchestrator if its own one is running, the role of the
    // reader, and every orchestrator with a running session, in one statement.
    senderOf(session: string, now: number, agent: string): { grant: Grant | null; lead: string | null; reader?: Role | null; orchestrators?: string[] } {
      const row = senderOf.get(session, now, agent) as (Grant & { lead: string | null; reader: Role | null; orchestrators: string }) | undefined;
      if (!row) return { grant: null, lead: null };
      const { lead, reader, orchestrators, ...grant } = row;
      return { grant, lead, reader, orchestrators: JSON.parse(orchestrators) as string[] };
    },
    holder: (role: Role) => { const row = holderOf.get(role); return row ? String(row.session) : null; },
    active: (now: number) => active.all(now) as Pick<Grant, "session" | "expires">[],
    others: (session: string, now: number) => others.all(now, session) as Placed[],

    // Null when a route lets this agent write to that role. Without a route
    // nobody may. Tier A asks the operator about everything, and nobody can
    // approve a text. reader: the agent that holds the role now.
    denial: (from: Pick<Grant, "session" | "role" | "tier">, to: Role, reader: string): Denial | null =>
      judge(from, to, together((routeOf.get(from.role, to)?.tier ?? null) as Tier | null, elsewhere(from.session, reader, from.role, to))),
    // The lowest tier of the two and of the route between them, as for a task. The
    // operator can remove a route after a text went over it. Then it is the lowest one.
    // The route of another computer of his can only make it lower.
    limit(from: Pick<Grant, "session" | "role" | "tier">, to: Pick<Grant, "session" | "role" | "tier">): Tier {
      const here = (routeOf.get(from.role, to.role)?.tier ?? "A") as Tier;
      return [from.tier, to.tier, here, elsewhere(from.session, to.session, from.role, to.role) ?? here].sort()[0]!;
    },
    // The same rule for a stored text. role: the role that it is for, if any.
    standing(sender: string, agent: string, role: Role | null): Standing {
      const row = standing.get(sender, agent, role)!;
      const from = row.role === null ? null : { role: row.role as Role, tier: row.tier as Tier };
      const to = row.toRole as Role | null;
      return { from, to, route: together(row.route as Tier | null, from && to && elsewhere(sender, agent, from.role, to)),
        pausedSender: row.paused === 1 };
    },
    judge
  };
}
export type TextRules = ReturnType<typeof createTextRules>;
