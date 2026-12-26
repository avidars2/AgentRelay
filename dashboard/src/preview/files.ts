// Approved folders and transfer questions of the simulated workspace. The words are those of
// src/dashboard/transfer/desk.ts and src/dashboard/actions/transfers.ts. Nothing is sent.
import type { ApprovedFolder, Capability, FolderUsers, IntentBody, WorkspaceView } from "../contracts";
import { askLimits, transferRefusals } from "../shared/transfer";
import { recordAuthority } from "./people";
import { clearLines } from "./transfers";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;
const off: Capability = { available: false, reason: "Sending files is not connected to this workspace service." };
export const noFiles = { folder_look: off, folder_add: off, folder_users: off, folder_secrets: off, folder_remove: off, transfer_allow: off, transfer_refuse: off, transfer_cancel: off, record_clear: off };
// The preview has no received folder and no limit of transfers.
const noReceiving: Capability = { available: false, reason: "Receiving files is not connected to this workspace service." };
export const notReceiving = { receive_from: noReceiving, received_look: noReceiving, received_choose: noReceiving, received_check: noReceiving, received_reserve: noReceiving,
  received_name: noReceiving, received_delete: noReceiving, folder_check: noReceiving, transfer_limit: noReceiving };

const minute = 60_000;
export const filesAt = (now: number): Required<Pick<WorkspaceView, "approvedFolders" | "folderLook" | "transferQuestions">> => ({
  approvedFolders: [{ id: "folder-game", version: 1, path: "/work/example-game", users: { kind: "named", roles: ["builder"], agents: [] }, secrets: true,
    state: "works", lookedAt: now - 9 * minute, addedAt: now - 300 * minute, changedAt: now - 300 * minute, usedAt: null },
  // The check is off for the outer one, so only the inner one keeps it on for its files.
  { id: "folder-art", version: 3, path: "/work/art", users: { kind: "every" }, secrets: false,
    state: "works", lookedAt: now - 40 * minute, addedAt: now - 9_000 * minute, changedAt: now - 2_900 * minute, usedAt: now - 40 * minute },
  { id: "folder-art-source", version: 1, path: "/work/art/source", users: { kind: "named", roles: ["builder", "reviewer"], agents: [] }, secrets: true,
    state: "works", lookedAt: now - 40 * minute, addedAt: now - 2_800 * minute, changedAt: now - 2_800 * minute, usedAt: null },
  { id: "folder-maps", version: 1, path: "/work/old-maps", users: { kind: "named", roles: ["builder"], agents: [] }, secrets: true,
    state: "moved", lookedAt: now - 9 * minute, addedAt: now - 20_000 * minute, changedAt: now - 20_000 * minute, usedAt: now - 12_000 * minute },
  { id: "folder-notes", version: 1, path: "/work/usb-notes", users: { kind: "named", roles: [], agents: ["iris"] }, secrets: true,
    state: "away", lookedAt: now - 9 * minute, addedAt: now - 400 * minute, changedAt: now - 400 * minute, usedAt: null }],
  folderLook: { id: "look-website", given: "/work/website", path: "/work/website", files: 212, bytes: 48_300_000, whole: true, closed: ["deploy/.ssh"], moreClosed: 0, at: now - 2 * minute },
  transferQuestions: [{ id: "question-river", version: 1, state: "asked", kind: "file",
    places: [{ path: "/work/game-art/river.png", given: null, outside: "place", bytes: 2_400_000, modifiedAt: now - 70 * minute }], more: 0, outside: 1, tierA: false,
    files: 1, bytes: 2_400_000, modifiedAt: now - 70 * minute, leftOut: 0, from: "sable", role: "builder", to: "heron", machine: "mobile",
    reason: "Heron needs the river picture for the map.", add: { path: "/work/game-art", files: 38 }, noAdd: null, askedAt: now - 4 * minute, ends: now + askLimits.waits - 4 * minute },
  // One of three files is outside.
  { id: "question-notes", version: 1, state: "asked", kind: "files",
    places: [{ path: "/work/notes/canyon-sizes.csv", given: "/work/example-game/sizes.csv", outside: "place", bytes: 18_400, modifiedAt: now - 1_500 * minute },
      { path: "/work/example-game/maps/canyon.map", given: null, outside: null, bytes: 6_200_000, modifiedAt: now - 35 * minute },
      { path: "/work/example-game/maps/canyon-low.map", given: null, outside: null, bytes: 1_100_000, modifiedAt: now - 35 * minute }], more: 0, outside: 1, tierA: false,
    files: 3, bytes: 7_318_400, modifiedAt: now - 35 * minute, leftOut: 0, from: "sable", role: "builder", to: "flint", machine: "mobile",
    reason: null, add: { path: "/work/notes", files: 7 }, noAdd: null, askedAt: now - 2 * minute, ends: now + askLimits.waits - 2 * minute },
  // In an approved folder. Tier A asks all the same.
  { id: "question-maps", version: 1, state: "asked", kind: "folder",
    places: [{ path: "/work/example-game/maps", given: null, outside: null, bytes: 48_300_000, modifiedAt: now - 35 * minute }], more: 0, outside: 0, tierA: true,
    files: 26, bytes: 48_300_000, modifiedAt: now - 35 * minute, leftOut: 1, from: "sable", role: "builder", to: "heron", machine: "mobile",
    reason: "These are the maps for the review.", add: null, noAdd: "tier", askedAt: now - minute, ends: now + askLimits.waits - minute },
  { id: "question-plan", version: 2, state: "allowed", kind: "file",
    places: [{ path: "/work/plans/canyon.md", given: null, outside: "place", bytes: 9_300, modifiedAt: now - 200 * minute }], more: 0, outside: 1, tierA: false,
    files: 1, bytes: 9_300, modifiedAt: now - 200 * minute, leftOut: 0, from: "iris", role: "orchestrator", to: "flint", machine: "mobile",
    reason: "Flint builds from this plan.", add: { path: "/work/plans", files: 4 }, noAdd: null, askedAt: now - 8 * minute, ends: now + askLimits.holds - 3 * minute }]
});

function files({ view }: State) {
  const { approvedFolders, transferQuestions } = view;
  need(approvedFolders && transferQuestions, "unavailable", "Sending files is not connected to this workspace service.");
  return { approvedFolders, transferQuestions };
}
function entry(state: State, id: string, version: number | null) {
  const found = files(state).approvedFolders.find(item => item.id === id);
  need(found, "unknown_target", "This folder is not in the list of approved folders any more.");
  need(version === null || found.version === version, "stale", "This approved folder changed after you opened it. Look at it and decide again.");
  return found;
}
const roomFor = (all: ApprovedFolder[]) => need(new TextEncoder().encode(JSON.stringify(all)).length <= askLimits.folderBytes, "capacity", "The list of approved folders is full. Remove one first.");
function add(state: State, path: string, users: FolderUsers) {
  const { approvedFolders } = files(state), { now } = state.view;
  const same = JSON.stringify(users);
  need(!approvedFolders.some(item => item.path === path && JSON.stringify(item.users) === same), "conflict", "This folder is in the list for the same users already.");
  const made: ApprovedFolder = { id: `folder-${state.sequence}`, version: 1, path, users, secrets: true, state: "works", lookedAt: now, addedAt: now, changedAt: now, usedAt: null };
  roomFor([...approvedFolders, made]);
  approvedFolders.push(made);
  state.view.folderLook = null;
}
const who = (users: FolderUsers) => users.kind === "every" ? "every chat of this computer with a working session" : [
  ...users.roles.map(role => `the role ${role}`), ...users.agents.length ? [`${users.agents.length} named ${users.agents.length === 1 ? "chat" : "chats"}`] : []].join(", ");
function usersFit({ view }: State, users: FolderUsers) {
  need(users.kind === "every" || users.roles.length + users.agents.length > 0, "invalid", "Choose who may send from this folder.");
  need(users.kind === "every" || users.agents.every(id => view.agents.some(agent => agent.id === id && agent.kind === "client" && (agent.session?.expires ?? 0) > view.now)),
    "unknown_target", "Choose only chats that joined on this computer and have a running working session.");
}

export function lookAtFolder(state: State, { path }: Body<"folder_look">) {
  files(state);
  need(path.startsWith("/"), "unavailable", transferRefusals.path);
  // The disk of this workspace has one folder at its top.
  need(path.startsWith("/work/"), "unavailable", transferRefusals.missing);
  state.view.folderLook = { id: `look-${state.sequence}`, given: path, path, files: 12, bytes: 340_000, whole: true, closed: [], moreClosed: 0, at: state.view.now };
  return recordAuthority(state, "folder_look", "Looked at the folder. Nothing was approved.", null);
}
export function addFolder(state: State, { lookId, path, users }: Body<"folder_add">) {
  const { folderLook } = state.view;
  need(folderLook?.id === lookId && state.view.now - folderLook.at <= 600_000, "stale", "This look at the folder is too old. Look at the folder again.");
  need(folderLook.path === path, "stale", "This path leads to another place than the one that you saw. Look at it again.");
  usersFit(state, users);
  add(state, path, users);
  return recordAuthority(state, "folder_add", `Added an approved folder for ${who(users)}. Its secret check is on.`, null);
}
export function setFolderUsers(state: State, { folderId, folderVersion, users }: Body<"folder_users">) {
  const found = entry(state, folderId, folderVersion);
  usersFit(state, users);
  roomFor(files(state).approvedFolders.map(item => item === found ? { ...item, users } : item));
  Object.assign(found, { users, version: found.version + 1, changedAt: state.view.now });
  return recordAuthority(state, "folder_users", `An approved folder is for ${who(users)} now.`, null);
}
export function setFolderSecrets(state: State, { folderId, folderVersion, enabled }: Body<"folder_secrets">) {
  const found = entry(state, folderId, enabled ? null : folderVersion);
  Object.assign(found, { secrets: enabled, version: found.version + 1, changedAt: state.view.now });
  return recordAuthority(state, "folder_secrets", enabled ? "The secret check of an approved folder is on."
    : "The secret check of an approved folder is off. Places that are closed to AgentRelay stay closed.", null);
}
export function removeFolder(state: State, { folderId }: Body<"folder_remove">) {
  const found = entry(state, folderId, null);
  state.view.approvedFolders = files(state).approvedFolders.filter(item => item !== found);
  return recordAuthority(state, "folder_remove", "Removed an approved folder. What has not started from it ends.", null);
}

function question(state: State, id: string) {
  const found = files(state).transferQuestions.find(item => item.id === id);
  need(found, "unknown_target", "This question is not waiting any more.");
  return found;
}
export function allowTransfer(state: State, { questionId, questionVersion, add: folder }: Body<"transfer_allow">) {
  const found = question(state, questionId);
  need(found.state === "asked", "unknown_target", "This question is not waiting any more.");
  need(found.version === questionVersion, "stale", "This question changed after you opened it. Look at it and decide again.");
  need(!state.view.frozen, "frozen", "Everything is frozen. Resume before you allow a transfer.");
  need(folder === null || found.add?.path === folder, "stale", "This path leads to another place than the one that you saw. Look at it again.");
  // As in the service: an entry that is there already with its check on is enough.
  const users: FolderUsers = { kind: "named", roles: [found.role], agents: [] };
  if (folder !== null && !files(state).approvedFolders.some(item => item.path === folder && item.secrets && JSON.stringify(item.users) === JSON.stringify(users))) add(state, folder, users);
  Object.assign(found, { state: "allowed", version: found.version + 1, ends: state.view.now + askLimits.holds });
  const once = "Allowed this transfer once. The yes ends after 10 minutes if nothing started.";
  return recordAuthority(state, "transfer_allow", folder === null ? once : `${once} The folder is approved for the role ${found.role}, with its secret check on.`, null);
}
export function refuseTransfer(state: State, { questionId, silence }: Body<"transfer_refuse">) {
  const found = question(state, questionId);
  state.view.transferQuestions = files(state).transferQuestions.filter(item => item !== found &&
    // A yes that he gave to another transfer of this chat stands.
    !(silence && item.from === found.from && item.state === "asked"));
  return recordAuthority(state, "transfer_refuse", silence ? "Refused this transfer, and all questions about files from this chat in this working session."
    : "Refused this transfer.", null);
}
export function clearRecord(state: State) {
  files(state);
  const lines = clearLines(state);
  return recordAuthority(state, "record_clear", `Cleared the record of transfers, ${lines} ${lines === 1 ? "line" : "lines"}. What waits or runs stays in it, and no limit starts again.`, null);
}
