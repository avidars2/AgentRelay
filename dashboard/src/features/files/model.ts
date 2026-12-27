import { roles, type Agent, type ApprovedFolder, type FolderLook, type FolderUsers, type Role, type WorkspaceView } from "../../contracts";
import { runs } from "../../shared/session-end";
import { shownPath } from "../../shared/transfer";

// As the service: after this a look is too old for the second step.
export const lookHolds = 600_000;
// A look counts only for the path that stands in the field, so an old one never reads as the answer.
export const freshLook = <T extends { given: string; at: number }>(look: T | null | undefined, typed: string, now: number): T | null =>
  look && typed && look.given === shownPath(typed) && now - look.at <= lookHolds ? look : null;
export const lookFor = (view: WorkspaceView, typed: string): FolderLook | null => freshLook(view.folderLook, typed, view.now);
// Such a folder goes along when a folder around it is sent, so it does not stay closed. As isGit() of the service.
export const isGit = (path: string) => loose(path.split(/[\\/]/).at(-1)!) === ".git";

// Those that the service takes by name: chats that joined on this computer, with a running session.
export const canBeNamed = (view: WorkspaceView, agent: Agent) => agent.kind === "client" && !!agent.session && runs(agent.session.expires, view.now);
export const mostChats = 16;

export const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
export function usersText(users: FolderUsers, nameOf: (id: string) => string) {
  if (users.kind === "every") return "Every chat of this computer with a working session";
  return list([...users.roles.length ? [`${users.roles.length > 1 ? "the roles" : "the role"} ${list(users.roles)}`] : [], ...users.agents.map(nameOf)])
    .replace(/^the/, "The");
}
export const sameUsers = (one: FolderUsers, other: FolderUsers) => {
  const plain = (users: FolderUsers) => JSON.stringify(users.kind === "every" ? [] : [users.roles.toSorted(), users.agents.toSorted()]);
  return plain(one) === plain(other);
};

// Names that a disk can take for one, as `loose` in src/dashboard/transfer/places.ts.
const loose = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");
const parts = (path: string) => path.split(path.startsWith("/") ? "/" : /[\\/]/).filter(Boolean).map(loose);
const isIn = (path: string, folder: string) => { const inner = parts(path); return parts(folder).every((part, at) => part === inner[at]); };

type Chat = { session: string | null; role: Role };
export type RoleOf = (session: string) => Role | null;
export const roleIn = (view: WorkspaceView): RoleOf => session => view.agents.find(agent => agent.id === session)?.role ?? null;
const lends = (users: FolderUsers, { session, role }: Chat) =>
  users.kind === "every" || users.roles.includes(role) || session !== null && users.agents.includes(session);
// Every chat that the entries can tell apart: one without a name for each role, and each named one.
// A named chat whose role is not known counts with every role.
const chatsOf = (all: FolderUsers[], roleOf: RoleOf): Chat[] => [...roles.map(role => ({ session: null, role })),
  ...[...new Set(all.flatMap(users => users.kind === "named" ? users.agents : []))].flatMap(session => {
    const known = roleOf(session);
    return (known ? [known] : roles).map(role => ({ session, role }));
  })];
// Whether somebody may send by the first who may not by the second.
export const someoneOnly = (one: FolderUsers, other: FolderUsers, roleOf: RoleOf) =>
  chatsOf([one, other], roleOf).some(chat => lends(one, chat) && !lends(other, chat));

// The approved folders with the check off from which files can go without it once this entry is
// removed (after: null) or is for others. The rules are those of the service, and the test compares
// both: a chat sends from an entry that names it and holds the file, and the check runs while any
// entry with the check on that names it is around the file.
export function losesCheck(folders: ApprovedFolder[], entry: ApprovedFolder, after: FolderUsers | null, roleOf: RoleOf): string[] {
  if (!entry.secrets) return [];
  const others = folders.filter(item => item.id !== entry.id);
  const losers = chatsOf([entry, ...others].map(item => item.users), roleOf).filter(chat => lends(entry.users, chat) && !(after && lends(after, chat)));
  return [...new Set(others.filter(open => {
    const inner = isIn(open.path, entry.path) ? open.path : isIn(entry.path, open.path) ? entry.path : null;
    return !open.secrets && inner !== null && losers.some(chat => lends(open.users, chat) &&
      !others.some(item => item.secrets && lends(item.users, chat) && isIn(inner, item.path)));
  }).map(item => item.path))];
}
