// Checks the paths of a transfer on a real Windows computer. Build first, make a folder for it, then start it in
// a normal terminal:
//   mkdir C:\agentrelay-check
//   node dist/tests/ar7-windows-check.js --work C:\agentrelay-check
//   node dist/tests/ar7-windows-check.js --work C:\agentrelay-check --cloud "C:\Users\...\OneDrive"
// The sync of the cloud program has to be running for --cloud, or that line is skipped after three minutes.
// It needs no administrator. It works only in a new folder of its own inside the one that --work names, and
// with --cloud in a second one inside the cloud folder that you name. It removes both of its own
// at the end, and the drive letters that it made, unless it is stopped in the middle. docs/ar7/checks.md says how to remove what stays then.
// Each line says pass, fail or skipped. A line that begins with info is no result.
// The folder of --work may not lie below \Users, where the temporary folder is. The rules close all that is there beside the home, so
// a file outside would be closed without any link, and a line about a link would prove nothing.
// It ends with 1 when a line says fail, and with 3 when none does but a line was skipped that
// has to pass: a mapped network drive, a link to a network path, a drive letter for the folder
// of all homes, an empty folder that becomes a junction in place, and with --cloud the file whose content is only in the cloud. Looking at one of the first two can send the sign-in of the user to another computer. Start it
// once more as an administrator when a normal terminal cannot make the first three. It does not help with the last two. It ends with 4 when it did nothing because --work is missing, or it or --cloud
// names no fitting folder, and with 2 on another system. Sending from Windows stays off until the
// lines are looked at and passedOnWindows in reader.ts is changed.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { transferLimits, type TransferRefusal } from "../dashboard/src/shared/transfer.js";
import type { ReceivedRefusal } from "../dashboard/src/shared/received.js";
import type { DecidedFile, Seen } from "../src/dashboard/transfer/contract.js";
import { openDisk, openReceived, type Hooks } from "../src/dashboard/transfer/disk.js";
import { downloadsOf, windowsMark, type Twig } from "../src/dashboard/transfer/place.js";
import { placesHere } from "../src/dashboard/transfer/here.js";
import { badPath, isClosed, type Places } from "../src/dashboard/transfer/places.js";
import { childMarks, createReader } from "../src/dashboard/transfer/reader.js";

const { values: { cloud, work } } = parseArgs({ options: { cloud: { type: "string" }, work: { type: "string" } } });
// This check has a home of its own in its folder, and closed places of its own. What lies in "outside" may be closed by none of them.
const madeUp = (root: string): Places => ({ system: "win32", home: win32.join(root, "users", "me"), homes: [win32.join(root, "users")], closed: [win32.join(root, "data")] });
const fits = (folder: string) => !badPath(folder, "win32") && !isClosed(win32.join(folder, "new", "outside", "rock.txt"), madeUp(win32.join(folder, "new")));
function noPlace(): never {
  console.error("Make an empty folder on a local drive, not below \\Users and not in a folder of Windows, and pass it as --work C:\\agentrelay-check, because everything below \\Users is closed and the lines about links would then prove nothing.");
  process.exit(4);
}
// By its text before the disk is asked, so a network path is not looked at.
if (work !== undefined && !fits(work)) noPlace();
if (cloud !== undefined && badPath(cloud, "win32")) {
  console.error("Pass your cloud folder with --cloud as a full path that begins with a drive letter, because a network path is not touched.");
  process.exit(4);
}
if (process.platform !== "win32") {
  console.error("This check is for a Windows computer. It did nothing.");
  process.exit(2);
}
if (work === undefined) noPlace();
// And where it really is, because a link or a drive letter can lead below \Users or to another computer.
function ownRoot(folder: string): string {
  try {
    const real = realpathSync.native(folder);
    if (fits(real) && statSync(real).isDirectory()) return realpathSync.native(mkdtempSync(join(real, "agentrelay-paths-")));
  } catch { /* It is not there, or nothing can be made in it. */ }
  return noPlace();
}
const root = ownRoot(work);

let failed = 0, skipped = 0;
const missing: string[] = [];
const say = (word: "pass" | "fail" | "skipped", what: string, why = "") => {
  if (word === "fail") failed++;
  if (word === "skipped") skipped++;
  console.log(`${word.padEnd(8)} ${what}${why && ` (${why})`}`.replaceAll(root, "..."));
};
const needed = (what: string, why: string) => { missing.push(what); say("skipped", what, `${why}, and it has to pass`); };
const is = (what: string, got: string, ...wanted: string[]) => say(wanted.includes(got) ? "pass" : "fail", what, wanted.includes(got) ? "" : `got ${got}, wanted ${wanted.join(" or ")}`);
const code = (answer: { ok: true } | TransferRefusal) => answer.ok ? "ok" : answer.code;
const administrator = "this terminal could not make it, try as an administrator";
async function check(what: string, work: () => void | Promise<void>) {
  try { await work(); } catch (error) { say("fail", what, (error as NodeJS.ErrnoException).code ?? "an error"); }
}
// asWritten: Node puts no quotes and no signs of its own into the arguments. cmd.exe reads those in another way than Node writes them.
const run = (program: string, args: string[], asWritten = false) => spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", program), args, { encoding: "utf8", windowsHide: true, timeout: 30_000, windowsVerbatimArguments: asWritten });

const letters: { letter: string; remove: () => void }[] = [], cloudFolders: string[] = [];
const at = (...parts: string[]) => join(root, ...parts);
const put = (path: string, content: string | Buffer) => { mkdirSync(win32.dirname(path), { recursive: true }); writeFileSync(path, content); return path; };
const places = madeUp(root);
const game = at("users", "me", "game"), outside = at("outside"), piece = transferLimits.piece;
const disk = (hooks?: Hooks) => openDisk({ places, mounts: [] }, hooks);
const reader = createReader({ places, onWindows: true });
const seen = (path: string): Seen => { const found = disk().see(path); if (!found.ok) throw Object.assign(new Error(), { code: found.code }); return found; };
// The real place that is told for a path, or the code of the refusal.
const told = (path: string, hooks?: Hooks) => { const found = disk(hooks).see(path); return found.ok ? found.real : found.code; };
const notAllowed = (error: unknown) => ["EBUSY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "");
const unlink = (...links: string[]) => { for (const link of links) try { rmdirSync(link); } catch { /* It is gone already. */ } };
const decided = (path: string, secrets = false): DecidedFile => { const { real, print } = seen(path); return { real, print, within: game, secrets }; };
function read(file: DecidedFile, hooks?: Hooks, between: () => void = () => {}) {
  const from = disk(hooks), open = from.open(file), pieces: Buffer[] = [];
  let end = code(open);
  while (open.ok) {
    const got = from.next();
    if (!got.ok || "end" in got) { end = code(got); break; }
    pieces.push(Buffer.from(got.piece));
    between();
  }
  from.close();
  return { end, bytes: Buffer.concat(pieces) };
}
// The short name of a file or folder, or null when this drive made none for it.
function shortOf(path: string): string | null {
  const said = run("cmd.exe", ["/d", "/c", `for %I in ("${path}") do @echo %~snxI`], true).stdout?.trim() ?? "";
  return /~\d/.test(said) ? said : null;
}
// Makes an existing empty folder a junction, as New-Item does with one that is there. Whether it is the same folder still, by its number.
// Never with -Force: on a real Windows computer that failed, and the folder was gone afterwards.
function turnInPlace(folder: string, target: string): boolean {
  const quoted = (path: string) => `'${path.replaceAll("'", "''")}'`, before = lstatSync(folder, { bigint: true }).ino;
  run("WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `New-Item -ItemType Junction -Path ${quoted(folder)} -Value ${quoted(target)} | Out-Null`]);
  const now = lstatSync(folder, { bigint: true });
  return now.isSymbolicLink() && now.ino === before;
}
const freeLetter = () => [..."ZYXWVUTSRQPONM"].map(letter => `${letter}:`).find(letter => !existsSync(letter + "\\"));

async function all() {
  const rock = put(join(game, "a long folder name", "rock.txt"), "inside");
  put(join(outside, "rock.txt"), "OUTSIDE");
  put(at("data", "relay.txt"), "closed");
  put(join(places.home, ".ssh", "id_made_up"), "closed");

  // Home, folders on the way and name in other capitals than the disk has.
  const typed = at("users", "me", "Typed"), one = join(typed, "One Folder"), two = join(one, "Two"), deep = put(join(two, "Deep.txt"), "deep inside");

  // Without this line a link that is refused as closed would say nothing about links.
  await check("a file outside is open by itself", () => is("a file outside the home is told, so no rule closes it without a link", told(join(outside, "rock.txt")), join(outside, "rock.txt")));
  // In a junction "./" is the junction itself when Node puts the text of the folder first, and the folder behind it when it goes from the open one.
  try {
    const start = process.cwd();
    mkdirSync(at("probe"));
    symlinkSync(at("probe"), at("probe-way"), "junction");
    process.chdir(at("probe-way"));
    try { console.log(`info     "./name" goes ${lstatSync("./").isSymbolicLink() ? "by the text of the folder" : "from the open folder"} on this computer`); } finally { process.chdir(start); }
  } catch (error) { console.log(`info     how "./name" goes on this computer could not be seen (${(error as NodeJS.ErrnoException).code ?? "an error"})`); }
  await check("a plain file is read", async () => {
    const got = await reader.look({ kind: "file", path: rock });
    is("the child process looks at a plain file", code(got), "ok");
    if (got.ok) is("the child process reads a plain file", code(await reader.read([{ ...decided(rock), secrets: true }], () => {})), "ok");
    is("a folder is listed", code(await reader.list(game, true)), "ok");
    is("another spelling is told as the disk writes it", told(rock.toUpperCase()), rock);
    is("a closed folder is closed in capitals", code(disk().see(at("DATA", "RELAY.TXT"))), "closed");
    is("the folder .ssh is closed", code(disk().see(join(places.home, ".SSH", "nothing"))), "closed");
    // It may be looked at, and it is too wide to be listed.
    const here = openDisk({ places: placesHere(), mounts: [] }), home = realpathSync.native(homedir());
    is("the home folder of this user is found and not listed", `${code(here.see(home))}, ${code(here.list(home, true))}`, "ok, closed");
  });
  await check("other capitals", async () => {
    const inCapitals = (path: string, ...names: string[]) => path.split("\\").map(name => names.includes(name) ? name.toUpperCase() : name).join("\\");
    for (const [what, path] of [["the name of the file", inCapitals(deep, "Deep.txt")], ["the folder of the file", inCapitals(deep, "Two")], ["a folder further up", inCapitals(deep, "One Folder")],
      ["all of it", deep.toUpperCase()], ["all of it, in small letters", deep.toLowerCase()]] as const) is(`a file two folders deep, other capitals in ${what}`, told(path), deep);
    is("a folder in other capitals", told(one.toUpperCase()), one);
    is("a file outside in other capitals", told(join(outside, "rock.txt").toUpperCase()), join(outside, "rock.txt"));
    const file = await reader.look({ kind: "file", path: deep.toUpperCase() }), pieces: Buffer[] = [];
    is("the child process looks at a file in other capitals", code(file), "ok");
    if (file.ok) {
      const [{ real, print }] = file.seen as [Seen];
      is("and reads it", code(await reader.read([{ real, print, within: typed, secrets: true }], piece => { pieces.push(Buffer.from(piece)); })), "ok");
      is("with its own content", Buffer.concat(pieces).toString(), "deep inside");
    }
    const folder = await reader.look({ kind: "folder", path: typed.toUpperCase() });
    is("the child process looks at a folder in other capitals", code(folder), "ok");
    if (folder.ok) {
      const list = await reader.list(folder.seen[0]!.real, true);
      is("and lists it with the names of the disk", list.ok ? list.rows.map(({ parts }) => parts.join("/")).join() : list.code, "One Folder,One Folder/Two,One Folder/Two/Deep.txt");
    }
    const survey = disk().survey(typed.toUpperCase(), 5_000);
    is("a folder in other capitals is counted for an approval", survey.ok ? `${survey.real}, ${survey.files}` : survey.code, `${typed}, 1`);
  });
  // What is left out with its reason, and how many rows are left. No row may be behind a junction.
  const left = () => { const list = disk().list(game, false); return list.ok ? [...list.left.map(({ parts, reason }) => `${parts.join("/")} ${reason}`), `${list.rows.length} rows`].join() : list.code; };
  await check("junction", () => {
    const way = join(game, "way"), shut = join(game, "shut");
    try {
      symlinkSync(outside, way, "junction");
      symlinkSync(at("data"), shut, "junction");
      is("a junction is told with its real place", told(join(way, "rock.txt")), join(outside, "rock.txt"));
      is("also in other capitals", told(join(way, "rock.txt").toUpperCase()), join(outside, "rock.txt"));
      is("a junction into a closed folder is closed", told(join(shut, "relay.txt")), "closed");
      is("the same when nothing is there", told(join(shut, "nothing")), "closed");
      is("a junction into a closed folder is left out and named", left(), "shut link,way link,2 rows");
      unlink(shut);
      is("another junction is left out and named", left(), "way link,2 rows");
      // With the state of the file behind it, so only the junction can be the reason.
      is("a path through a junction is not opened as it is", read({ ...decided(join(outside, "rock.txt")), real: join(way, "rock.txt") }).end, "changed");
    } finally { unlink(way, shut); }
  });
  await check("symbolic link", () => {
    const link = join(game, "link.txt"), up = join(two, "up");
    try { symlinkSync(join(outside, "rock.txt"), link, "file"); } catch { return say("skipped", "a symbolic link to a file", administrator); }
    try {
      is("a symbolic link is told with its real place", told(link), join(outside, "rock.txt"));
      symlinkSync("..", up, "dir");
      is("a link to the folder above is told as the disk writes it, also in other capitals", told(up.toUpperCase()), one);
    } finally { rmSync(link); unlink(up); }
  });
  await check("short name", () => {
    const short = shortOf(win32.dirname(rock));
    if (short === null) return say("skipped", "a short name", "this drive makes none");
    is("a short name is told with its long one", told(join(game, short, "rock.txt")), rock);
    // Asked for by it, a closed folder is answered like a name that is not there, whatever is in it.
    put(join(typed, "repo", ".git", "config"), "closed");
    for (const [folder, inner] of [[join(typed, "repo", ".git"), "config"], [join(places.home, ".ssh"), "id_made_up"]] as const) {
      const above = win32.dirname(folder), name = win32.basename(folder), other = shortOf(folder);
      if (other === null) { say("skipped", `the short name of ${name}`, "this drive made none"); continue; }
      is(`the short name of ${name} says nothing`, [other, `${other}\\${inner}`, `${other}\\nothing`, "NOTHIN~1", "NOTHIN~1\\nothing"].map(path => told(join(above, path))).join(), "missing,missing,missing,missing,missing");
    }
  });
  await check("alternate stream", () => {
    writeFileSync(`${rock}:hidden`, "hidden");
    for (const end of [":hidden", "::$DATA", ":hidden:$DATA"]) is(`a stream is refused, ${end}`, code(disk().see(rock + end)), "path");
  });
  await check("text", () => {
    for (const end of [".", " ", "...", ". "]) is(`an ending that Windows drops is refused, ${JSON.stringify(end)}`, code(disk().see(rock + end)), "path");
    for (const path of ["\\\\?\\" + rock, "\\\\.\\" + rock, rock.slice(2), "\\\\localhost\\c$\\x", join(game, "NUL"), join(game, "nul.txt"), join(game, "COM1")]) is(`refused as text, ${path.replace(root, "...")}`, code(disk().see(path)), "path");
  });
  await check("second name", () => {
    linkSync(rock, at("second.txt"));
    is("a file with a second name is read", read(decided(rock)).end, "ok");
    rmSync(at("second.txt"));
  });
  await check("drive letter for a folder", () => {
    const letter = freeLetter();
    if (!letter || run("subst.exe", [letter, outside]).status !== 0) return say("skipped", "a drive letter for a folder", "none could be made");
    letters.push({ letter, remove: () => { run("subst.exe", [letter, "/D"]); } });
    // A refusal is no pass here. Nothing closes this folder, so it would hide what the letter led to.
    is("a drive letter for a folder is told with its real place", told(`${letter}\\rock.txt`), join(outside, "rock.txt"));
  });
  await check("mapped drive", () => {
    const letter = freeLetter(), share = `\\\\localhost\\${root[0]}$${root.slice(2)}`;
    // Windows may open the share of a whole drive to administrators only.
    if (!letter || run("net.exe", ["use", letter, share, "/persistent:no"]).status !== 0) return needed("a mapped network drive", administrator);
    letters.push({ letter, remove: () => { run("net.exe", ["use", letter, "/delete", "/y"]); } });
    is("a mapped network drive is refused", code(disk().see(`${letter}\\outside\\rock.txt`)), "not_local", "path");
  });
  await check("link to a network path", () => {
    try { symlinkSync("\\\\localhost\\nothing", join(game, "net"), "dir"); } catch { return needed("a link to a network path", administrator); }
    is("a link to a network path is refused before it is followed", code(disk().see(join(game, "net", "x"))), "not_local");
    rmdirSync(join(game, "net"));
  });

  // Between the look at a folder and its listing the folder becomes a junction. This process does not stand in it then, so Windows allows it.
  await check("a listed folder that becomes a junction", () => {
    const top = join(typed, "Turning"), gone = at("turning-aside"), foreign = at("turning-foreign");
    put(join(top, "stays.txt"), "inside");
    put(join(foreign, "OUTSIDE.txt"), "OUTSIDE");
    for (const how of ["moved away, with a junction left", "made a junction in place"] as const) {
      const folder = join(top, how.startsWith("moved") ? "Moved" : "In place"), full = how.startsWith("moved");
      mkdirSync(folder);
      if (full) put(join(folder, "inside.txt"), "inside");
      const back = () => { unlink(folder); if (existsSync(gone)) renameSync(gone, folder); else if (!existsSync(folder)) mkdirSync(folder); };
      for (const what of ["listed", "counted"] as const) {
        let done = false, turned = false;
        const hooks: Hooks = { folder(path) {
          if (path !== folder || done) return;
          done = true;
          if (full) { renameSync(folder, gone); symlinkSync(gone, folder, "junction"); turned = true; } else turned = turnInPlace(folder, foreign);
        } };
        let got;
        try {
          if (what === "listed") got = code(disk(hooks).list(top, false));
          else { const survey = disk(hooks).survey(top, 60_000); got = survey.ok ? `${survey.files} files, ${survey.whole ? "whole" : "not whole"}` : survey.code; }
        } finally { back(); }
        if (done && !turned && !full) needed(`a folder that is ${what} and ${how}`, "it could not be made one");
        else say(turned && got === (what === "listed" ? "changed" : "1 files, not whole") ? "pass" : "fail", `a folder that is ${what} and ${how} brings in nothing`, `${got}${turned ? "" : ", the junction could not be made"}`);
      }
      rmSync(folder, { recursive: true });
    }
  });

  const sub = join(game, "sub"), content = Buffer.alloc(3 * piece, "inside ");
  // Windows can refuse to rename a folder that a process stands in or has a file open in. Then there was no swap, and the lines say so:
  // the right file has to come through whole then. blocked: the code of that refusal. Every other error ends the group as a failure.
  let blocked: string | null = null;
  const swap = () => {
    blocked = null;
    try { renameSync(sub, at("aside")); } catch (error) { if (!notAllowed(error)) throw error; blocked = (error as NodeJS.ErrnoException).code!; return; }
    symlinkSync(outside, sub, "junction");
  };
  const back = () => { if (existsSync(at("aside"))) { unlink(sub); renameSync(at("aside"), sub); } };
  const swapped = (what: string, { end, bytes }: ReturnType<typeof read>, ...wanted: string[]) => {
    if (blocked === null) is(what, end, ...wanted);
    else say(end === "ok" && bytes.equals(content) ? "pass" : "fail", what, `Windows did not allow the swap, ${blocked}, and reading the right file ended with ${end}`);
    // Not one byte after a swap, and only the right ones without it.
    say(blocked === null ? bytes.length ? "fail" : "pass" : bytes.equals(content) ? "pass" : "fail", "nothing of the outside file came through", `${bytes.length} bytes came${blocked === null ? "" : ", compared with the right file"}`);
  };
  put(join(sub, "large.bin"), content);
  put(join(outside, "large.bin"), Buffer.alloc(content.length, "OUTSIDE"));
  await check("swap before the opening", () => {
    const file = decided(join(sub, "large.bin"));
    for (const [what, hooks, wanted] of [["a junction that comes in before the opening is refused", { beforeOpen: swap }, ["changed"]],
      ["also when it is gone again after the opening", { beforeOpen: swap, afterOpen: back }, ["changed", "unreadable"]]] as const) {
      blocked = null;
      let got;
      try { got = read(file, hooks); } finally { back(); }
      swapped(what, got, ...wanted);
    }
  });
  await check("swap during the reading", () => {
    let done = false, got;
    blocked = null;
    try { got = read(decided(join(sub, "large.bin")), {}, () => { if (!done) { done = true; swap(); } }); } finally { back(); }
    const why = blocked === null ? "" : `Windows did not allow the swap, ${blocked}`;
    say(done && content.subarray(0, got.bytes.length).equals(got.bytes) ? "pass" : "fail", "a swap during the reading brings in no other bytes", why);
    is("and it is noticed", got.end, blocked === null ? "changed" : "ok");
  });
  // A folder on the way becomes a junction to a closed one at one moment, and is itself again at a later one.
  await check("swaps to a closed folder and back", () => {
    const above = join(game, "above"), path = join(above, "deep", "note.txt"), kept = at("above-aside");
    put(path, "inside");
    for (const [there, closed] of [["with the file there", at("data")], ["without it", join(places.home, ".ssh")]] as const) {
      if (there === "with the file there") put(join(closed, "deep", "note.txt"), "OUTSIDE, and longer"); else mkdirSync(join(closed, "deep"), { recursive: true });
      put(join(closed, "deep", "OUTSIDE.txt"), "OUTSIDE");
      let away = false, allowed = true, tried = false, broken = false;
      const swap = () => { if (tried) return; tried = true; broken = true; try { renameSync(above, kept); } catch (error) { if (!notAllowed(error)) throw error; broken = allowed = false; return; } away = true; symlinkSync(closed, above, "junction"); broken = false; };
      const back = () => { if (existsSync(kept)) { if (existsSync(above)) rmdirSync(above); renameSync(kept, above); } away = false; };
      const looks = (moment: number): Hooks => { let count = 0; return { stat(stats, seenPath) { if (seenPath?.startsWith(above) && ++count === moment) swap(); else if (away && seenPath === path) back(); return stats; } }; };
      const file = decided(path), tries: [string, () => string][] = [
        ...[1, 2, 3, 4, 5, 6, 7].map((moment): [string, () => string] => [`after look ${moment} of see()`, () => { const found = disk(looks(moment)).see(path); return found.ok ? found.print.size === 6n ? "inside" : "OUTSIDE" : found.code; }]),
        ["after the path was followed", () => { const found = disk({ resolved: swap }).see(path); return found.ok ? found.print.size === 6n ? "inside" : "OUTSIDE" : found.code; }],
        ["after the path was followed in other capitals", () => { const found = disk({ resolved: swap }).see(path.toUpperCase()); return found.ok ? found.print.size === 6n ? "inside" : "OUTSIDE" : found.code; }],
        ...[1, 2, 3, 4, 5, 6].map((moment): [string, () => string] => [`after look ${moment} of the opening`, () => readTo(looks(moment))]),
        ["before the opening", () => readTo({ beforeOpen: swap })],
        ["before the opening, and back after it", () => readTo({ beforeOpen: swap, afterOpen: back })],
        ["after the opening", () => readTo({ afterOpen: swap })],
        ["at the end of the file", () => readTo({}, swap)],
        ["before the listing", () => names({ folder: at => { if (at === join(above, "deep")) swap(); } })],
        ...[1, 2, 3].map((moment): [string, () => string] => [`after look ${moment} of the listing`, () => names(looks(moment))])
      ];
      function readTo(hooks: Hooks, between?: () => void) { const got = read(file, hooks, between); return got.bytes.includes("OUTSIDE") ? "OUTSIDE" : got.end === "ok" ? "inside" : got.end; }
      function names(hooks: Hooks) { const list = disk(hooks).list(game, false); return JSON.stringify(list, (_, value: unknown) => typeof value === "bigint" ? String(value) : value).includes("OUTSIDE.txt") ? "OUTSIDE" : list.ok ? "inside" : list.code; }
      for (const [moment, work] of tries) {
        tried = false; allowed = true; broken = false;
        let got = "an error";
        try { got = work(); } finally { back(); }
        // Refused, or the right file. The numbers, names and bytes of the closed one never come out.
        // Where nothing was swapped, a refusal would be wrong and would hide what the line is for.
        // A moment that did not come shows nothing, so it fails too.
        const fine = tried && !broken && (allowed ? ["inside", "changed", "closed", "unreadable", "link"] : ["inside"]).includes(got);
        say(fine ? "pass" : "fail", `a swap ${moment}, ${there}`, `${got}${allowed ? "" : ", Windows did not allow the swap"}${tried ? "" : ", this moment did not come"}${broken ? ", the swap broke off" : ""}`);
      }
    }
  });
  await check("a drive letter for the folder of all homes", () => {
    const letter = freeLetter();
    put(at("users", "other", "notes.txt"), "closed");
    if (!letter || run("subst.exe", [letter, at("users")]).status !== 0) return needed("a drive letter for the folder of all homes", "none could be made");
    letters.push({ letter, remove: () => { run("subst.exe", [letter, "/D"]); } });
    for (const path of ["other\\notes.txt", "other\\nothing", "me\\.ssh\\id_made_up", "me\\.ssh\\nothing", "me\\.made-up"]) is(`through a drive letter for all homes, ${path}`, code(disk().see(`${letter}\\${path}`)), "closed");
    const open = win32.relative(places.home, rock);
    is("through a drive letter for all homes an open file is told with its real place", told(`${letter}\\me\\${open}`), rock);
    const own = freeLetter();
    if (!own || run("subst.exe", [own, places.home]).status !== 0) return needed("a drive letter for the home", "none could be made");
    letters.push({ letter: own, remove: () => { run("subst.exe", [own, "/D"]); } });
    for (const path of [".ssh\\id_made_up", ".ssh\\nothing", ".made-up"]) is(`through a drive letter for the home, ${path}`, code(disk().see(`${own}\\${path}`)), "closed");
    is("through a drive letter for the home an open file is told with its real place", told(`${own}\\${open}`), rock);
  });
  await check("the child process writes nothing and starts nothing", () => {
    const out = at("written.txt"), program = put(at("try", "child.mjs"), `import { writeFileSync } from "node:fs";
      import { spawnSync } from "node:child_process";
      const tried = what => { try { what(); return "done"; } catch (error) { return error.code; } };
      console.log([tried(() => writeFileSync(${JSON.stringify(out)}, "x")), tried(() => spawnSync("cmd.exe", ["/c", "ver"])), await import("node:sqlite").then(() => "loaded", error => error.code)].join(" "));`);
    is("writing, a program and node:sqlite in the child", spawnSync(process.execPath, [...childMarks, program], { encoding: "utf8", windowsHide: true, timeout: 30_000 }).stdout.trim(), "ERR_ACCESS_DENIED ERR_ACCESS_DENIED ERR_UNKNOWN_BUILTIN_MODULE");
    is("and nothing was written", String(existsSync(out)), "false");
  });
  await check("change during the reading", () => {
    const got = read(decided(join(sub, "large.bin")), {}, () => writeFileSync(join(sub, "large.bin"), "x", { flag: "a" }));
    is("a file that grows during the reading is refused", got.end, "changed");
  });

  // The received folder. It lies in the folder of this check, and the look for a project ends there.
  await check("received folder", () => {
    const place = at("users", "me", "AgentRelay"), into = openReceived({ places, mounts: [] }, { top: root }), id = randomUUID(), foreign = put(at("foreign", "x.txt"), "foreign");
    const said = (answer: { ok: true } | ReceivedRefusal) => answer.ok ? "ok" : answer.code;
    is("a place for the received folder can be chosen", said(into.judge(place, { approved: [], chats: [] })), "ok");
    for (const path of ["\\\\localhost\\c$\\x", "\\\\?\\" + place, place.slice(2)]) is(`refused as a place, ${path.replace(root, "...")}`, said(into.judge(path, { approved: [], chats: [] })), "path");
    const placed = (path: string) => { const found = into.judge(path, { approved: [], chats: [] }); return found.ok ? found.real : found.code; };
    is("a new one below a folder in other capitals", placed(at("USERS", "ME", "AgentRelay")), place);
    is("it is made", said(into.make(place)), "ok");
    is("one that is there, in other capitals", placed(place.toUpperCase()), place);
    is("the test file is written, read and removed", said(into.test(place, "1")), "ok");
    const begun = into.begin(place, id);
    if (!begun.ok) return is("a part is begun", begun.code, "ok");
    is("its folders are made", said(into.folders(place, id, begun.mark, [[1, "sub", null]])), "ok");
    is("a file is made in it", said(into.create(place, id, begun.mark, ["sub", "a.txt"], 3, false)), "ok");
    is("and written", [said(into.put(Buffer.from("abc"))), said(into.end())].join(), "ok,ok");
    is("a file that is there is not opened again, also in capitals", said(into.create(place, id, begun.mark, ["sub", "A.TXT"], 3, false)), "taken");
    is("one byte too many is refused", [said(into.create(place, id, begun.mark, ["b.txt"], 1, false)), said(into.put(Buffer.from("ab")))].join(), "ok,size");
    rmSync(join(place, `.incoming-${id}`, "b.txt"));
    const list: Twig[] = [[1, "sub", null], [2, "a.txt", 3]];
    is("the part has the mark of another computer", readFileSync(join(place, `.incoming-${id}`, "sub", "a.txt") + windowsMark.stream, "utf8"), windowsMark.text);
    mkdirSync(join(place, "0001 empty"));
    is("an empty folder is not replaced", said(into.finish(place, id, begun.mark, "0001 empty", list)), "taken");
    is("the part gets its final name", said(into.finish(place, id, begun.mark, "0002 a", list)), "ok");
    is("the mark is still there", readFileSync(join(place, "0002 a", "sub", "a.txt") + windowsMark.stream, "utf8"), windowsMark.text);
    const old = randomUUID();
    put(join(place, `.incoming-${old}`, "deep", "x.txt"), "x");
    symlinkSync(at("foreign"), join(place, `.incoming-${old}`, "way"), "junction");
    is("an unknown part is cleaned", said(into.tidy(place, [], [])), "ok");
    is("and only that", `${readdirSync(place).filter(name => name.startsWith(".incoming")).length}, ${existsSync(foreign)}`, "0, true");
    // The part was used before, so the child goes to it at once and does not walk the way again. A new child walks.
    for (const how of ["carried away, with a junction left", "made a junction in place"] as const) {
      const next = randomUUID(), again = into.begin(place, next), part = join(place, `.incoming-${next}`), full = how.startsWith("carried"), there = full ? at("carried") : at("instead");
      if (!again.ok) { is(`a part to be ${how} is begun`, again.code, "ok"); continue; }
      is(`a part to be ${how} is used once`, said(into.folders(place, next, again.mark, [])), "ok");
      let turned = true;
      if (full) { renameSync(part, there); symlinkSync(there, part, "junction"); } else { mkdirSync(there); turned = turnInPlace(part, there); }
      if (!turned) { needed(`a part that was ${how}`, "it could not be made one"); unlink(part); continue; }
      writeFileSync(join(there, "old.txt"), "old");
      const fresh = openReceived({ places, mounts: [] }, { top: root });
      for (const [who, one] of [["", into], [", for a new child", fresh]] as const) {
        is(`a part that was ${how} gets no folder${who}`, said(one.folders(place, next, again.mark, [[1, "made", null]])), "link", "changed");
        is(`and no file${who}`, said(one.create(place, next, again.mark, ["new.txt"], 1, false)), "link", "changed");
        is(`and loses none${who}`, said(one.create(place, next, again.mark, ["old.txt"], 1, true)), "link", "changed");
      }
      into.close();
      fresh.close();
      is("what lies there is as it was", `${readdirSync(there).join()}, ${readFileSync(join(there, "old.txt"), "utf8")}`, "old.txt, old");
      unlink(part);
    }
    symlinkSync(at("foreign"), at("users", "me", "Linked"), "junction");
    is("a junction as the received folder is refused", said(into.judge(at("users", "me", "Linked"), { approved: [], chats: [] })), "link");
    rmdirSync(at("users", "me", "Linked"));
  });
  await check("downloads folder", async () => {
    const found = await downloadsOf("win32", homedir(), async script =>
      run("WindowsPowerShell\\v1.0\\powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script]).stdout);
    // The path itself is not printed, because it holds the name of the user.
    is("Windows tells where Downloads is", found === null ? "nothing" : "a full path", "a full path");
  });

  if (!cloud) return say("skipped", "a file whose content is only in the cloud", "start this again with --cloud and your cloud folder");
  await check("a file whose content is only in the cloud", async () => {
    const top = mkdtempSync(join(realpathSync.native(cloud), "agentrelay-paths-")), folder = join(top, "in");
    cloudFolders.push(top);
    // A cloud folder mostly lies below \Users. So its own new folder is the home here, or the file would be closed without a look.
    const inCloud: Places = { system: "win32", home: top, homes: [], closed: [] };
    const file = put(join(folder, "rock.bin"), Buffer.alloc(8 * piece, "cloud "));
    console.log("         Waiting up to three minutes for the cloud program to take the file ...");
    // O: the content is not here. The name and the size still are.
    const isAway = () => /^[A-Z ]*O(?!:)/.test(run("attrib.exe", [file]).stdout?.slice(0, 20) ?? "");
    let away = false;
    for (const end = Date.now() + 180_000; !away && Date.now() < end; await pause(5_000)) {
      run("attrib.exe", ["-P", "+U", file]);
      away = isAway();
    }
    if (!away) return needed("a file whose content is only in the cloud", "the cloud program did not free its space, is its sync running?");
    const here = createReader({ places: inCloud, onWindows: true, limits: { read: 5_000, open: 5_000 } }), look = await here.look({ kind: "file", path: file });
    const still = () => isAway() ? "still away" : "fetched";
    is("a look at it does not fetch it", `${code(look)}, ${still()}`, "ok, still away");
    // Such a file is a reparse point for some cloud programs. It is no link, and may not be left out as one.
    const list = await here.list(folder, false);
    is("in its folder it is a file and not left out", list.ok ? `${list.rows.length} rows, ${list.left.length} left out` : list.code, "1 rows, 0 left out");
    is("and listing the folder does not fetch it", still(), "still away");
    if (!look.ok) return;
    const [{ real, print }] = look.seen as [Seen], started = Date.now();
    const got = await here.read([{ real, print, within: folder, secrets: true }], () => {});
    // Fetched in time, fetched and so changed, or given up with its own reason.
    is(`reading it ends in time, after ${Date.now() - started} ms with ${code(got)}`, code(got), "ok", "changed", "away");
  });
}

try { await all(); } finally {
  for (const { remove } of letters) remove();
  for (const folder of [root, ...cloudFolders]) try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* The next line says that it is still there. */ }
  for (const folder of [root, ...cloudFolders]) say(existsSync(folder) ? "fail" : "pass", "what this check made is gone");
}
console.log(`\n${failed ? `${failed} failed` : "None failed"}, ${skipped} skipped. Node ${process.version}, Windows ${execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/c", "ver"], { encoding: "utf8" }).trim()}.`);
if (missing.length) console.log(`Not proven, so sending has to stay off: ${missing.join(", ")}.`);
process.exitCode = failed ? 1 : missing.length ? 3 : 0;
