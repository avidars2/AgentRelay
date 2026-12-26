// The practice workspace of a try: a folder of its own, and made-up agents and tasks in it. Nothing in here
// is a real chat, and no model runs.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Assembly } from "../src/dashboard/assembly.js";
import type { CredentialStore } from "../src/dashboard/devices/index.js";
import { acquireLock } from "../src/dashboard/host/lock.js";
import { entryNames } from "../src/dashboard/remote/secrets.js";
import { applicationData, checkDirectory } from "../src/paths.js";
import type { Result } from "../src/protocol.js";
import { Identity, receive, send } from "../src/wire.js";

// Written once, when the folder is made. A folder without it is never used, so no real workspace is.
export const markName = "practice.json";
const draftName = `${markName}.new`;
export const entriesName = "entries.json";
// The mark is the last one to go.
const files = [`${entriesName}.new`, entriesName, draftName, markName];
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
function keep(folder: string, what: Mark | string[], name = markName) {
  const draft = join(folder, `${name}.new`);
  rmSync(draft, { force: true });
  writeFileSync(draft, JSON.stringify(what), { flag: "wx", mode: 0o600 });
  renameSync(draft, join(folder, name));
}
// What this practice has in the credential store, by name. Nothing else tells it, because the store is never searched.
const entriesOf = (folder: string) => existsSync(join(folder, entriesName))
  ? z.array(z.string().max(80)).max(10_000).parse(JSON.parse(readFileSync(join(folder, entriesName), "utf8"))) : [];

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

// What an earlier try left there, or null for a folder that is new or empty. Throws for every other one, and
// changes nothing.
function find(path: string, real: string) {
  if (!process.getuid) throw Error("This try runs on macOS and Linux only.");
  const folder = lookAt(path, real), way = above(folder).join();
  // Time has passed since the first look, and a folder on the way can be another one by now.
  const still = (same: () => boolean) => { if (lookAt(path, real) !== folder || !same()) throw Error("The practice folder was changed meanwhile. Nothing was written."); };
  let now: Mark | null = null;
  if (existsSync(folder) && readdirSync(folder).some(name => name !== draftName)) {
    checkDirectory(folder);
    try {
      if (!lstatSync(join(folder, markName)).isFile()) throw Error();
      now = mark.parse(JSON.parse(readFileSync(join(folder, markName), "utf8")));
    } catch { throw Error("This folder holds something that is no practice workspace. Nothing was changed. Choose another folder."); }
    if (hasLinks(folder)) throw Error("This practice folder has a link in it. Nothing was opened. A file with a second name counts as a link. Choose another folder.");
  }
  return { folder, way, still, now };
}

// Throws for every folder that is not new, empty or from an earlier try. Nothing is changed then.
export async function openPractice(path: string, real = applicationData()) {
  const { folder, way, still, now: found } = find(path, real);
  let now: Mark;
  if (found) {
    now = found;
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
    },
    // The store for this practice. A name is noted before its entry can exist, and goes only after the entry has
    // gone. So a crash leaves no entry that nobody knows. A name that cannot be noted gets no entry.
    noting(store: CredentialStore): CredentialStore {
      const note = (change: (names: string[]) => string[]) => {
        still(() => above(folder)[0] === own);
        keep(folder, change(entriesOf(folder)), entriesName);
      };
      return {
        capability: () => store.capability(), get: name => store.get(name),
        async set(name, secret) { note(names => [...new Set([...names, name])]); await store.set(name, secret); },
        async delete(name) { await store.delete(name); note(names => names.filter(item => item !== name)); }
      };
    }
  };
}

// Whether a service has the folder of the workspace now. Its socket is there first.
const answers = (stateDirectory: string) => new Promise<boolean>(done => {
  const socket = connect(join(stateDirectory, "tasks.sock"));
  socket.once("connect", () => { socket.destroy(); done(true); });
  socket.once("error", () => done(false));
});
// The computer's own id in the database of this practice. Each of its entries has it in its name.
function selfOf(stateDirectory: string) {
  try {
    const db = new DatabaseSync(join(stateDirectory, "tasks.sqlite"), { readOnly: true });
    try { return String(db.prepare("SELECT machine FROM dash_device_self").get()!.machine); } finally { db.close(); }
  } catch { throw Error("The database of this practice cannot be read, so its entries cannot be shown to be its own. Nothing was removed."); }
}
const inUse = "This practice is running. Stop it there with Ctrl+C first. Nothing was removed.";

// Removes the folder of a practice and its entries in the credential store, after sure() has said yes. Nothing is
// looked for in the store: an entry goes only when this folder has its name and the name has the id of this
// practice. The entries go first and the mark last, so whatever stops this, the next time goes on.
export async function removePractice(path: string, { credentials, sure, say, real = applicationData() }: {
  credentials: CredentialStore; say(text: string): void; sure(): Promise<boolean>; real?: string }): Promise<boolean> {
  const { folder, still, now } = find(path, real);
  if (!now) {
    say(`There is no practice in ${folder}. Nothing is left to remove.`);
    return true;
  }
  const state = join(folder, "state"), hasState = existsSync(state), [own] = above(folder), names = entriesOf(folder);
  let release = () => {};
  if (hasState) {
    if (await answers(state)) throw Error(inUse);
    // A start in another terminal ends at it until this is over.
    try { release = acquireLock(state); } catch { throw Error(inUse); }
  }
  try {
    const { ours } = names.length ? entryNames(selfOf(state)) : { ours: () => false };
    if (!names.every(ours)) throw Error(`${entriesName} in this folder names something that is not of this practice. Nothing was removed.`);
    const others = readdirSync(folder).filter(name => !["state", ...files].includes(name));
    say([`This removes the practice in\n  ${folder}`,
      names.length ? `and what it keeps in the credential store of this computer:\n${names.map(name => `  ${name}`).join("\n")}` : "It keeps nothing in the credential store of this computer.",
      ...others.length ? [`These are not of the practice, so they stay, and the folder with them:\n${others.map(name => `  ${JSON.stringify(name)}`).join("\n")}`] : []].join("\n"));
    if (!await sure()) {
      say("Nothing was removed.");
      return false;
    }
    let left = names;
    for (const name of names) {
      still(() => above(folder)[0] === own);
      try { await credentials.delete(name); } catch {
        say(`The credential store did not delete ${name}. The folder stays, because it has the names. Try it again.`);
        return false;
      }
      left = left.filter(item => item !== name);
      keep(folder, left, entriesName);
    }
    still(() => above(folder)[0] === own && !hasLinks(folder));
    rmSync(state, { recursive: true, force: true });
    for (const name of files) rmSync(join(folder, name), { force: true });
    if (!others.length) rmdirSync(folder);
    say("The practice is removed.");
    return true;
  } finally { release(); }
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
