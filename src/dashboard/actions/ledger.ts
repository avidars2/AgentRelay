import type { DatabaseSync } from "node:sqlite";
import type { Intent, IntentKind } from "../../../dashboard/src/contracts.js";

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
  chain_resume: ["policyVersion"],
  own_restarts: ["perHour", "policyVersion"],
  unattended: ["hours", "policyVersion"],
  write_limit: ["limit", "policyVersion"],
  text_wait: ["hours", "failing", "policyVersion"],
  role_prompt: ["role", "promptVersion", "policyVersion"],
  role_reminder: ["role", "every", "promptVersion", "policyVersion"],
  folder_look: [],
  folder_add: ["users", "policyVersion"],
  folder_users: ["folderId", "folderVersion", "users", "policyVersion"],
  folder_secrets: ["folderId", "folderVersion", "enabled", "policyVersion"],
  folder_remove: ["folderId"],
  transfer_allow: ["questionId", "questionVersion", "policyVersion"],
  transfer_refuse: ["questionId", "silence"],
  transfer_cancel: ["machine", "transferId"],
  record_clear: ["policyVersion"],
  receive_from: ["machineId", "enabled", "policyVersion"],
  received_look: [],
  received_choose: ["filled", "endRunning", "policyVersion"],
  received_check: [],
  received_reserve: ["bytes", "policyVersion"],
  received_name: ["partId", "policyVersion"],
  received_delete: ["partId", "policyVersion"],
  folder_check: ["folderId"],
  transfer_limit: ["limit", "policyVersion"],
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
  seq: number; operationId: string; at: number; actor: "operator"; kind: IntentKind;
  target: string | null; detail: Record<string, unknown>; summary: string;
};
export type Ledger = ReturnType<typeof openLedger>;

export type LedgerFilter = {
  before: number | null; limit: number; kinds: readonly IntentKind[]; search: string | null;
};

const entry = (row: Record<string, unknown>): AuditEntry => ({
  seq: Number(row.seq), operationId: String(row.operation), at: Number(row.at),
  actor: "operator", kind: String(row.kind) as IntentKind,
  target: row.target === null ? null : String(row.target),
  detail: JSON.parse(String(row.detail)), summary: String(row.summary)
});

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

  return {
    find(operationId: string) {
      const row = db.prepare("SELECT request, summary FROM dash_actions WHERE operation=?")
        .get(operationId);
      return row ? { request: String(row.request), summary: String(row.summary) } : null;
    },

    record(intent: Intent, request: string, at: number, done: Committed) {
      if (!db.isTransaction) throw Error("Ledger write outside transaction");
      db.prepare(`INSERT INTO dash_actions
        (operation, request, at, actor, kind, target, detail, summary) VALUES (?,?,?,?,?,?,?,?)`)
        .run(intent.operationId, request, at, "operator", intent.kind, done.target,
          JSON.stringify({ ...redact(intent), result: done.result }), done.summary.slice(0, longest(intent.kind)));
    },

    // Newest first. Pass the last seq of a page to read the page before it.
    page(before: number | null, limit: number): AuditEntry[] {
      const size = Math.min(50, Math.max(1, Math.trunc(limit) || 1));
      return db.prepare(`SELECT seq, operation, at, kind, target, detail, summary FROM dash_actions
        WHERE seq < ? ORDER BY seq DESC LIMIT ?`)
        .all(before ?? Number.MAX_SAFE_INTEGER, size).map(entry);
    },

    // The same, of some kinds only. search is matched as the task journal
    // matches it, with the function that it adds to this handle.
    select(filter: LedgerFilter): AuditEntry[] {
      return db.prepare(`SELECT seq, operation, at, kind, target, detail, summary FROM dash_actions
        WHERE seq < :before AND kind IN (SELECT value FROM json_each(:kinds))
          AND (:search IS NULL OR dash_matches(:search, summary, kind, actor, target))
        ORDER BY seq DESC LIMIT :limit`)
        .all({ before: filter.before ?? Number.MAX_SAFE_INTEGER, kinds: JSON.stringify(filter.kinds),
          search: filter.search?.toUpperCase().normalize("NFC") ?? null, limit: filter.limit }).map(entry);
    }
  };
}
