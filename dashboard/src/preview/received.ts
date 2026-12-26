// The received folder of the simulated workspace and the switches for receiving. No disk is read or
// written. What a refusal says comes from shared/received.ts where the service has it from there.
import type { Capability, IntentBody, ReceivedView, StoppedTransfer, WorkspaceView } from "../contracts";
import { receivedLimits, receivedRefusal, receivedRefusals, stateOfRefusal, type ReceivedRefusalCode } from "../shared/received";
import { barText, receivingPath } from "../shared/receiving";
import { transferLimitBounds } from "../shared/transfer-limit";
import { recordAuthority } from "./people";
import { need, type State } from "./types";

type Body<K extends IntentBody["kind"]> = Extract<IntentBody, { kind: K }>;
const off: Capability = { available: false, reason: "Receiving files is not connected to this workspace service." };
export const noReceiving = { receive_from: off, received_look: off, received_choose: off, received_check: off, received_reserve: off, received_name: off, received_delete: off, folder_check: off, transfer_limit: off };

const minute = 60_000, GB = 1_000_000_000;
export const receivedAt = (now: number): Required<Pick<WorkspaceView, "received" | "receives" | "transferLimit">> => ({
  received: { state: "ready", path: "/work/received", problem: null, near: [], cloud: false, reserve: receivedLimits.reserve, free: 212 * GB, proposed: null,
    testedAt: now - 9 * minute, testing: false, holds: { transfers: 3, bytes: 1_240_000_000, oldest: now - 5_900 * minute, whole: true },
    unnamed: [{ id: "part-tools", machine: "mobile", name: "canyon-tools", files: 1_260, bytes: 86_000_000, at: now - 45 * minute }], strange: [], look: null },
  transferLimit: { limit: transferLimitBounds.first, most: transferLimitBounds.most, count: 37, stopped: [] },
  // reportReceives() fills in the rest from the marks.
  receives: [{ machine: "mobile", on: true, changedAt: now - 6_000 * minute, bar: null }]
});

// One row for each paired computer. A mark or trust that is gone switches it off, a lost connection does not.
export function reportReceives({ view }: State) {
  if (!view.receives) return;
  const before = view.receives;
  view.receives = view.machines.filter(machine => !machine.host && (machine.trust === "paired" || machine.trust === "changed")).map(({ id, own, trust, connected }) => {
    const old = before.find(item => item.machine === id), holds = trust === "paired" && !!own?.agreed, on = !!old?.on && holds;
    return { machine: id, on, changedAt: old?.on && !on ? view.now : old?.changedAt ?? null,
      bar: on ? null : trust !== "paired" ? "pairing" : !holds ? "not_own" : !connected ? "not_connected" : null };
  });
}

function folder({ view }: State): ReceivedView {
  need(view.received, "unavailable", off.available ? "" : off.reason);
  return view.received;
}
const refuse = (code: ReceivedRefusalCode) => need(false, "unavailable", receivedRefusals[code]);
function setProblem(received: ReceivedView, code: ReceivedRefusalCode | null, free = received.free) {
  const missing = received.reserve - (free ?? 0);
  Object.assign(received, { free, problem: code && receivedRefusal(code, code === "space" ? { needed: 0, reserve: received.reserve, missing } : {}), state: code ? stateOfRefusal(code) : "ready" });
}
// Too little space is known at once from the two numbers. Any other trouble stays until it is taken away.
function weigh(received: ReceivedView) {
  if (received.path !== null && (received.state === "ready" || received.state === "space")) setProblem(received, (received.free ?? 0) < received.reserve ? "space" : null);
}

export function receiveFrom(state: State, { machineId, enabled, path }: Body<"receive_from">) {
  const received = folder(state), { view } = state;
  const row = view.receives?.find(item => item.machine === machineId), name = view.machines.find(item => item.id === machineId)?.name ?? machineId;
  need(row, "unknown_target", "That machine is not in this workspace.");
  if (enabled) {
    need(!row.bar, "unavailable", row.bar ? barText[row.bar](name) : "");
    need(path !== null && path === receivingPath(view), "stale", "The received folder is another one now. Look at it and decide again.");
    need(received.state === "ready" || received.path === null, "unavailable", `The test of the folder failed, so receiving stays off. ${received.problem?.words ?? ""}`);
    if (received.path === null) Object.assign(received, { path, proposed: null, free: 212 * GB, holds: { transfers: 0, bytes: 0, oldest: 0, whole: true } });
    received.testedAt = view.now;
    setProblem(received, null);
    weigh(received);
  }
  Object.assign(row, { on: enabled, changedAt: view.now });
  return recordAuthority(state, "receive_from", enabled ? `This computer takes files from ${name} now.` : `This computer takes no files from ${name} any more. Finished files stay.`, null);
}

const last = (path: string) => path.split("/").at(-1)!;
export function lookAtReceived(state: State, { path }: Body<"received_look">) {
  const received = folder(state), { approvedFolders = [], now } = state.view;
  if (!path.startsWith("/")) refuse("path");
  // The disk of this workspace has one folder at its top.
  if (!path.startsWith("/work/")) refuse("missing");
  // A name with "old" is there and full, and one with "cloud" looks like it is in a cloud folder.
  const inside = (one: string, other: string) => one === other || one.startsWith(`${other}/`), used = last(path).includes("old");
  received.look = { id: `received-${state.sequence}`, given: path, path, there: used, filled: used, cloud: path.includes("cloud"),
    near: approvedFolders.some(item => inside(item.path, path) || inside(path, item.path)) ? ["approved"] : [], at: now };
  return recordAuthority(state, "received_look", "Looked at the folder. Nothing was changed.", null);
}
export function chooseReceived(state: State, { lookId, path, filled }: Body<"received_choose">) {
  const received = folder(state), { look } = received, { now } = state.view;
  need(look?.id === lookId && now - look.at <= 600_000, "stale", "This look at the folder is too old. Look at the folder again.");
  need(look.path === path, "stale", "This path leads to another place than the one that you saw. Look at it again.");
  if (look.near[0]) refuse(look.near[0]);
  if (received.unnamed.length) refuse("unnamed");
  if (look.filled && !filled) refuse("filled");
  Object.assign(received, { path, proposed: null, cloud: look.cloud, near: [], look: null, testedAt: now, strange: [], holds: { transfers: 0, bytes: 0, oldest: 0, whole: true } });
  setProblem(received, null, 212 * GB);
  weigh(received);
  return recordAuthority(state, "received_choose", "Files from your other computers arrive in another folder now. Files in the old one stay there.", null);
}
export function checkReceived(state: State) {
  const received = folder(state);
  if (received.path === null) refuse("off");
  received.testedAt = state.view.now;
  weigh(received);
  return recordAuthority(state, "received_check", received.state === "ready" ? "The test of the received folder worked." : "The received folder cannot be used now.", null);
}
export function setReserve(state: State, { bytes }: Body<"received_reserve">) {
  const received = folder(state);
  if (!Number.isSafeInteger(bytes) || bytes < receivedLimits.leastReserve) refuse("reserve");
  received.reserve = bytes;
  weigh(received);
  return recordAuthority(state, "received_reserve", `${Math.round(bytes / GB)} GB stay free on the drive of the received folder.`, null);
}
function part(state: State, id: string) {
  const received = folder(state), found = received.unnamed.find(item => item.id === id);
  if (!found) refuse("unknown");
  received.unnamed = received.unnamed.filter(item => item !== found);
  return { received, found: found! };
}
export function nameReceived(state: State, { partId }: Body<"received_name">) {
  const { received, found } = part(state, partId), { holds } = received;
  if (received.state !== "ready") refuse(received.problem?.code ?? "failed");
  if (holds) received.holds = { ...holds, transfers: holds.transfers + 1, bytes: holds.bytes + found.bytes, oldest: holds.transfers ? Math.min(holds.oldest, found.at) : found.at };
  return recordAuthority(state, "received_name", "The transfer has its final name and counts as arrived.", null);
}
export function deleteReceived(state: State, { partId }: Body<"received_delete">) {
  part(state, partId);
  return recordAuthority(state, "received_delete", "Deleted a received transfer that had no final name.", null);
}
// A folder that was away is there again in this workspace. One that moved stays moved.
export function checkFolder(state: State, { folderId }: Body<"folder_check">) {
  const found = state.view.approvedFolders?.find(item => item.id === folderId);
  need(found, "unknown_target", "This folder is not in the list of approved folders any more.");
  Object.assign(found, { state: found.state === "moved" ? "moved" : "works", lookedAt: state.view.now });
  return recordAuthority(state, "folder_check", found.state === "moved" ? "The path of an approved folder leads to another folder." : "An approved folder is there and can be used.", null);
}

// The count stays. A higher number takes those off the list that this computer stopped.
export function setTransferLimit(state: State, { limit }: Body<"transfer_limit">) {
  const now = state.view.transferLimit;
  need(now, "unavailable", off.available ? "" : off.reason);
  need(Number.isSafeInteger(limit) && limit >= 1 && limit <= now.most, "invalid", `Choose at most ${now.most.toLocaleString("en-US")} transfers.`);
  if (limit > now.limit) now.stopped = now.stopped.filter(item => item.where === "there");
  now.limit = limit;
  return recordAuthority(state, "transfer_limit", `Chats may take part in ${limit} ${limit === 1 ? "transfer" : "transfers"} in a row without you. ${now.count} ${now.count === 1 ? "is" : "are"} counted, and that stays.`, null);
}
// Chats go on until a limit stops them, here or on the other computer. For the menu of the preview.
export function reachLimit(state: State, where: StoppedTransfer["where"]) {
  const { view } = state, limit = view.transferLimit;
  if (!limit) return;
  if (where === "here") limit.count = limit.limit;
  const rows: Pick<StoppedTransfer, "from" | "to" | "kind">[] = where === "here" ? [{ from: "sable", to: "heron", kind: "folder" }, { from: "iris", to: "flint", kind: "file" }] : [{ from: "heron", to: "iris", kind: null }];
  for (const row of rows) if (!limit.stopped.some(item => item.where === where && item.from === row.from && item.to === row.to)) limit.stopped.push({ at: view.now, where, machine: "mobile", ...row });
  // As in the service, a stop is no entry of the history.
  view.version++;
}

// What can happen to the folder. For the menu of the preview.
export const folderEvents = {
  works: "Let the received folder work again", slow: "Let the received folder not answer", denied: "Lock the received folder", missing: "Unplug the drive of the received folder",
  space: "Fill the drive of the received folder", unnamed: "Leave a received transfer without its final name", fresh: "Forget the received folder"
} as const;
export type FolderEvent = keyof typeof folderEvents;
export function changeReceived(state: State, event: FolderEvent) {
  const { view } = state, { received } = view;
  if (!received) return;
  if (event === "fresh") {
    Object.assign(received, { state: "off", path: null, problem: null, near: [], cloud: false, free: null, proposed: "/work/downloads/AgentRelay", testedAt: null, holds: null, unnamed: [], strange: [], look: null });
    for (const row of view.receives ?? []) Object.assign(row, { on: false, changedAt: view.now });
  } else if (received.path === null) return;
  else if (event === "unnamed") {
    received.unnamed.push({ id: `part-${state.sequence}`, machine: "mobile", name: "river sounds", files: 14, bytes: 9_300_000, at: view.now - 12 * minute });
    received.strange = [".incoming-old"];
  } else {
    setProblem(received, event === "works" ? null : event, event === "missing" ? null : event === "space" ? 12 * GB : 212 * GB);
    received.testedAt = view.now;
  }
  recordAuthority(state, "received_check", `${folderEvents[event]}.`, null, "service");
}
