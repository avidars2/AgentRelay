// The side of the service for work on files of the operator. It opens nothing itself: each
// job has a child process of its own, which is ended when a step takes too long, when the
// job is stopped and when it is over.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { TransferAsk, TransferRefusal, TransferRefusalCode } from "../../../dashboard/src/shared/transfer.js";
import type { Answer, Ask } from "./child.js";
import { refusal, type DecidedFile, type Listed, type Seen, type SentFile, type Survey } from "./contract.js";
import type { Piece } from "./disk.js";
import { badPath, isClosed, type Places } from "./places.js";

// Turn this on in the change that brings the result of tests/ar7-windows-check.ts from a
// real Windows computer, and only then. Until then nothing can be sent from Windows.
export const passedOnWindows = false;

// The longest time for one step, in milliseconds. read: for one piece.
export const stepLimits = { start: 10_000, look: 10_000, list: 10_000, open: 10_000, read: 10_000 };
export type ReaderOptions = {
  places: Places;
  limits?: Partial<typeof stepLimits>;
  // Only for tests and for the check on Windows.
  onWindows?: boolean; program?: URL; mount?: string;
};
export type Sent = { ok: true; files: SentFile[] };
type Step = <T extends Answer>(ask: Ask, limit: number, late: TransferRefusalCode) => Promise<T | TransferRefusal>;

// The tops of the drives that macOS calls local. The list of the system does not wait for
// a server that is gone, and no drive is touched to make it.
export const localMounts = (list: string) => list.split("\n").flatMap(line => {
  const [, top, marks] = /^.*? on (\/.*) \(([^()]*)\)$/.exec(line) ?? [];
  return top && marks!.split(", ").includes("local") ? [top] : [];
});
// None of them outlives the service.
const running = new Set<ChildProcess>();
process.on("exit", () => { for (const child of running) child.kill("SIGKILL"); });
const mounts = (program: string) => new Promise<string[]>(done => {
  execFile(program, { timeout: 5_000, env: {}, maxBuffer: 4_194_304 }, (error, list) => done(error ? [] : localMounts(list)));
});

export function createReader({ places, limits, onWindows = passedOnWindows, program = new URL("./child-main.js", import.meta.url), mount = "/sbin/mount" }: ReaderOptions) {
  const most = { ...stepLimits, ...limits }, { system } = places;

  async function job<T extends { ok: true }>(signal: AbortSignal | undefined, work: (step: Step) => Promise<T | TransferRefusal>): Promise<T | TransferRefusal> {
    if (system === "win32" && !onWindows) return refusal("unchecked");
    if (signal?.aborted) return refusal("stopped");
    // Without these marks Node refuses to write, to start a program or a thread, and to load
    // foreign code there. It gets no environment, so none of its settings reach it either.
    const child = spawn(process.execPath, ["--permission", "--allow-fs-read=*", fileURLToPath(program)], {
      stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "advanced", windowsHide: true, cwd: dirname(process.execPath),
      env: system === "win32" ? { SystemRoot: process.env.SystemRoot } : {}
    });
    const end = () => { child.kill("SIGKILL"); };
    running.add(child);
    let stop = () => {};
    const stopped = new Promise<TransferRefusal>(done => { stop = () => { end(); done(refusal("stopped")); }; });
    signal?.addEventListener("abort", stop, { once: true });
    const gone = new Promise<TransferRefusal>(done => {
      child.once("error", () => { running.delete(child); done(refusal("failed")); });
      child.once("exit", () => { running.delete(child); done(refusal(signal?.aborted ? "stopped" : "failed")); });
    });
    const step: Step = async (ask, limit, late) => {
      let timer: NodeJS.Timeout | undefined;
      const answer = once(child, "message").then(([said]) => said, () => refusal("failed"));
      const over = new Promise<TransferRefusal>(done => { timer = setTimeout(() => done(refusal(late)), limit); });
      child.send(ask, error => { if (error) end(); });
      try { return await Promise.race([stopped, answer, gone, over]); } finally { clearTimeout(timer); }
    };
    try {
      const rules = { places, mounts: system === "darwin" ? await mounts(mount) : [] };
      const ready = await step<{ ok: true }>({ do: "start", rules }, most.start, "slow");
      return ready.ok ? await Promise.race([work(step), stopped]) : ready;
    } finally {
      signal?.removeEventListener("abort", stop);
      end();
    }
  }
  // Before a child is even started. The child looks again.
  const early = (path: string) => badPath(path, system) ? refusal("path") : isClosed(path, places) ? refusal("closed") : null;

  return {
    // Whether anything can be sent from here. For the start of the service.
    available: (signal?: AbortSignal) => job<{ ok: true }>(signal, async () => ({ ok: true })),
    // Where the named places really are. It opens no file and lists no folder.
    async look(ask: TransferAsk, signal?: AbortSignal): Promise<{ ok: true; seen: Seen[] } | TransferRefusal> {
      const paths = ask.kind === "files" ? ask.paths : [ask.path], wanted = ask.kind === "folder" ? "folder" : "file";
      const more = (at: number) => ask.kind === "files" ? { at } : {};
      for (const [at, path] of paths.entries()) {
        const no = early(path);
        if (no) return { ...no, ...more(at) };
      }
      return job(signal, async step => {
        const seen: Seen[] = [];
        for (const [at, path] of paths.entries()) {
          const found = await step<Seen>({ do: "see", path }, most.look, "slow");
          if (!found.ok) return { ...found, ...more(at) };
          if (found.kind !== wanted) return refusal("kind", more(at));
          seen.push(found);
        }
        return { ok: true, seen };
      });
    },
    // folder: the real path that look() gave.
    list: async (folder: string, secrets: boolean, signal?: AbortSignal): Promise<Listed | TransferRefusal> =>
      early(folder) ?? job(signal, step => step<Listed>({ do: "list", folder, secrets }, most.list, "slow")),
    // How much a folder holds and what in it stays closed, as far as it was counted in time milliseconds.
    survey: async (folder: string, time = 2_000, signal?: AbortSignal): Promise<Survey | TransferRefusal> =>
      early(folder) ?? job(signal, step => step<Survey>({ do: "survey", folder, time }, most.list, "slow")),
    // Reads decided files one after another and hands on each piece once it was checked.
    // Pieces that went out before a refusal have to be thrown away by whoever took them.
    async read(files: readonly DecidedFile[], take: (piece: Buffer, at: number) => void | Promise<void>, signal?: AbortSignal): Promise<Sent | TransferRefusal> {
      for (const [at, { real }] of files.entries()) {
        const no = early(real);
        if (no) return { ...no, at };
      }
      return job(signal, async step => {
        const sent: SentFile[] = [];
        for (const [at, file] of files.entries()) {
          const open = await step<{ ok: true }>({ do: "open", file }, most.open, "away");
          if (!open.ok) return { ...open, at };
          for (;;) {
            const got = await step<Piece>({ do: "next" }, most.read, "away");
            if (!got.ok) return { ...got, at };
            if ("end" in got) { sent.push(got.end); break; }
            await take(got.piece, at);
            if (signal?.aborted) return refusal("stopped");
          }
        }
        return { ok: true, files: sent };
      });
    }
  };
}
export type Reader = ReturnType<typeof createReader>;
