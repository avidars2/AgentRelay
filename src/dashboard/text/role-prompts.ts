// The stored role prompts. A role without a row, and a text that is null, follows
// what AgentRelay ships, also after an update. Only an operator action writes here.
import type { DatabaseSync } from "node:sqlite";
import { roles, type Role, type RolePrompt } from "../../../dashboard/src/contracts.js";
import { defaultPrompts, defaultReminder, defaultRolePrompt, tidyPrompt } from "../../../dashboard/src/shared/role-prompts.js";

// every: 0 is off.
type Row = { prompt: string | null; reminder: string | null; every: number; version: number };

export function openRolePrompts(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_role_prompts (
    role TEXT PRIMARY KEY, prompt TEXT, reminder TEXT, every INTEGER NOT NULL, version INTEGER NOT NULL
  ) WITHOUT ROWID`);
  const rowOf = db.prepare("SELECT prompt, reminder, every, version FROM dash_role_prompts WHERE role=?");
  const store = db.prepare("INSERT INTO dash_role_prompts VALUES (?,?,?,?,?) ON CONFLICT(role) DO UPDATE SET " +
    "prompt=excluded.prompt, reminder=excluded.reminder, every=excluded.every, version=excluded.version");

  // The view and each handed text ask, so this costs no statement. Nothing is kept
  // from inside a transaction, which may still be undone.
  const known = new Map<Role, RolePrompt>();
  function of(role: Role): RolePrompt {
    const now = known.get(role) ?? read(role);
    if (!db.isTransaction) known.set(role, now);
    return { ...now };
  }
  function read(role: Role): RolePrompt {
    const row = rowOf.get(role) as Row | undefined;
    if (!row) return defaultRolePrompt(role);
    return { role, version: row.version, prompt: row.prompt ?? defaultPrompts[role], promptIsDefault: row.prompt === null,
      reminder: row.reminder ?? defaultReminder(role), reminderIsDefault: row.reminder === null, every: row.every || null };
  }
  // A text that says the same as the default is the default.
  const own = (text: string, standard: string) => tidyPrompt(text) === standard ? null : tidyPrompt(text);
  function save(role: Role, now: RolePrompt) {
    store.run(role, own(now.prompt, defaultPrompts[role]), own(now.reminder, defaultReminder(role)), now.every ?? 0, now.version + 1);
    known.delete(role);
    return of(role);
  }

  return {
    of,
    list: () => roles.map(of),
    // Inside the transaction of the action. The caller has checked the text.
    setPrompt: (role: Role, prompt: string | null) => save(role, { ...of(role), prompt: prompt ?? defaultPrompts[role] }),
    setReminder: (role: Role, reminder: string | null, every: number | null) =>
      save(role, { ...of(role), reminder: reminder ?? defaultReminder(role), every })
  };
}
export type RolePrompts = ReturnType<typeof openRolePrompts>;
