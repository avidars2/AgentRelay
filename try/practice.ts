// The practice workspace of a try: a folder of its own, and made-up agents and tasks in it. Nothing in here
// is a real chat, and no model runs.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import type { Assembly } from "../src/dashboard/assembly.js";
import { applicationData, checkDirectory } from "../src/paths.js";
import type { Result } from "../src/protocol.js";
import { Identity, receive, send } from "../src/wire.js";

// Written once, when the folder is made. A folder without it is never used, so no real workspace is.
export const markName = "practice.json";
const draftName = `${markName}.new`;
const port = z.int().min(1024).max(65_535);
// port: of the relay. It is part of the address that browsers were added for, so it stays. room: the public
// name of this workspace at the relay, once there is one.
const mark = z.strictObject({ practice: z.literal(1), port, room: z.string().regex(/^[A-Za-z0-9_-]{43}$/).nullable() });
export type Mark = z.infer<typeof mark>;

export const practiceFolder = () => `${applicationData()} practice`;
// The preview of the dashboard and what else a developer runs here.
const taken = [4173, 4174, 4319];

// The name of what is there already is looked up, so a link cannot lead into the real folder.
function whole(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync(full);
  const up = dirname(full);
  return up === full ? full : join(whole(up), basename(full));
}
// The folder itself and every one above it, the folder first. One that is there is known by its device and
// file number, because one folder can have several names: in other letters, or by a second path of
// the system. One that is not there yet is known by its name in one form, below the last one that is.
function above(path: string): string[] {
  const up = dirname(path), rest = up === path ? [] : above(up);
  const found = statSync(path, { bigint: true, throwIfNoEntry: false });
  const name = basename(path).normalize("NFKD").toUpperCase().toLowerCase().normalize("NFKD");
  return [found ? `${found.dev}:${found.ino}` : `${rest[0]}/${name}`, ...rest];
}
const inside = (path: string, folder: string) => above(path).includes(above(folder)[0]!);
// A link on the way to a folder that is not there. Whatever is made later at its end would be used.
function leadsNowhere(path: string): boolean {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(path)) return true;
  const up = dirname(path);
  return up !== path && leadsNowhere(up);
}
// The service would follow a link and work on what is at its end. A file with a second name (a hard link)
// is one too, whatever it is called: what is written here would change it there.
const hasLinks = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).some(entry => {
  const found = lstatSync(join(entry.parentPath, entry.name), { throwIfNoEntry: false });
  return found?.isSymbolicLink() || (found?.isFile() && found.nlink > 1);
});
// Complete or not at all, so a crash leaves no folder that is refused later.
function keep(folder: string, mark: Mark) {
  const draft = join(folder, draftName);
  rmSync(draft, { force: true });
  writeFileSync(draft, JSON.stringify(mark), { flag: "wx", mode: 0o600 });
  renameSync(draft, join(folder, markName));
}

// On both addresses that "localhost" can mean, so nothing else answers a browser there.
const free = (wanted: number) => (["127.0.0.1", "::1"] as const).reduce(async (before, host) => {
  const got = await before;
  if (got === null) return null;
  return new Promise<number | null>(done => {
    const server = createServer();
    server.once("error", (error: NodeJS.ErrnoException) => {
      // A computer without the second address.
      done(host === "::1" && error.code !== "EADDRINUSE" ? got : null);
    });
    server.listen(got, host, () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}, Promise.resolve<number | null>(wanted));

// Where the path leads now. Throws for a link and for everything of the real folder.
function lookAt(path: string, real: string) {
  if (lstatSync(resolve(path), { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("The practice folder must not be a link.");
  if (leadsNowhere(resolve(path))) throw Error("A link on the way to this folder leads nowhere. Choose another folder.");
  const folder = whole(path), own = whole(real);
  if (inside(folder, own) || inside(own, folder)) throw Error("This folder belongs to your real AgentRelay. A practice workspace needs a folder of its own.");
  return folder;
}

// Throws for every folder that is not new, empty or from an earlier try. Nothing is changed then.
export async function openPractice(path: string, real = applicationData()) {
  if (!process.getuid) throw Error("This try runs on macOS and Linux only.");
  const folder = lookAt(path, real), way = above(folder).join();
  // Time has passed since the first look, and a folder on the way can be another one by now.
  const still = (same: () => boolean) => { if (lookAt(path, real) !== folder || !same()) throw Error("The practice folder was changed meanwhile. Nothing was written."); };
  const file = join(folder, markName);
  const refuse = () => Error("This folder holds something that is no practice workspace. Nothing was changed. Choose another folder.");
  let now: Mark;
  if (existsSync(folder) && readdirSync(folder).some(name => name !== draftName)) {
    checkDirectory(folder);
    try {
      if (!lstatSync(file).isFile()) throw refuse();
      now = mark.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch { throw refuse(); }
    if (hasLinks(folder)) throw Error("This practice folder has a link in it. Nothing was opened. A file with a second name counts as a link. Choose another folder.");
    if (await free(now.port) === null) throw Error(`Another program uses port ${now.port}. It can be this try in another terminal. The practice relay needs the port, because browsers were added for that address. Stop that program first.`);
  } else {
    let found: number | null = null;
    for (let i = 0; i < 20 && (found === null || taken.includes(found)); i++) found = await free(0);
    if (found === null || taken.includes(found)) throw Error("No free port was found.");
    still(() => above(folder).join() === way);
    checkDirectory(folder, true);
    now = { practice: 1, port: found, room: null };
    // Making it took a moment too.
    still(() => true);
    keep(folder, now);
  }
  const [own] = above(folder);
  return {
    folder, stateDirectory: join(folder, "state"), port: now.port,
    get room() { return now.room; },
    set room(room) {
      const next = { ...now, room };
      still(() => above(folder)[0] === own);
      keep(folder, next);
      now = next;
    }
  };
}

// How long made-up work takes.
const workMs = 30_000;
const cast = [["Harbour lead", "orchestrator"], ["Lamp keeper", "builder"]] as const;
const jobs = [
  { title: "Repaint the harbour lights", instruction: "Use the blue from last year.", work: "edit", send: true },
  { title: "Publish the harbour map", instruction: "Push the map that was checked yesterday.", work: "push", send: true },
  { title: "Open the old gate", instruction: "Merge the plan for the gate.", work: "merge", send: true },
  { title: "Tidy the rope store", instruction: "Put the long ropes at the back.", work: "documentation", send: false }
] as const;

// A made-up chat on the private socket. Its key is no secret: whoever can reach that socket is this user.
async function join_(stateDirectory: string, name: string) {
  const socket = connect(join(stateDirectory, "tasks.sock"));
  const waiting: ((frame: Result | null) => void)[] = [];
  socket.once("close", () => { for (const done of waiting.splice(0)) done(null); });
  const next = () => new Promise<Result | null>(done => { if (socket.destroyed) done(null); else waiting.push(done); });
  receive(socket, frame => waiting.shift()?.(frame as Result), 32_768);
  const identity = new Identity(createHash("sha256").update(`AgentRelay practice ${name}`).digest("hex"));
  send(socket, identity.prove(await next(), "AR3"));
  if (!await next()) throw Error("A made-up agent could not join.");
  return {
    fingerprint: identity.fingerprint,
    ask(command: object) { send(socket, command); return next(); },
    leave() { socket.destroy(); }
  };
}

// They have a working session, take what is sent to them, wait for the approvals and report after a while.
export async function playPractice(app: Pick<Assembly, "state" | "actions">, stateDirectory: string) {
  const crew = await Promise.all(cast.map(async ([name, role]) => ({ name, role, chat: await join_(stateDirectory, name) })));
  const builder = crew[1]!.chat;
  let count = 0, stopped = false;
  const begun = new Map<string, number>(), run = Date.now().toString(36);
  const act = (body: object) => {
    const { version, policyVersion } = app.state.snapshot();
    return app.actions.submit({ operationId: `practice-${run}-${++count}`, expectedVersion: version, ...body, ..."role" in body && { policyVersion } });
  };
  async function step() {
    for (const { name, role, chat } of crew) {
      if (app.state.snapshot().clients.some(({ fingerprint }) => fingerprint === chat.fingerprint)) {
        await act({ kind: "grant", clientId: chat.fingerprint, name, role, tier: "B", confirmed: false, durationMs: 28_800_000 });
      }
    }
    if (!app.state.snapshot().tasks.length) for (const { send, ...job } of jobs) {
      await act({ kind: "create", task: { ...job, repository: null, milestone: null, priority: null, requires: [], resources: [] } });
      const made = app.state.snapshot().tasks.find(({ title }) => title === job.title);
      if (send && made) await act({ kind: "deliver", taskId: made.id, taskVersion: made.version });
    }
    // What is refused, for example while everything is frozen, is tried again the next time.
    for (const { id, version, phase, hold, pending } of app.state.snapshot().tasks) {
      if (hold) continue;
      const tell = (op: string, more = {}) => builder.ask({ op, id, version, opId: `practice-${run}-${++count}`, ...more });
      if (phase === "delivered") await tell("accept");
      else if (phase === "accepted" && !pending) await tell("start");
      else if (phase === "running") {
        if (!begun.has(id)) begun.set(id, Date.now());
        else if (Date.now() - begun.get(id)! >= workMs) await tell("report", { evidence: "Done. This is a made-up result." });
      } else begun.delete(id);
    }
  }
  let going = Promise.resolve();
  const turn = () => going = going.then(() => stopped ? undefined : step()).catch(() => { /* the next turn tries again */ });
  // Twice, because the approvals of the first tasks come with the second.
  await turn();
  await turn();
  const timer = setInterval(turn, 2_000);
  return async () => {
    stopped = true;
    clearInterval(timer);
    for (const { chat } of crew) chat.leave();
    await going;
  };
}
