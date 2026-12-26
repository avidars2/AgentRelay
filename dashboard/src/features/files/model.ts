import type { Agent, ApprovedFolder, FolderLook, FolderUsers, WorkspaceView } from "../../contracts";
import { shownPath } from "../../shared/transfer";

// As the service: after this a look is too old for the second step.
export const lookHolds = 600_000;
// A look counts only for the path that stands in the field, so an old one never reads as the answer.
export const lookFor = (view: WorkspaceView, typed: string): FolderLook | null => {
  const look = view.folderLook;
  return look && typed && look.given === shownPath(typed) && view.now - look.at <= lookHolds ? look : null;
};

// Those that the service takes by name: chats that joined on this computer, with a running session.
export const canBeNamed = (view: WorkspaceView, agent: Agent) => agent.kind === "client" && !!agent.session && agent.session.expires > view.now;
export const mostChats = 16;

const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
export function usersText(users: FolderUsers, nameOf: (id: string) => string) {
  if (users.kind === "every") return "Every chat of this computer with a working session";
  return list([...users.roles.length ? [`${users.roles.length > 1 ? "the roles" : "the role"} ${list(users.roles)}`] : [], ...users.agents.map(nameOf)])
    .replace(/^the/, "The");
}
export const sameUsers = (one: FolderUsers, other: FolderUsers) => {
  const plain = (users: FolderUsers) => JSON.stringify(users.kind === "every" ? [] : [users.roles.toSorted(), users.agents.toSorted()]);
  return plain(one) === plain(other);
};

// Compared as loosely as a disk could, and also where only named chats decide, because this only warns.
const parts = (path: string) => path.normalize("NFC").toLowerCase().split(path.startsWith("/") ? "/" : /[\\/]/).filter(Boolean);
const holds = (outer: string, inner: string) => parts(outer).every((part, at) => part === parts(inner)[at]);
const mayShare = (one: FolderUsers, other: FolderUsers) => one.kind === "every" || other.kind === "every" ||
  one.agents.length > 0 || other.agents.length > 0 || one.roles.some(role => other.roles.includes(role));
// Those whom a change takes off an entry. Null: nobody.
export function takenOff(before: FolderUsers, after: FolderUsers): FolderUsers | null {
  if (after.kind === "every") return null;
  if (before.kind === "every") return before;
  const roles = before.roles.filter(role => !after.roles.includes(role)), agents = before.agents.filter(id => !after.agents.includes(id));
  return roles.length + agents.length ? { kind: "named", roles, agents } : null;
}
// The check runs for a file while one entry of the chat that holds it has it on. So without this
// entry, or for a chat that it does not name any more, an entry with the check off can decide alone.
// whom: those who lose this entry.
export function losesCheck(folders: ApprovedFolder[], entry: ApprovedFolder, whom: FolderUsers | null = entry.users) {
  const off = !entry.secrets || !whom ? [] : folders.filter(item => item.id !== entry.id && !item.secrets && mayShare(item.users, whom));
  const around = off.some(item => holds(item.path, entry.path));
  return { around, inside: around ? [] : off.filter(item => holds(entry.path, item.path)).map(item => item.path) };
}
