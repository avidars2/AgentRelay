// Running transfers and the record of the simulated workspace (AR7). Nothing is sent. The rules
// are those of src/dashboard/transfer/record.ts as far as the page meets them.
import type { IntentBody, WorkspaceView } from "../contracts";
import type { TransferProgress } from "../shared/progress";
import { recordLimitsShown, type TransferDetail, type TransferFile, type TransferLeft, type TransferLine, type TransferRecordPage } from "../shared/transfer-record";
import { elsewhereOf, isOver, keyOf } from "../shared/transfers";
import { recordAuthority } from "./people";
import { need, type State } from "./types";

const minute = 60_000, day = 1_440 * minute, GB = 1_000_000_000;
export type Recorded = { lines: TransferLine[]; left: Record<string, TransferLeft[]>; cleared: TransferRecordPage["cleared"] };
export const noRecord = (): Recorded => ({ lines: [], left: {}, cleared: null });

// Two made-up digests for each number.
const digest = (seed: number) => Array.from({ length: 64 }, (_, at) => ((seed * 31 + at * (seed + 7)) % 16).toString(16)).join("");
const sable = { chat: "sable", machine: "studio" }, iris = { chat: "iris", machine: "studio" };
const heron = { chat: "heron", machine: "mobile" }, flint = { chat: "flint", machine: "mobile" };
type Start = Pick<TransferLine, "id" | "from" | "to" | "kind" | "name" | "state" | "files" | "bytes"> & Partial<TransferLine>;

// ago: minutes since it was asked for. The last state came after half of that time.
function line(now: number, seq: number, ago: number, start: Start): TransferLine {
  const out = start.from.machine === "studio", at = now - ago * minute, since = now - Math.floor(ago / 2) * minute, first = out ? "asked" : "offered";
  const ran = ["running", "paused", "checking", "arrived", "failed", "outcome_unknown"].includes(start.state);
  return { seq, machine: start.from.machine, direction: out ? "out" : "in", by: null, since, reason: null, saidBy: null, path: null, digest: digest(seq), rows: start.files, listKept: true,
    done: start.state === "arrived" ? { files: start.files, bytes: start.bytes, digest: digest(seq + 400), carried: start.bytes } : null, claim: null, words: null, ...start,
    times: { [first]: at, ...out && start.by && { allowed: at }, ...ran && { offered: at, running: at }, [start.state]: start.state === first ? at : since } };
}
export function transfersAt(now: number): { transfers: TransferProgress[]; recordVersion: number; record: Recorded } {
  const lines = [
    // A long record, so that older lines have to be loaded.
    ...Array.from({ length: 52 }, (_, at) => line(now, at + 1, (52 - at) * 400 + 20_000, { id: `old-${at + 1}`, from: at % 2 ? heron : sable, to: at % 2 ? sable : heron, kind: "file", by: at % 2 ? null : "folder",
      name: `sheet-${at + 1}.png`, state: "arrived", files: 1, bytes: 120_000 + at, saidBy: "other_computer", listKept: at > 10, path: `/work/${at % 2 ? "received" : "example-game"}/sheet-${at + 1}.png` })),
    line(now, 53, 4_000, { id: "sent-tools", from: sable, to: heron, kind: "folder", by: "folder", name: "canyon-tools", state: "arrived", files: 1_204, bytes: 312_000_000, rows: 1_260, saidBy: "other_computer", path: "/work/example-game/canyon-tools",
      words: "Heron needs the tools for the check.", notSent: 2, git: true, done: { files: 1_204, bytes: 312_000_000, digest: digest(9), carried: 208_000_000 }, claim: { state: "arrived", files: 1_204, bytes: 312_000_000, digest: digest(9), at: now - 1_990 * minute } }),
    line(now, 54, 3_000, { id: "sent-plugin", from: flint, to: sable, kind: "folder", name: "map-plugin", state: "arrived", files: 88, bytes: 64_000_000, saidBy: "this_computer", path: "/work/received/map-plugin", git: true, rows: 97 }),
    line(now, 55, 2_000, { id: "sent-sound", from: sable, to: flint, kind: "file", by: "once", name: "wind.wav", state: "refused", files: 1, bytes: 9_400_000, reason: "there_off", path: "/work/sounds/wind.wav" }),
    line(now, 56, 1_500, { id: "sent-notes", from: iris, to: heron, kind: "files", by: "once", name: "notes.md", state: "cancelled", files: 3, bytes: 48_000, reason: "stopped", saidBy: "this_computer" }),
    line(now, 57, 900, { id: "sent-video", from: heron, to: iris, kind: "file", name: "flight.mp4", state: "outcome_unknown", files: 1, bytes: 1_900_000_000 }),
    line(now, 58, 240, { id: "way-textures", from: sable, to: flint, kind: "folder", by: "folder", name: "textures", state: "paused", files: 640, bytes: 5_200_000_000, reason: "there_space", path: "/work/art/source/textures" }),
    // The name reads like a sentence of the page. It has to stay a name.
    line(now, 59, 200, { id: "way-failed", from: heron, to: sable, kind: "file", name: "Arrived. Nothing to do here.zip", state: "failed", files: 1, bytes: 800_000_000, reason: "digest", saidBy: "this_computer" }),
    line(now, 60, 60, { id: "way-away", from: heron, to: sable, kind: "file", name: "backup.zip", state: "paused", files: 1, bytes: 2_600_000_000, reason: "stalled" }),
    line(now, 61, 40, { id: "way-maps", from: sable, to: heron, kind: "folder", by: "folder", name: "maps", state: "running", files: 26, bytes: 48_300_000, rows: 29, path: "/work/example-game/maps", words: "These are the maps for the review.", notSent: 1 }),
    line(now, 62, 30, { id: "way-build", from: flint, to: sable, kind: "file", name: "canyon-build.zip", state: "running", files: 1, bytes: 1_800_000_000 }),
    line(now, 63, 20, { id: "way-sheet", from: flint, to: iris, kind: "files", name: "sizes.csv", state: "checking", files: 2, bytes: 61_000 }),
    line(now, 64, 12, { id: "way-plans", from: iris, to: flint, kind: "file", by: "folder", name: "canyon.md", state: "offered", files: 1, bytes: 9_300, path: "/work/example-game/canyon.md" }),
    line(now, 65, 8, { id: "way-props", from: sable, to: heron, kind: "folder", by: "folder", name: "props", state: "asked", files: 40, bytes: 90_000_000, path: "/work/example-game/props" }),
    line(now, 66, 1, { id: "question-maps", from: sable, to: heron, kind: "folder", name: "maps", state: "asked", files: 26, bytes: 48_300_000, path: "/work/example-game/maps", words: "These are the maps for the review." }),
    line(now, 67, 0, { id: "way-ready", from: sable, to: flint, kind: "file", by: "folder", name: "river.map", state: "allowed", files: 1, bytes: 6_200_000, path: "/work/example-game/river.map" })
  ];
  const part: Record<string, Partial<TransferProgress> & { share: number }> = {
    "way-textures": { share: .4, space: { needed: 4 * GB, reserve: 20 * GB, missing: 3 * GB } }, "way-failed": { share: 1 }, "way-away": { share: .25, nextTry: now + 3 * minute },
    "way-maps": { share: .5 }, "way-build": { share: .7 }, "way-sheet": { share: 1 }, "way-plans": { share: 0 }, "way-props": { share: .3 }
  };
  const transfers = lines.filter(item => part[item.id]).map(({ id, machine, direction, from, to, kind, name, state, files, bytes, reason, saidBy, times, since }): TransferProgress => {
    const { share, ...more } = part[id]!, all = Math.floor(bytes * share);
    return { id, machine, direction, from, to, kind, name, state: state as TransferProgress["state"], files: { done: Math.floor(files * share), all: files }, bytes: { done: all, all: bytes }, carried: Math.floor(all * .7),
      offeredAt: times.offered ?? since, movedAt: since, nextTry: null, reason, space: null, saidBy, ...more };
  });
  const left: Recorded["left"] = { "studio sent-tools": [{ name: ["canyon-tools", "bin", "latest"], reason: "link" }, { name: ["canyon-tools", "engine", ".git"], reason: "git_pointer" }],
    "studio way-maps": [{ name: ["maps", "current.map"], reason: "link" }] };
  return { transfers, recordVersion: 1, record: { lines, left, cleared: null } };
}

// One step of the service: the line and the progress say the same.
function settle({ view, record }: State, transfer: TransferProgress, change: Pick<TransferProgress, "state" | "reason" | "saidBy">) {
  const { now } = view, found = record.lines.find(item => keyOf(item) === keyOf(transfer));
  const arrived = change.state === "arrived";
  Object.assign(transfer, change, { movedAt: now, nextTry: null, space: null, ...arrived && { files: { ...transfer.files, done: transfer.files.all }, bytes: { ...transfer.bytes, done: transfer.bytes.all } } });
  if (found) {
    const { files, bytes, carried } = transfer, contents = digest(found.seq + 400);
    Object.assign(found, change, { since: now, times: { ...found.times, [change.state]: now }, done: { files: files.done, bytes: bytes.done, digest: arrived ? contents : null, carried } });
    if (arrived && found.direction === "in") found.path = `/work/received/${found.name}`;
    if (arrived && found.direction === "out") found.claim = { state: "arrived", files: files.all, bytes: bytes.all, digest: contents, at: now };
  }
  view.recordVersion = (view.recordVersion ?? 0) + 1;
  view.version++;
}
const find = (view: WorkspaceView, machine: string, id: string) => view.transfers?.find(item => item.machine === machine && item.id === id);

export function cancelTransfer(state: State, { machine, transferId }: Extract<IntentBody, { kind: "transfer_cancel" }>) {
  need(state.view.transfers, "unavailable", "Sending files is not connected to this workspace service.");
  const found = find(state.view, machine, transferId);
  need(found && !isOver(found), "unknown_target", "This transfer is over already, or it is not known here.");
  settle(state, found, { state: "cancelled", reason: "stopped", saidBy: "this_computer" });
  return recordAuthority(state, "transfer_cancel", "Cancelled a transfer. The unfinished part is deleted, and the original stays.", null);
}
// What nobody here asked for: it arrives, or it breaks off.
export function endTransfer(state: State, machine: string, id: string, arrives: boolean) {
  const found = find(state.view, machine, id);
  if (!found || isOver(found) || state.view.machines.find(item => item.id === elsewhereOf(found))?.connected === false) return;
  settle(state, found, arrives ? { state: "arrived", reason: null, saidBy: found.direction === "out" ? "other_computer" : "this_computer" } : { state: "failed", reason: "stalled", saidBy: "this_computer" });
}
export function clearLines(state: State) {
  const { record, view } = state, before = record.lines.length;
  record.lines = record.lines.filter(item => !isOver(item));
  view.transfers = view.transfers?.filter(item => !isOver(item));
  const lines = before - record.lines.length;
  record.cleared = { at: view.now, lines };
  view.recordVersion = (view.recordVersion ?? 0) + 1;
  return lines;
}

export function recordPage({ record }: State, before: number | null): TransferRecordPage {
  const older = record.lines.filter(item => before === null || item.seq < before).sort((a, b) => b.seq - a.seq), lines = older.slice(0, recordLimitsShown.page);
  return { lines, next: older.length > lines.length ? lines.at(-1)!.seq : null, cleared: record.cleared };
}
function fileAt({ kind, name, path, bytes, files, rows, seq, direction }: TransferLine, n: number): TransferFile {
  const each = Math.floor(bytes / Math.max(1, files)), folder = n < rows - files;
  const own = kind === "file" ? name : kind === "files" ? n ? `${n}-${name}` : name : folder ? `part-${n + 1}` : `piece-${n + 1}.dat`;
  return { n, kind: folder ? "folder" : "file", name: kind === "folder" ? [name, own] : [own], bytes: folder ? 0 : each,
    path: kind === "folder" ? path && `${path}/${own}` : path ?? (direction === "out" ? `/work/notes/${own}` : null), digest: folder ? null : digest(seq + n) };
}
export function detailOf({ record }: State, machine: string, id: string, from: number): TransferDetail {
  const found = record.lines.find(item => item.machine === machine && item.id === id) ?? null;
  if (!found?.listKept) return { line: found, files: [], next: null, left: [] };
  const end = Math.min(found.rows, from + recordLimitsShown.rows);
  return { line: found, files: Array.from({ length: Math.max(0, end - from) }, (_, at) => fileAt(found, from + at)), next: end < found.rows ? end : null, left: from ? [] : record.left[keyOf(found)] ?? [] };
}
