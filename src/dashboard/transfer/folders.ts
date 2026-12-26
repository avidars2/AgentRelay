// The approved folders of this computer (M21 to M25). Only actions of the page write here.
// A chat gets what an entry gives only while the entry names it, and an entry holds the real
// path that the operator saw. desk.ts looks at the disk before each use.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ApprovedFolder, FolderUsers, Role } from "../../../dashboard/src/contracts.js";
import { askLimits } from "../../../dashboard/src/shared/transfer.js";
import { holds, type System } from "./places.js";

export type FolderEntry = Omit<ApprovedFolder, "state" | "lookedAt">;
export type Chat = { session: string; role: Role };

// Whether this entry is for that chat. An entry for somebody else lends nothing (M24).
export const lends = ({ users }: Pick<FolderEntry, "users">, { session, role }: Chat) =>
  users.kind === "every" || users.roles.includes(role) || users.agents.includes(session);
const sameUsers = (one: FolderUsers, other: FolderUsers) => {
  const plain = (users: FolderUsers) => JSON.stringify(users.kind === "every" ? [] : [[...users.roles].sort(), [...users.agents].sort()]);
  return plain(one) === plain(other);
};

export function openFolders(db: DatabaseSync, system: System) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_approved_folders (
    id TEXT PRIMARY KEY, path TEXT NOT NULL, users TEXT NOT NULL, secrets INTEGER NOT NULL,
    version INTEGER NOT NULL, added INTEGER NOT NULL, changed INTEGER NOT NULL, used INTEGER
  )`);
  const entry = (row: Record<string, unknown>): FolderEntry => ({
    id: String(row.id), version: Number(row.version), path: String(row.path), users: JSON.parse(String(row.users)) as FolderUsers,
    secrets: row.secrets !== 0, addedAt: Number(row.added), changedAt: Number(row.changed), usedAt: row.used as number | null
  });
  // Each view asks for the list. Only this file writes it, so while there never was an entry no look is needed.
  let none = !db.prepare("SELECT 1 FROM dash_approved_folders LIMIT 1").get();
  const all = () => none ? [] : db.prepare("SELECT * FROM dash_approved_folders ORDER BY path, added, id").all().map(entry);
  const get = (id: string) => { const row = db.prepare("SELECT * FROM dash_approved_folders WHERE id=?").get(id); return row ? entry(row) : null; };
  // As it stands in a view, with room for the fields that desk.ts adds.
  const size = (rows: readonly FolderEntry[]) => Buffer.byteLength(JSON.stringify(rows)) + rows.length * 64;
  const fits = (rows: readonly FolderEntry[]) => size(rows) <= askLimits.folderBytes;

  const has = (item: Pick<FolderEntry, "path">, path: string) => item.path === path || holds(item.path, path, system);
  return {
    all, get, has,
    // The entries for this chat that hold a path by its text, or are it.
    around: (chat: Chat, path: string) => all().filter(item => lends(item, chat) && has(item, path)),
    // One path can have several entries for different users. Two that say the same are one too many.
    add(path: string, users: FolderUsers, at: number): string | "known" | "known_unchecked" | "full" {
      const rows = all();
      const same = rows.find(item => item.path === path && sameUsers(item.users, users));
      if (same) return same.secrets ? "known" : "known_unchecked";
      const id = randomUUID();
      none = false;
      if (!fits([...rows, { id, version: 1, path, users, secrets: true, addedAt: at, changedAt: at, usedAt: at }])) return "full";
      db.prepare("INSERT INTO dash_approved_folders VALUES (?,?,?,1,1,?,?,NULL)").run(id, path, JSON.stringify(users), at, at);
      return id;
    },
    setUsers(id: string, users: FolderUsers, at: number): boolean {
      if (!fits(all().map(item => item.id === id ? { ...item, users } : item))) return false;
      db.prepare("UPDATE dash_approved_folders SET users=?, version=version+1, changed=? WHERE id=?").run(JSON.stringify(users), at, id);
      return true;
    },
    setSecrets(id: string, on: boolean, at: number) {
      db.prepare("UPDATE dash_approved_folders SET secrets=?, version=version+1, changed=? WHERE id=?").run(Number(on), at, id);
    },
    remove: (id: string) => Number(db.prepare("DELETE FROM dash_approved_folders WHERE id=?").run(id).changes) === 1,
    touch(ids: readonly string[], at: number) {
      db.prepare("UPDATE dash_approved_folders SET used=? WHERE id IN (SELECT value FROM json_each(?))").run(at, JSON.stringify(ids));
    }
  };
}
export type Folders = ReturnType<typeof openFolders>;
