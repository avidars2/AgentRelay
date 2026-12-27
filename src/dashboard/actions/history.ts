import type { HistoryEntry, HistoryPage, HistoryQuery, IntentKind } from "../../../dashboard/src/contracts.js";
import type { AuditEntry, Ledger } from "./ledger.js";

// Actions on access and machines. The task journal and the message record
// tell all others themselves.
const kinds = ["freeze", "grant", "role", "replace", "tier", "route", "pause", "session", "revoke", "remove", "wake", "wake_all",
  "wake_total", "inbox_hold", "forget_folder", "chain", "chain_resume", "own_restarts", "unattended", "write_limit", "text_wait", "role_prompt", "role_reminder", "device",
  "folder_look", "folder_add", "folder_users", "folder_secrets", "folder_remove", "transfer_allow", "transfer_refuse", "record_clear",
  "receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "folder_check", "transfer_limit"] as const satisfies
  readonly IntentKind[];
const mostRows = 50;

// Names for the agents of one page. An agent without a name has no entry.
export type NamesOf = (agentIds: readonly string[]) => ReadonlyMap<string, string>;
export type ActionHistory = (query: HistoryQuery, namesOf?: NamesOf) => HistoryPage;

const aboutAgent = (kind: IntentKind) => !["freeze", "route", "wake_all", "wake_total", "inbox_hold", "chain", "chain_resume", "own_restarts", "unattended", "write_limit", "text_wait", "role_prompt", "role_reminder", "device",
  "folder_look", "folder_add", "folder_users", "folder_secrets", "folder_remove", "record_clear",
  "receive_from", "received_look", "received_choose", "received_check", "received_reserve", "received_name", "received_delete", "folder_check", "transfer_limit"].includes(kind);

function actionOf({ kind, detail }: AuditEntry) {
  if (kind === "freeze") return detail.enabled ? "freeze" : "resume";
  if (kind === "pause") return detail.paused ? "pause" : "unpause";
  return kind === "device" ? String(detail.action) : kind;
}

// The recorded operator decisions as history, newest first. The cursor is the
// number of the last row shown.
export function createActionHistory(ledger: Ledger): ActionHistory {
  return ({ search, taskId, cursor, limit = 20 }, namesOf = () => new Map()) => {
    // None of these actions belongs to one task.
    if (taskId) return { entries: [], next: null };
    const size = Math.min(mostRows, Math.max(1, Math.trunc(limit) || 1));
    const rows = ledger.select({ before: cursor === undefined ? null : Number(cursor), limit: size + 1, kinds,
      search: search ?? null });
    const page = rows.slice(0, size);
    const names = namesOf(page.flatMap(row => aboutAgent(row.kind) && row.target ? [row.target] : []));
    return {
      entries: page.map((row): HistoryEntry => {
        const name = aboutAgent(row.kind) && row.target ? names.get(row.target) : undefined;
        return {
          id: `action-${row.seq}`, at: row.at, actor: row.actor, category: row.kind === "device" ? "device" : "authority",
          action: actionOf(row), summary: name ? `${name}: ${row.summary}` : row.summary,
          taskId: null, revision: null, taskVersion: null, evidence: null, deliveries: null, important: true
        };
      }),
      next: rows.length > size ? String(page.at(-1)!.seq) : null
    };
  };
}
