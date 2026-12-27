// The practice workspace of a try: a folder of its own, and made-up agents and tasks in it. Nothing in here
// is a real chat, and no model runs.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Assembly } from "../src/dashboard/assembly.js";
import type { CredentialStore } from "../src/dashboard/devices/index.js";
import { acquireLock, lockName, takeoverName } from "../src/dashboard/host/lock.js";
import { permitName } from "../src/dashboard/remote/permit.js";
import { entryNames } from "../src/dashboard/remote/secrets.js";
import { applicationData, checkDirectory } from "../src/paths.js";
import type { Result } from "../src/protocol.js";
import { Identity, receive, send } from "../src/wire.js";

// Written once, when the folder is made. A folder without it is never used, so no real workspace is.
export const markName = "practice.json";
const draftName = `${markName}.new`;
export const entriesName = "entries.json";
// The number of the folder in which this practice began. A copy of the folder brings it along and has another number.
export const originName = "origin.json";
// What a practice has at the top of its folder beside "state", in the order in which it goes. The mark is the last,
// because a folder without it is no practice, and then nothing could be finished.
const files = [`${entriesName}.new`, entriesName, `${originName}.new`, originName, draftName, markName];
// What the service makes in "state". Nothing else in there is deleted.
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const served = new RegExp(`^(tasks\\.sock|tasks\\.sqlite(-journal)?|launch(/tasks\\.sock)?|${permitName}(\\.new)?|(${lockName}|${takeoverName})(\\.${uuid})?)$`);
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
const linkIn = (folder: string, crashed = false) => readdirSync(folder, { recursive: true, withFileTypes: true }).find(entry => {
  const found = lstatSync(join(entry.parentPath, entry.name), { throwIfNoEntry: false });
  return found?.isSymbolicLink() || (found?.isFile() && found.nlink > 1 && !(crashed && found.nlink === 2 && halfPlaced(entry.parentPath, entry.name)));
})?.name;
// A crash in the middle of placing the lock leaves it with two names, both here: its own and that of its draft.
function halfPlaced(folder: string, name: string) {
  const base = name.replace(new RegExp(`\\.${uuid}$`), ""), inode = (file: string) => lstatSync(join(folder, file), { throwIfNoEntry: false })?.ino;
  if (base !== lockName && base !== takeoverName) return false;
  return readdirSync(folder).some(other => other !== name && (name === base ? other.startsWith(`${base}.`) && served.test(other) : other === base) && inode(other) === inode(name));
}
// Not every name may reach a terminal as it is: some characters turn the text around or give it orders.
const shown = (name: string) => JSON.stringify(name).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, sign => `\\u{${sign.codePointAt(0)!.toString(16)}}`);
// Complete or not at all, so a crash leaves no folder that is refused later.
function keep(folder: string, what: Mark | string[] | string, name = markName) {
  const draft = join(folder, `${name}.new`);
  rmSync(draft, { force: true });
  writeFileSync(draft, JSON.stringify(what), { flag: "wx", mode: 0o600 });
  renameSync(draft, join(folder, name));
}
// What this practice has in the credential store, by name. Nothing else tells it, because the store is never searched.
function entriesOf(folder: string) {
  if (!existsSync(join(folder, entriesName))) return [];
  try { return z.array(z.string().max(80)).max(10_000).parse(JSON.parse(readFileSync(join(folder, entriesName), "utf8"))); } catch {
    throw Error(`${entriesName} in this folder is damaged, so nobody can tell which entries of the credential store are its own.`);
  }
}
const numberOf = (folder: string) => String(statSync(folder, { bigint: true }).ino);
// Whether the practice began in this folder. A folder that was moved on its drive keeps its number.
function isOriginal(folder: string) {
  try { return JSON.parse(readFileSync(join(folder, originName), "utf8")) === numberOf(folder); } catch { return false; }
}
// Before the practice has an id, so no copy with the same id is without it.
const begin = (folder: string) => { if (!existsSync(join(folder, originName))) keep(folder, numberOf(folder), originName); };
// What lies in the folder and is not of the practice. Of a folder like that only its own name.
function foreign(folder: string) {
  const state = join(folder, "state"), inside = existsSync(state) ? readdirSync(state, { recursive: true, encoding: "utf8" }) : [];
  return [...readdirSync(folder).filter(name => name !== "state" && !files.includes(name)),
    ...inside.filter(name => !served.test(name) && (dirname(name) === "." || served.test(dirname(name)))).map(name => join("state", name))];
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
function lookAt(path: string, real: string, advice: string) {
  if (lstatSync(resolve(path), { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("The practice folder must not be a link.");
  if (leadsNowhere(resolve(path))) throw Error("A link on the way to this folder leads nowhere." + advice);
  const folder = whole(path), own = whole(real);
  if (inside(folder, own) || inside(own, folder)) throw Error("This folder belongs to your real AgentRelay. A practice workspace needs a folder of its own.");
  return folder;
}

// What an earlier try left there, or null for a folder that is new or empty. Throws for every other one, and
// changes nothing. removing: the practice is to go. Then null also stands for a folder that has nothing of a
// practice, for example what stayed after an earlier removal.
function find(path: string, real: string, removing = false) {
  if (!process.getuid) throw Error("This try runs on macOS and Linux only.");
  const advice = removing ? "" : " Choose another folder.";
  const folder = lookAt(path, real, advice), way = above(folder).join();
  // Time has passed since the first look, and a folder on the way can be another one by now.
  const still = (same: () => boolean) => { if (lookAt(path, real, advice) !== folder || !same()) throw Error(`The practice folder was changed meanwhile.${removing ? "" : " Nothing was written."}`); };
  let now: Mark | null = null;
  if (existsSync(folder) && !statSync(folder).isDirectory()) throw Error("This is a file. The practice folder has to be a folder.");
  const has = existsSync(folder) ? readdirSync(folder) : [], state = join(folder, "state");
  const something = removing ? has.some(name => files.includes(name)) || (has.includes("state") && (!lstatSync(state).isDirectory() || readdirSync(state).some(name => served.test(name)))) : has.some(name => name !== draftName);
  if (something) {
    checkDirectory(folder);
    try {
      if (!lstatSync(join(folder, markName)).isFile()) throw Error();
      now = mark.parse(JSON.parse(readFileSync(join(folder, markName), "utf8")));
    } catch { throw Error("This folder holds something that is no practice workspace. Nothing was changed." + advice); }
    if (!removing && linkIn(folder)) throw Error("This practice folder has a link in it. Nothing was opened. A file with a second name counts as a link." + advice);
  }
  return { folder, way, still, now };
}

// Throws for every folder that is not new, empty or from an earlier try. Nothing is changed then.
// relayHere: whether the practice relay is to run on this computer. Only then its port has to be free, and only then a
// practice that was set up with addresses somewhere else is refused.
export async function openPractice(path: string, real = applicationData(), relayHere = true) {
  const { folder, way, still, now: found } = find(path, real);
  let now: Mark;
  if (found) {
    now = found;
    // Before anything is opened that could connect to it.
    if (relayHere) onlyHere(join(folder, "state"));
    if (relayHere && await free(now.port) === null) throw Error(`Another program uses port ${now.port}. It can be this try in another terminal. The practice relay needs the port, because browsers were added for that address. Stop that program first.`);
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
      still(() => above(folder)[0] === own);
      begin(folder);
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
// The computer's own id in the database of this practice. Each of its entries has it in its name. Opened for
// writing under the lock, because after a crash in the middle of a write SQLite has to repair it first.
function selfOf(stateDirectory: string) {
  const file = join(stateDirectory, "tasks.sqlite");
  try {
    if (!lstatSync(file).isFile()) throw Error();
    const db = new DatabaseSync(file);
    try { return String(db.prepare("SELECT machine FROM dash_device_self").get()!.machine); } finally { db.close(); }
  } catch { throw Error(`The database of this practice cannot be read, so its entries cannot be shown to be its own. Their names are in ${entriesName}, if you want to delete them by hand.`); }
}
// Where the stored page and the stored relay are, when that is not on this computer. Only under the lock.
type Elsewhere = { page?: URL; relay?: URL };
function elsewhereOf(stateDirectory: string): Elsewhere {
  const file = join(stateDirectory, "tasks.sqlite");
  if (!existsSync(file)) return {};
  const db = new DatabaseSync(file);
  try {
    // A first start that failed early has no such table.
    if (!db.prepare("SELECT name FROM sqlite_master WHERE name = 'dash_remote_self'").get()) return {};
    const row = db.prepare("SELECT page, relayAddress FROM dash_remote_self").get();
    // Whatever is no address opens nothing, and it may not reach a terminal.
    const away = (text: unknown) => {
      const url = typeof text === "string" && URL.canParse(text) ? new URL(text) : null;
      return url && url.hostname !== "localhost" && /^[a-z0-9.:-]+$/.test(url.host) ? url : undefined;
    };
    const page = away(row?.page), relay = away(row?.relayAddress);
    return { ...page && { page }, ...relay && { relay } };
  } finally { db.close(); }
}
// The host of the stored relay, when it is not the practice relay of this port. It only reads, so it can also be asked while
// the service of this process runs. Null: it is that one, or none is stored.
export function otherRelay(stateDirectory: string, port: number): string | null {
  const db = new DatabaseSync(join(stateDirectory, "tasks.sqlite"), { readOnly: true });
  try {
    const stored = db.prepare("SELECT relayAddress FROM dash_remote_self").get()?.relayAddress;
    return typeof stored !== "string" || stored === `ws://localhost:${port}` ? null : new URL(stored).host;
  } finally { db.close(); }
}
export const runsAlready = "This try is already running in another terminal. Use it there, or stop it there first.";
// The service connects by itself to the relay that is stored. The usual start speaks only of the one on this
// computer, and "relay off" ends only that one, so it takes no practice that has another one.
function onlyHere(state: string) {
  if (!existsSync(join(state, "tasks.sqlite"))) return;
  let release: () => void;
  try { release = acquireLock(state); } catch (error) {
    throw error instanceof Error && error.message.includes("already running") ? Error(runsAlready) : error;
  }
  try {
    const { page, relay } = elsewhereOf(state);
    if (page || relay) throw Error("This practice was set up with a relay somewhere else. Start it with the word own-relay. For a try on this computer alone, choose another folder, or remove this practice first with the word remove. Nothing was started.");
  } finally { release(); }
}
// What a removal here cannot reach.
function staysOf({ page, relay }: Elsewhere): string[] {
  const apps = [...new Set([page?.host, relay?.host])].filter(host => host !== undefined).map(host => `“${host}”`);
  return [...page ? [`The passkey for “${page.hostname}” on your phone, or wherever you saved it.`] : [],
    ...apps.length ? [`What you run at ${apps.join(" and at ")}. If it runs, it goes on, and it still knows the id of this\n  workspace until you change or remove it there.`] : []];
}
const inUse = "This practice is running. Stop it there with Ctrl+C first. Nothing was removed.";
// Why the lock was not given. A crash can leave one whose process number another program has by now, and only the
// operator can tell that from a practice that starts or stops at this moment.
async function whyLocked(state: string, error: unknown) {
  if (await answers(state)) return inUse;
  const left = [lockName, takeoverName].map(name => join(state, name)).filter(existsSync), why = error instanceof Error ? error.message : "";
  if (!left.length) return `${why} Nothing was removed.`;
  const pid = /\(process (\d+)\)/.exec(why)?.[1];
  return `This folder is locked, but no practice answers in it. Nothing was removed.
If it is starting or stopping in another terminal, wait for that, or stop it there with Ctrl+C.
If it is not, the lock is left from a crash.${pid ? ` It names process ${pid}, and that number can belong to another program by now.` : ""} Then delete
${left.map(file => `  ${file}`).join("\n")}
and start this again.`;
}
// It says for itself that nothing was removed.
class Refused extends Error {}
// A folder goes only when it is empty.
function drop(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { force: true });
  else if (!readdirSync(path).length) rmdirSync(path);
}

// Removes the folder of a practice and its entries in the credential store, after sure() has said yes. Two things
// keep it from every other entry. The command gives it the store with the label "practice", which is another service
// name (agentrelay.devices.check-practice) than that of the real one, so it cannot reach a real entry at all. And
// nothing is looked for in the store: an entry goes only when this folder has its name and the name has the id of
// this practice. The second alone would not be enough, because both the names and the id stand in files that can be
// edited. The entries go first and the mark last, so whatever stops this, the next time goes on.
export async function removePractice(path: string, { credentials, sure, say, real = applicationData() }: {
  credentials: CredentialStore; say(text: string): void; sure(): Promise<boolean>; real?: string }): Promise<boolean> {
  const { folder, still, now } = find(path, real, true);
  if (!now) {
    say(`There is no practice in ${folder}. Nothing is left to remove.${existsSync(folder) ? " The folder itself stays, with all that is in it." : ""}`);
    return true;
  }
  const state = join(folder, "state"), [own] = above(folder), list = (names: string[]) => names.map(name => `  ${name}`).join("\n");
  const look = () => {
    still(() => above(folder)[0] === own);
    const link = linkIn(folder, true);
    if (link !== undefined) throw Error(`This practice folder has a link in it: ${shown(link)}. A file with a second name counts as a link.`);
  };
  // What the folder says that the practice keeps in the store. Only under the lock, because a practice that runs adds to it.
  const entries = () => {
    const names = entriesOf(folder);
    if (!names.length) return names;
    if (!isOriginal(folder)) throw Error(`This folder is a copy of a practice folder, or it came from another drive, so its entries can be those of another one that is still used. Remove that one in its own folder and delete this one by hand. If there is no other one, the names of the entries are in ${entriesName}, for deleting them by hand.`);
    if (!names.every(entryNames(selfOf(state)).ours)) throw Error(`${entriesName} in this folder names something that is not of this practice.`);
    return names;
  };
  let names: string[] = [], gone = 0, filesToo = false;
  const soFar = () => !gone && !filesToo ? "Nothing was removed."
    : `${names.length ? `${gone} of its ${names.length} entries in the credential store are deleted already. ` : ""}${filesToo ? "Its folder is not completely removed. " : ""}Start this again when that is put right, and it goes on.`;

  if (await answers(state)) throw Error(inUse);
  let release = () => {}, made = false;
  try {
    look();
    // A first start that failed leaves no "state". It is made for the lock, so no other start gets the folder now.
    if (!existsSync(state)) { mkdirSync(state, { mode: 0o700 }); made = true; }
    let locked: unknown;
    try { release = acquireLock(state); } catch (error) { locked = error; }
    if (locked) throw new Refused(await whyLocked(state, locked));
    names = entries();
    const others = foreign(folder);
    // It is only for a sentence, so whatever cannot be read gives none.
    let stays: string[] = [];
    try { stays = staysOf(elsewhereOf(state)); } catch { /* the removal goes on */ }
    say([`This removes the practice in\n  ${folder}`,
      names.length ? `and what it keeps in the credential store of this computer:\n${list(names)}` : "It keeps nothing in the credential store of this computer.",
      ...others.length ? [`These are not of the practice, so they stay, and the folder with them:\n${list(others.map(shown))}`] : [],
      ...stays.length ? [`It cannot remove these. Do that yourself:\n${list(stays)}`] : []].join("\n"));
    if (!await sure()) {
      say("Nothing was removed.");
      return false;
    }
    look();
    if (entries().join() !== names.join()) throw Error("The entries of this practice changed while the question stood.");
    for (const name of names) {
      look();
      try { await credentials.delete(name); } catch {
        say(`The credential store did not delete ${name}. ${gone ? `${gone} of the ${names.length} entries are deleted already. ` : ""}The folder stays, because it has the names. Try it again.`);
        return false;
      }
      gone++;
      // That took a moment.
      look();
      keep(folder, names.slice(gone), entriesName);
    }
    look();
    filesToo = true;
    for (const name of readdirSync(state, { recursive: true, encoding: "utf8" }).filter(name => served.test(name) && name !== lockName).sort().reverse()) drop(join(state, name));
    for (const name of files.slice(0, -1)) drop(join(folder, name));
    release();
    drop(state);
    drop(join(folder, markName));
    // Another start can have come between the lock and the mark. It keeps its folder, and that is a practice again.
    if (existsSync(join(state, lockName))) {
      keep(folder, now);
      begin(folder);
      throw Error("This practice was started again in another terminal while it was removed. Stop it there with Ctrl+C.");
    }
    const stay = foreign(folder);
    if (stay.length) say(`The folder stays with what is not of the practice:\n${list(stay.map(shown))}`);
    else try { rmdirSync(folder); } catch { say("The folder could not be deleted. Nothing of the practice is in it, so you can delete it by hand."); }
    say("The practice is removed.\nA passkey for “localhost” is not touched. Remove it where you saved it.");
    if (stays.length) say(`These are not touched either:\n${list(stays)}`);
    return true;
  } catch (error) {
    if (error instanceof Refused) throw error;
    const { code } = error as NodeJS.ErrnoException;
    throw Error(`${code ? `Something in the folder could not be read, written or deleted (${code}).` : (error as Error).message} ${soFar()}`);
  } finally {
    release();
    if (made) try { drop(state); } catch { /* an empty folder that does no harm */ }
  }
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
