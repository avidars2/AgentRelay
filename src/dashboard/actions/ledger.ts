import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Intent, IntentKind, Tier } from "../../../dashboard/src/contracts.js";
import type { ActionOrigin } from "../../../dashboard/src/live/contracts/service.js";

// The fields of each intent that the audit record keeps. Instructions,
// notes, evidence, message text, names, folders and fingerprints are left out.
const kept = {
  freeze: ["enabled", "policyVersion"],
  decide: ["approvalId", "approved", "taskVersion", "policyVersion"],
  message: ["to", "taskId", "replyTo", "ackRequested", "secretConfirmedFor"],
  create: [],
  deliver: ["taskVersion"],
  correct: ["taskVersion"],
  cancel: ["taskVersion"],
  interrupt: ["taskVersion"],
  verify: ["taskVersion"],
  resolve: ["taskVersion"],
  reconcile: ["taskVersion", "outcome"],
  handoff: ["taskVersion", "target"],
  retire: ["taskVersion", "outcome"],
  grant: ["role", "tier", "confirmed", "durationMs", "noEndConfirmed", "wake", "keepHere", "policyVersion"],
  role: ["role", "primary", "policyVersion"],
  replace: ["replacementId", "tasks", "policyVersion"],
  tier: ["tier", "confirmed", "noEndConfirmed", "policyVersion"],
  route: ["from", "to", "tier", "policyVersion"],
  pause: ["paused", "policyVersion"],
  session: ["confirmed", "durationMs", "noEndConfirmed", "policyVersion"],
  revoke: ["policyVersion"],
  remove: ["tasks", "failing", "policyVersion"],
  wake: ["enabled", "perHour", "policyVersion"],
  wake_all: ["enabled", "policyVersion"],
  wake_total: ["perHour", "policyVersion"],
  inbox_hold: ["minutes", "policyVersion"],
  forget_folder: ["policyVersion"],
  chain: ["limit", "policyVersion"],
  chain_resume: ["waiting", "policyVersion"],
  own_restarts: ["perHour", "policyVersion"],
  unattended: ["hours", "policyVersion"],
  write_limit: ["limit", "policyVersion"],
  text_wait: ["hours", "failing", "policyVersion"],
  role_prompt: ["role", "promptVersion", "policyVersion"],
  role_reminder: ["role", "every", "promptVersion", "policyVersion"],
  remote_view: ["stricter", "policyVersion"],
  remote_places: ["limit", "policyVersion"],
  remote_minutes: ["minutes", "policyVersion"],
  device: ["action"]
} as const satisfies { [K in IntentKind]: readonly (keyof Extract<Intent, { kind: K }>)[] };

function redact(intent: Intent) {
  const fields: readonly string[] = kept[intent.kind];
  const detail: Record<string, unknown> = { expectedVersion: intent.expectedVersion };
  for (const [name, value] of Object.entries(intent)) if (fields.includes(name)) detail[name] = value;
  if (intent.kind === "create") {
    const { work, priority, requires, resources } = intent.task;
    Object.assign(detail, { work, priority, requires, resources });
  }
  return detail;
}

export type Committed = {
  summary: string;
  // The task, agent, client or machine that the action was about.
  target: string | null;
  // What the service stored: new versions, phase and hold. Never free text.
  result: Record<string, unknown>;
};
export type AuditEntry = {
  seq: number; operationId: string; at: number; actor: "operator" | "service"; kind: IntentKind;
  target: string | null; detail: Record<string, unknown>; summary: string;
  // Null: recorded by an earlier version, or the action came through no transport.
  origin: ActionOrigin | null;
};
export type Ledger = ReturnType<typeof openLedger>;

export type LedgerFilter = {
  before: number | null; limit: number; kinds: readonly IntentKind[]; search: string | null;
};

function entry(row: Record<string, unknown>): AuditEntry {
  const { origin = null, ...detail } = JSON.parse(String(row.detail));
  return {
    seq: Number(row.seq), operationId: String(row.operation), at: Number(row.at),
    actor: row.actor === "service" ? "service" : "operator", kind: String(row.kind) as IntentKind,
    target: row.target === null ? null : String(row.target),
    detail, summary: String(row.summary), origin
  };
}

// The one thing that the service itself changes here, see arrive() in sessions/index.ts.
export const loweredAtRestart = "The agent came back after a restart, so its tier went from C to B. " +
  "Confirm C again if you want it. Earlier approvals must be given again.";

// The answer to a device action can name each chat that a choice was for. The only other
// one that can pass 400 is that of removed trust in a machine with a very long name.
const longest = (kind: IntentKind) => kind === "device" ? 4_000 : 400;

// One row is both the receipt of an operation and its audit record. It is
// written in the transaction of the action, so it exists exactly when the
// action happened.
export function openLedger(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_actions (
    seq INTEGER PRIMARY KEY, operation TEXT NOT NULL UNIQUE, request TEXT NOT NULL,
    at INTEGER NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, target TEXT,
    detail TEXT NOT NULL, summary TEXT NOT NULL
  )`);
  // Whether an action set nothing, because the same value was there. Damaged detail counts as one that did.
  const unchanged = "CASE WHEN json_valid(detail) AND json_extract(detail, '$.result.unchanged') = 1 THEN 1 ELSE 0 END";
  // For lastTiers(), which every new view asks. An older build leaves it alone. However many rows
  // set nothing, none of them is read.
  db.exec(`CREATE INDEX IF NOT EXISTS dash_actions_tier_set ON dash_actions (target, ${unchanged}, seq) WHERE kind = 'tier'`);

  return {
    // The newest choice of a tier for each of these agents. What the service lowered is nobody's choice. The operation of an action begins with
    // relay: when a remote browser sent it. Only a stored origin that is the machine's counts as that.
    // afar is null for every other row, also for one from before origins were stored.
    lastTiers(agentIds: readonly string[]) {
      return new Map(db.prepare(`SELECT asked.value AS agent, CASE WHEN a.operation GLOB 'relay:*' THEN 1
            WHEN json_valid(a.detail) AND json_extract(a.detail, '$.origin.transport') = 'local' THEN 0 END AS afar,
          CASE WHEN json_valid(a.detail) THEN json_extract(a.detail, '$.tier') END AS tier
        FROM json_each(?) AS asked JOIN dash_actions AS a
          ON a.seq = (SELECT seq FROM dash_actions WHERE kind = 'tier' AND target = asked.value AND ${unchanged} = 0 AND actor = 'operator' ORDER BY seq DESC LIMIT 1)`)
        .all(JSON.stringify(agentIds)).map(({ agent, afar, tier }) =>
          [String(agent), { tier: tier === "A" || tier === "B" || tier === "C" ? tier as Tier : null, afar: afar === null ? null : afar === 1 }]));
    },

    find(operationId: string) {
      const row = db.prepare("SELECT request, summary FROM dash_actions WHERE operation=?")
        .get(operationId);
      return row ? { request: String(row.request), summary: String(row.summary) } : null;
    },

    record(intent: Intent, request: string, at: number, done: Committed, origin?: ActionOrigin) {
      if (!db.isTransaction) throw Error("Ledger write outside transaction");
      db.prepare(`INSERT INTO dash_actions
        (operation, request, at, actor, kind, target, detail, summary) VALUES (?,?,?,?,?,?,?,?)`)
        .run(intent.operationId, request, at, "operator", intent.kind, done.target,
          JSON.stringify({ ...redact(intent), result: done.result,
            // By name, so nothing else of a session can get in here.
            ...origin && { origin: { transport: origin.transport, session: origin.session,
              ...origin.proven && { proven: { method: origin.proven.method, at: origin.proven.at } },
              ...origin.covered && { covered: { method: origin.covered.method, at: origin.covered.at } } } } }), done.summary.slice(0, longest(intent.kind)));
    },

    // The service lowered an agent from tier C. No operation of the operator can have this id.
    lowered(agent: string, at: number, policyVersion: number) {
      if (!db.isTransaction) throw Error("Ledger write outside transaction");
      db.prepare(`INSERT INTO dash_actions
        (operation, request, at, actor, kind, target, detail, summary) VALUES (?,?,?,?,?,?,?,?)`)
        .run(`service:${randomUUID()}`, "", at, "service", "tier", agent,
          JSON.stringify({ tier: "B", reason: "restart", result: { policyVersion } }), loweredAtRestart);
    },

    // Newest first. Pass the last seq of a page to read the page before it.
    page(before: number | null, limit: number): AuditEntry[] {
      const size = Math.min(50, Math.max(1, Math.trunc(limit) || 1));
      return db.prepare(`SELECT seq, operation, at, actor, kind, target, detail, summary FROM dash_actions
        WHERE seq < ? ORDER BY seq DESC LIMIT ?`)
        .all(before ?? Number.MAX_SAFE_INTEGER, size).map(entry);
    },

    // The same, of some kinds only. search is matched as the task journal
    // matches it, with the function that it adds to this handle.
    select(filter: LedgerFilter): AuditEntry[] {
      return db.prepare(`SELECT seq, operation, at, actor, kind, target, detail, summary FROM dash_actions
        WHERE seq < :before AND kind IN (SELECT value FROM json_each(:kinds))
          AND (:search IS NULL OR dash_matches(:search, summary, kind, actor, target))
        ORDER BY seq DESC LIMIT :limit`)
        .all({ before: filter.before ?? Number.MAX_SAFE_INTEGER, kinds: JSON.stringify(filter.kinds),
          search: filter.search?.toUpperCase().normalize("NFC") ?? null, limit: filter.limit }).map(entry);
    }
  };
}
