// A try of remote access: the service on a practice workspace. startTry() is for this computer alone, with
// the real relay beside the service as a process of its own. startWithoutRelay() starts no relay, for one that runs
// somewhere else. This is the one place outside the tests that turns remote access on, and startTry()
// lets a page at http://localhost be the remote one. The shipped program does neither, and nothing in it
// leads here. main.ts is the command.
import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assemble } from "../src/dashboard/assembly.js";
import type { CredentialStore } from "../src/dashboard/devices/index.js";
import type { JoinEvent } from "../src/dashboard/remote/index.js";
import { openPractice, otherRelay, playPractice, runsAlready } from "./practice.js";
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
  // The operator does not want it any more, also while it still starts.
  ending?: AbortSignal;
};
export type Try = Awaited<ReturnType<typeof startTry>>;
export type TryWithoutRelay = Awaited<ReturnType<typeof startWithoutRelay>>;

const lookMs = 250, endMs = 5_000, answerMs = 10_000;
const systems: Partial<Record<NodeJS.Platform, "macOS" | "Linux">> = { darwin: "macOS", linux: "Linux" };

// One relay at a time. Everything that starts or ends one stands in one line.
function createRelayProcess(wanted: Omit<Wanted, "room">, say: (text: string) => void) {
  let child: ChildProcess | null = null;
  let line: Promise<unknown> = Promise.resolve();
  // quit: ends the wait for a relay that has not answered yet.
  let quit = () => {}, closed = false;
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
    // Null when it runs, else what to tell. Empty when nobody wants it any more.
    start: (room: string) => next(async (): Promise<string | null> => {
      await end();
      if (closed) return "";
      // No variable of this environment reaches it.
      const made = child = fork(fileURLToPath(new URL("relay.js", import.meta.url)), [], { env: {}, stdio: ["ignore", "ignore", "ignore", "ipc"] });
      let answered = false, timer: NodeJS.Timeout | undefined;
      const answer = await new Promise<Said | null>(done => {
        quit = () => done(null);
        timer = setTimeout(() => done({ event: "failed", why: "It gave no answer." }), answerMs);
        made.once("message", said => done(said as Said));
        made.once("error", () => done({ event: "failed", why: "It could not be started." }));
        made.once("exit", () => {
          done({ event: "failed", why: "It ended at once." });
          if (child !== made) return;
          child = null;
          if (answered) say("The practice relay has ended.");
        });
        made.send({ ...wanted, room } satisfies Wanted, () => { /* the exit tells */ });
      });
      clearTimeout(timer);
      quit = () => {};
      if (answer?.event === "listening") {
        answered = true;
        return null;
      }
      await end();
      return answer ? `The practice relay did not start. ${answer.why}` : "";
    }),
    end() { quit(); return next(end); },
    // For good. No relay starts after this.
    close() { closed = true; quit(); return next(end); }
  };
}

// relayHere: only then the settings take addresses at localhost. Without it the rule of the shipped program
// decides, and there is no other one here.
async function startPractice({ folder, assets, credentials, log }: Omit<TryOptions, "say" | "ending">, relayHere: boolean) {
  if (!existsSync(join(assets, "index.html"))) throw Error("The dashboard is not built. Run: npm --prefix dashboard run build");
  const place = await openPractice(folder, undefined, relayHere);
  const app = await assemble({
    stateDirectory: place.stateDirectory, assets, name: "Practice workspace", machine: { name: "Practice computer", platform: systems[process.platform] ?? null },
    remoteAccess: { credentials: place.noting(credentials), ...log && { log } }
  }, relayHere ? { remote: { localPage: true } } : {}).catch(error => {
    // That sentence names an option which this command does not have.
    throw error instanceof Error && error.message.includes("already running") ? Error(runsAlready) : error;
  });
  return { place, app, shown: { folder: place.folder, origin: app.origin, launch: app.launch, link: app.remoteAccess!.link, view: () => app.state.snapshot() } };
}

// Without a relay of its own. The operator types the addresses of the page and the relay into the settings.
export async function startWithoutRelay({ ending, ...options }: Omit<TryOptions, "say">) {
  const { place, app, shown } = await startPractice(options, false);
  let leave = async () => {}, stopped: Promise<void> | undefined;
  async function stop() { try { await leave(); } finally { await app.stop(); } }
  try {
    leave = await playPractice(app, place.stateDirectory);
    if (ending?.aborted) throw Error("The try was stopped.");
  } catch (error) {
    await stop().catch(() => { /* the reason for the failed start counts */ });
    throw error;
  }
  // For good. Repeated calls share one stop.
  return { ...shown, stop: () => stopped ??= stop() };
}

export async function startTry({ say, ending, ...options }: TryOptions) {
  // Each relay somewhere else is told once, when the service first turns to it.
  let other: string | null = null, notice = () => {};
  const log = (event: JoinEvent) => {
    options.log?.(event);
    if (event.event === "connected" || event.event === "notConnected") notice();
  };
  const { place, app, shown } = await startPractice({ ...options, log }, true), { assets } = options;
  notice = () => {
    const host = otherRelay(place.stateDirectory, place.port);
    if (host !== null && host !== other) say(`Remote access uses the relay at “${host}” now. "relay off" does not end that.`);
    other = host;
  };
  const name = `localhost:${place.port}`;
  const relay = createRelayProcess({ name, folder: assets, port: place.port }, say);
  let leave = async () => {}, timer: NodeJS.Timeout | undefined;
  // Whether the operator wants the relay to run, and the workspace that the one that runs was started for.
  let wanted = true, running: string | null = null;
  let told = false;
  // False when a relay was wanted and did not start.
  async function follow(tell = say) {
    const now = app.remoteAccess!.workspace();
    if (now && now !== place.room) place.room = now;
    const { room } = place;
    if (!wanted || !room || room === running) return true;
    // Before it has started, so it is asked for once. When it fails, the operator can switch it on again.
    running = room;
    const why = await relay.start(room);
    if (why) tell(why);
    return why === null;
  }
  const look = () => follow().then(ok => { told = false; return ok; }, () => {
    // It is tried again all the time, and told once.
    if (!told) say("The practice folder could not be written, so the relay cannot start.");
    told = true;
    return false;
  });
  let stopped: Promise<void> | undefined;
  async function stop() {
    clearInterval(timer);
    wanted = false;
    // The agents, the service with its goodbyes, and then what those went through.
    try { await leave(); } finally { try { await app.stop(); } finally { await relay.close(); } }
  }
  const giveUp = () => { void relay.close(); };
  ending?.addEventListener("abort", giveUp, { once: true });
  try {
    leave = await playPractice(app, place.stateDirectory);
    // The relay has to know the workspace, and that has a name only once access was turned on.
    let why = "";
    const ok = await follow(text => { why = text; });
    if (ending?.aborted) throw Error("The try was stopped.");
    if (!ok) throw Error(why);
    timer = setInterval(() => { void look(); }, lookMs);
  } catch (error) {
    await stop().catch(() => { /* the reason for the failed start counts */ });
    throw error;
  } finally { ending?.removeEventListener("abort", giveUp); }
  return {
    ...shown,
    // What the operator types into the settings of remote access.
    page: `http://${name}`, relayAddress: `ws://${name}`,
    get relayRuns() { return relay.pid !== null; },
    // As when the network or the host of the relay is gone, and comes back.
    // Gives what to tell. The settings may have been changed to a relay somewhere else, and this does not end that one.
    async relayOff() {
      wanted = false;
      running = null;
      await relay.end();
      const off = "The practice relay is off.";
      if (["none", "bad_address", "broken"].includes(app.remoteAccess!.link())) return off;
      let host: string | null;
      try { host = otherRelay(place.stateDirectory, place.port); } catch { return `${off} The stored address of the relay could not be read, so check the settings for remote access.`; }
      return host === null ? off : `${off} But this workspace can still be reached through the relay at “${host}”.
To end that, choose "Turn off" in the settings for remote access, or stop this with Ctrl+C.`;
    },
    // "later": it starts once remote access was turned on. What failed was told.
    async relayOn(): Promise<"on" | "later" | "failed"> {
      if (stopped) return "failed";
      wanted = true;
      running = null;
      if (!await look()) return "failed";
      return relay.pid === null ? "later" : "on";
    },
    get relayPid() { return relay.pid; },
    // For good. Repeated calls share one stop.
    stop: () => stopped ??= stop()
  };
}
