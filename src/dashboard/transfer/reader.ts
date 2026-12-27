// The side of the service for work on files of the operator. It opens nothing itself: each
// job has a child process of its own, which is ended when a step takes too long, when the
// job is stopped and when it is over.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { TransferAsk, TransferRefusal, TransferRefusalCode } from "../../../dashboard/src/shared/transfer.js";
import type { Answer, Ask } from "./child.js";
import { refusal, type DecidedFile, type Listed, type Seen, type SentFile, type Survey } from "./contract.js";
import type { Piece } from "./disk.js";
import type { ReceivedAnswer, ReceivedAsk } from "./received-child.js";
import { badPath, isClosed, type Places } from "./places.js";

// On since a run of tests/ar7-windows-check.ts on a real Windows computer, which docs/ar7/checks.md
// records with the line that it skipped. Off, nothing can be sent or received on Windows.
export const passedOnWindows = true;

// The longest time for one step, in milliseconds. read and check: for one piece.
export const stepLimits = { start: 10_000, look: 10_000, list: 10_000, open: 10_000, read: 10_000, check: 10_000 };
// How many children there are at once, and how many jobs wait for one. More are refused.
// Reading has places of its own, so a long transfer does not keep a look waiting. Making the folders of a
// transfer has one: it waits for no other computer, so it always comes to its end, and two at once would
// only share the disk.
export const childLimits = { atOnce: 4, waiting: 16 };
function createLane({ atOnce, waiting } = childLimits) {
  const queue: (() => void)[] = [];
  let busy = 0;
  return async <T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T | TransferRefusal> => {
    if (busy >= atOnce) {
      if (queue.length >= waiting) return refusal("busy");
      // Whoever ends hands its place on, so nobody comes in between.
      const turn = await new Promise<boolean>(done => {
        const mine = () => { signal?.removeEventListener("abort", stop); done(true); };
        const stop = () => { queue.splice(queue.indexOf(mine), 1); done(false); };
        queue.push(mine);
        signal?.addEventListener("abort", stop, { once: true });
      });
      if (!turn) return refusal("stopped");
    } else busy++;
    try { return await work(); } finally {
      const next = queue.shift();
      if (next) next(); else busy--;
    }
  };
}
export type ReaderOptions = {
  places: Places;
  limits?: Partial<typeof stepLimits>;
  // Only for tests and for the check on Windows.
  onWindows?: boolean; program?: URL; mount?: string;
  // The only folder that the child may write in. Absent: it writes nowhere.
  writes?: string;
};
export type Sent = { ok: true; files: SentFile[] };
export type Step = <T extends Answer | ReceivedAnswer>(ask: Ask | ReceivedAsk, limit: number, late: TransferRefusalCode) => Promise<T | TransferRefusal>;

// The tops of the drives that macOS calls local. The list of the system does not wait for
// a server that is gone, and no drive is touched to make it.
export const localMounts = (list: string) => list.split("\n").flatMap(line => {
  const [, top, marks] = /^.*? on (\/.*) \(([^()]*)\)$/.exec(line) ?? [];
  return top && marks!.split(", ").includes("local") ? [top] : [];
});
// With these marks the file functions of Node only read, and no program, thread or foreign code
// starts. node:sqlite would write all the same, so it does not exist there. A network is not
// blocked by Node. What keeps it out is that nothing the child loads uses one.
export const childMarks = ["--permission", "--allow-fs-read=*", "--no-experimental-sqlite", "--disallow-code-generation-from-strings"];
// For the received folder, which may not be there yet. A * in the path would open more than this folder.
export function writeMarks(folder: string, system: Places["system"]) {
  if (folder.includes("*") || badPath(folder, system)) throw new Error("No folder to write in");
  return [folder, folder + (system === "win32" ? "\\" : "/") + "*"].map(path => `--allow-fs-write=${path}`);
}
// None of them outlives the service.
const running = new Set<ChildProcess>();
process.on("exit", () => { for (const child of running) child.kill("SIGKILL"); });
const mounts = (program: string) => new Promise<string[]>(done => {
  execFile(program, { timeout: 5_000, env: {}, maxBuffer: 4_194_304 }, (error, list) => done(error ? [] : localMounts(list)));
});

export function createReader({ places, limits, onWindows = passedOnWindows, program = new URL("./child-main.js", import.meta.url), mount = "/sbin/mount", writes }: ReaderOptions) {
  const most = { ...stepLimits, ...limits }, { system } = places, looking = createLane(), reading = createLane(), making = createLane({ atOnce: 1, waiting: 16 });

  // The children of this reader, each with the moment at which it is gone. After close() there are no new ones.
  const mine = new Map<ChildProcess, Promise<void>>();
  let closed = false;
  const off = system === "win32" && !onWindows ? refusal("unchecked") : null;
  async function job<T extends { ok: true }>(signal: AbortSignal | undefined, work: (step: Step) => Promise<T | TransferRefusal>, lane = looking): Promise<T | TransferRefusal> {
    if (off) return off;
    if (signal?.aborted) return refusal("stopped");
    return lane(signal, () => child(signal, work));
  }
  async function child<T extends { ok: true }>(signal: AbortSignal | undefined, work: (step: Step) => Promise<T | TransferRefusal>): Promise<T | TransferRefusal> {
    if (closed || signal?.aborted) return refusal("stopped");
    // It gets no environment, so no settings of Node reach it.
    const child = spawn(process.execPath, [...childMarks, ...writes === undefined ? [] : writeMarks(writes, system), fileURLToPath(program)], {
      stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced", windowsHide: true, cwd: dirname(process.execPath),
      env: system === "win32" ? { SystemRoot: process.env.SystemRoot } : {}
    });
    const end = () => { child.kill("SIGKILL"); };
    running.add(child);
    let gone = () => {};
    mine.set(child, new Promise(done => { gone = () => { running.delete(child); mine.delete(child); done(); }; }));
    // How the child ended, and the step that waits for it. A step never waits on a promise that lives as long
    // as the job: that would keep each piece of a file in memory until the end.
    let ended: TransferRefusal | null = null, waits: ((said: TransferRefusal) => void) | null = null;
    const over = (said: TransferRefusal) => { ended ??= said; waits?.(ended); };
    let stop = () => {};
    const stopped = new Promise<TransferRefusal>(done => { stop = () => { end(); over(refusal("stopped")); done(refusal("stopped")); }; });
    signal?.addEventListener("abort", stop, { once: true });
    child.once("error", () => { if (child.pid === undefined) gone(); over(refusal("failed")); });
    child.once("exit", () => { gone(); over(refusal(closed || signal?.aborted ? "stopped" : "failed")); });
    const step: Step = <T extends Answer | ReceivedAnswer>(ask: Ask | ReceivedAsk, limit: number, late: TransferRefusalCode) => new Promise<T | TransferRefusal>(done => {
      if (ended) return done(ended);
      const settle = (said: T | TransferRefusal) => { clearTimeout(timer); child.off("message", settle); waits = null; done(said); };
      const timer = setTimeout(() => settle(refusal(late)), limit);
      waits = settle;
      child.once("message", settle);
      child.send(ask, error => { if (error) end(); });
    });
    try {
      const rules = { places, mounts: system === "darwin" ? await mounts(mount) : [] };
      const ready = await step<{ ok: true }>({ do: "start", rules }, most.start, "slow");
      return ready.ok ? await Promise.race([work(step), stopped]) : ready;
    } finally {
      signal?.removeEventListener("abort", stop);
      end();
    }
  }
  // Before a child is even started: what is closed by its name alone. The child judges the rest, because
  // a link can lead to the home, and only the disk tells that.
  const early = (path: string, sent: string | null = null) => badPath(path, system) ? refusal("path") : isClosed(path, { ...places, homes: [], closed: [] }, sent) ? refusal("closed") : null;

  return {
    // For the stop of the service. It ends every child, also one that the system holds in the middle of its work, and is done when they are
    // gone. So no child of this service changes anything after the next one started.
    async close(): Promise<void> {
      closed = true;
      const all = [...mine];
      for (const [child] of all) child.kill("SIGKILL");
      await Promise.all(all.map(([, gone]) => gone));
    },
    // For received.ts, whose child is another program. long: it takes one of the places for reading, or the one for folders.
    job: <T extends { ok: true }>(signal: AbortSignal | undefined, work: (step: Step) => Promise<T | TransferRefusal>, long: boolean | "folders" = false) => job(signal, work, long === "folders" ? making : long ? reading : looking),
    // Whether anything can be sent from here. For the start of the service.
    available: (signal?: AbortSignal) => job<{ ok: true }>(signal, async () => ({ ok: true })),
    // Where the named places really are. It opens no file and lists no folder.
    // approved: the folders that a link in one of them may not lead out of.
    async look(ask: TransferAsk, signal?: AbortSignal, approved: readonly string[] = []): Promise<{ ok: true; seen: Seen[] } | TransferRefusal> {
      if (off) return off;
      const paths = ask.kind === "files" ? ask.paths : [ask.path], wanted = ask.kind === "folder" ? "folder" : "file";
      const more = (at: number) => ask.kind === "files" ? { at } : {};
      for (const [at, path] of paths.entries()) {
        const no = early(path);
        if (no) return { ...no, ...more(at) };
      }
      return job(signal, async step => {
        const seen: Seen[] = [];
        for (const [at, path] of paths.entries()) {
          const found = await step<Seen>({ do: "see", path, approved }, most.look, "slow");
          if (!found.ok) return { ...found, ...more(at) };
          if (found.kind !== wanted) return refusal("kind", more(at));
          seen.push(found);
        }
        return { ok: true, seen };
      });
    },
    // folder: the real path that look() gave.
    list: async (folder: string, secrets: boolean, signal?: AbortSignal): Promise<Listed | TransferRefusal> =>
      off ?? early(folder) ?? job(signal, step => step<Listed>({ do: "list", folder, secrets }, most.list, "slow")),
    // How much a folder holds and what in it stays closed, as far as it was counted in time milliseconds.
    survey: async (folder: string, time = 2_000, signal?: AbortSignal): Promise<Survey | TransferRefusal> =>
      off ?? early(folder) ?? job(signal, step => step<Survey>({ do: "survey", folder, time }, most.list, "slow")),
    // Reads decided files one after another and hands on each piece once it was checked.
    // Pieces that went out before a refusal have to be thrown away by whoever took them.
    // ended: called after the last piece of each file, before the next one is opened.
    async read(files: readonly DecidedFile[], take: (piece: Buffer, at: number) => void | Promise<void>, signal?: AbortSignal, ended?: (file: SentFile, at: number) => void | Promise<void>): Promise<Sent | TransferRefusal> {
      if (off) return off;
      for (const [at, { real, within, git }] of files.entries()) {
        const no = early(real, git ? within : null);
        if (no) return { ...no, at };
      }
      return job(signal, async step => {
        const sent: SentFile[] = [];
        for (const [at, file] of files.entries()) {
          const open = await step<{ ok: true }>({ do: "open", file }, most.open, "away");
          if (!open.ok) return { ...open, at };
          for (;;) {
            const read = await step<{ ok: true } | Piece>({ do: "fetch" }, most.read, "away");
            const got = !read.ok || "end" in read || "piece" in read ? read : await step<Piece>({ do: "hand" }, most.check, "slow");
            if (!got.ok) return { ...got, at };
            if ("end" in got) {
              sent.push(got.end);
              await ended?.(got.end, at);
              if (signal?.aborted) return refusal("stopped");
              break;
            }
            await take(got.piece, at);
            if (signal?.aborted) return refusal("stopped");
          }
        }
        return { ok: true, files: sent };
      }, reading);
    }
  };
}
export type Reader = ReturnType<typeof createReader>;
