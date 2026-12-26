// A first try of remote access on this computer alone: the service on a practice workspace, and the
// real relay beside it as a process of its own. This is the one place outside the tests that turns
// remote access on and lets a page at http://localhost be the remote one. The shipped program does
// neither, and nothing in it leads here. main.ts is the command.
import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "../src/dashboard/assembly.js";
import type { CredentialStore } from "../src/dashboard/devices/index.js";
import type { JoinEvent } from "../src/dashboard/remote/index.js";
import { openPractice, playPractice } from "./practice.js";
import type { Said, Wanted } from "./relay.js";

export type TryOptions = {
  folder: string;
  // The built dashboard. The relay serves the same files.
  assets: string;
  // It has no default here. Only main.ts names the one of this computer.
  credentials: CredentialStore;
  // What the operator should know, in a sentence.
  say(text: string): void;
  log?(event: JoinEvent): void;
};
export type Try = Awaited<ReturnType<typeof startTry>>;

const lookMs = 250, endMs = 5_000;
const systems: Partial<Record<NodeJS.Platform, "macOS" | "Linux">> = { darwin: "macOS", linux: "Linux" };

// One relay at a time. Everything that starts or ends one stands in one line.
function createRelayProcess(wanted: Omit<Wanted, "room">, say: (text: string) => void) {
  let child: ChildProcess | null = null;
  let line: Promise<unknown> = Promise.resolve();
  const next = <T>(run: () => Promise<T>) => {
    const job = line.then(run);
    line = job.catch(() => {});
    return job;
  };
  async function end() {
    const old = child;
    child = null;
    if (!old || old.exitCode !== null || old.signalCode !== null) return;
    const gone = new Promise(done => { old.once("exit", done); });
    // It hears that nobody is at the other end, and stops.
    if (old.connected) old.disconnect(); else old.kill("SIGTERM");
    const timer = setTimeout(() => old.kill("SIGKILL"), endMs);
    await gone;
    clearTimeout(timer);
  }
  return {
    get pid() { return child?.pid ?? null; },
    start: (room: string) => next(async () => {
      await end();
      // No variable of this environment reaches it.
      const made = child = fork(fileURLToPath(new URL("relay.js", import.meta.url)), [], { env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"] });
      const answer = await new Promise<Said>(done => {
        made.once("message", said => done(said as Said));
        made.once("error", () => done({ event: "failed", why: "It could not be started." }));
        made.once("exit", () => {
          done({ event: "failed", why: "It ended at once." });
          if (child !== made) return;
          child = null;
          say("The practice relay has ended.");
        });
        made.send({ ...wanted, room } satisfies Wanted, () => { /* the exit tells */ });
      });
      if (answer.event === "listening") return true;
      await end();
      say(`The practice relay did not start. ${answer.why}`);
      return false;
    }),
    end: () => next(end)
  };
}

export async function startTry({ folder, assets, credentials, say, log }: TryOptions) {
  if (!existsSync(join(assets, "index.html"))) throw Error("The dashboard is not built. Run: npm --prefix dashboard run build");
  const place = await openPractice(folder);
  const name = `localhost:${place.port}`;
  const app = await assemble({
    stateDirectory: place.stateDirectory, assets, name: "Practice workspace", machine: { name: "Practice computer", platform: systems[process.platform] ?? null },
    remoteAccess: { credentials, ...log && { log } }
  }, { remote: { localPage: true } });
  const relay = createRelayProcess({ name, folder: assets, port: place.port }, say);
  let leave = async () => {}, timer: NodeJS.Timeout | undefined;
  // Whether the operator wants the relay to run, and the workspace that the one that runs was started for.
  let wanted = true, running: string | null = null;
  async function follow() {
    const now = app.remoteAccess!.workspace();
    if (now && now !== place.room) place.room = now;
    const { room } = place;
    if (!wanted || !room || room === running) return;
    // Before it has started, so it is asked for once. When it fails, the operator can switch it on again.
    running = room;
    await relay.start(room);
  }
  let stopped: Promise<void> | undefined;
  async function stop() {
    clearInterval(timer);
    wanted = false;
    // The agents, the service with its goodbyes, and then what those went through.
    try { await leave(); } finally { try { await app.stop(); } finally { await relay.end(); } }
  }
  try {
    leave = await playPractice(app, place.stateDirectory);
    // The relay has to know the workspace, and that has a name only once access was turned on.
    await follow();
    timer = setInterval(() => { void follow(); }, lookMs);
  } catch (error) {
    await stop().catch(() => { /* the reason for the failed start counts */ });
    throw error;
  }
  return {
    folder: place.folder, origin: app.origin, launch: app.launch,
    // What the operator types into the settings of remote access.
    page: `http://${name}`, relayAddress: `ws://${name}`,
    link: app.remoteAccess!.link,
    view: () => app.state.snapshot(),
    get relayRuns() { return relay.pid !== null; },
    // As when the network or the host of the relay is gone, and comes back.
    async relayOff() { wanted = false; running = null; await relay.end(); },
    async relayOn() { wanted = true; running = null; await follow(); },
    get relayPid() { return relay.pid; },
    // For good. Repeated calls share one stop.
    stop: () => stopped ??= stop()
  };
}
