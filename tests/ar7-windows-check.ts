// Checks the paths of a transfer on a real Windows computer. Build first, then start it in
// a normal terminal:
//   node dist/tests/ar7-windows-check.js
//   node dist/tests/ar7-windows-check.js --cloud "C:\Users\...\OneDrive"
// It needs no administrator. It works only in a new folder of its own in the temporary
// folder, and with --cloud in a second one inside the cloud folder that you name. It removes
// both at the end, and the drive letters that it made. Each line says pass, fail or skipped.
// It ends with 1 when a line says fail, and with 3 when none does but a line was skipped that
// has to pass: a mapped network drive, a link to a network path, and a drive letter for the folder
// of all homes. Looking at one of the first two can send the sign-in of the user to another computer. Start it
// once more as an administrator for them. Sending from Windows stays off until the
// lines are looked at and passedOnWindows in reader.ts is changed.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { transferLimits, type TransferRefusal } from "../dashboard/src/shared/transfer.js";
import type { DecidedFile, Seen } from "../src/dashboard/transfer/contract.js";
import { openDisk, type Hooks } from "../src/dashboard/transfer/disk.js";
import { placesHere } from "../src/dashboard/transfer/here.js";
import type { Places } from "../src/dashboard/transfer/places.js";
import { childMarks, createReader } from "../src/dashboard/transfer/reader.js";

if (process.platform !== "win32") {
  console.error("This check is for a Windows computer. It did nothing.");
  process.exit(2);
}
const { values: { cloud } } = parseArgs({ options: { cloud: { type: "string" } } });

let failed = 0, skipped = 0;
const missing: string[] = [];
const say = (word: "pass" | "fail" | "skipped", what: string, why = "") => {
  if (word === "fail") failed++;
  if (word === "skipped") skipped++;
  console.log(`${word.padEnd(8)} ${what}${why && ` (${why})`}`);
};
const needed = (what: string, why: string) => { missing.push(what); say("skipped", what, `${why}, and it has to pass`); };
const is = (what: string, got: string, ...wanted: string[]) => say(wanted.includes(got) ? "pass" : "fail", what, wanted.includes(got) ? "" : `got ${got}, wanted ${wanted.join(" or ")}`);
const code = (answer: { ok: true } | TransferRefusal) => answer.ok ? "ok" : answer.code;
const administrator = "needs an administrator";
async function check(what: string, work: () => void | Promise<void>) {
  try { await work(); } catch (error) { say("fail", what, (error as NodeJS.ErrnoException).code ?? "an error"); }
}
const run = (program: string, args: string[]) => spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", program), args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "agentrelay-paths-")));
const letters: { letter: string; remove: () => void }[] = [], cloudFolders: string[] = [];
const at = (...parts: string[]) => join(root, ...parts);
const put = (path: string, content: string | Buffer) => { mkdirSync(win32.dirname(path), { recursive: true }); writeFileSync(path, content); return path; };
// The temporary folder lies in AppData, which is closed. So this check has a home of its own.
const places: Places = { system: "win32", home: at("users", "me"), homes: [at("users")], closed: [at("data")] };
const game = at("users", "me", "game"), outside = at("outside"), piece = transferLimits.piece;
const disk = (hooks?: Hooks) => openDisk({ places, mounts: [] }, hooks);
const reader = createReader({ places, onWindows: true });
const seen = (path: string): Seen => { const found = disk().see(path); if (!found.ok) throw Object.assign(new Error(), { code: found.code }); return found; };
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
const freeLetter = () => [..."ZYXWVUTSRQPONM"].map(letter => `${letter}:`).find(letter => !existsSync(letter + "\\"));

async function all() {
  const rock = put(join(game, "a long folder name", "rock.txt"), "inside");
  put(join(outside, "rock.txt"), "OUTSIDE");
  put(at("data", "relay.txt"), "closed");
  put(join(places.home, ".ssh", "id_made_up"), "closed");

  await check("a plain file is read", async () => {
    const got = await reader.look({ kind: "file", path: rock });
    is("the child process looks at a plain file", code(got), "ok");
    if (got.ok) is("the child process reads a plain file", code(await reader.read([{ ...decided(rock), secrets: true }], () => {})), "ok");
    is("a folder is listed", code(await reader.list(game, true)), "ok");
    is("another spelling is told as the disk writes it", seen(rock.toUpperCase()).real, rock);
    is("a closed folder is closed in capitals", code(disk().see(at("DATA", "RELAY.TXT"))), "closed");
    is("the folder .ssh is closed", code(disk().see(join(places.home, ".SSH", "nothing"))), "closed");
    is("the home folder of this user is not listed", code(openDisk({ places: placesHere(), mounts: [] }).list(realpathSync.native(homedir()), true)), "closed");
  });
  await check("junction", () => {
    symlinkSync(outside, join(game, "way"), "junction");
    symlinkSync(at("data"), join(game, "shut"), "junction");
    is("a junction is told with its real place", seen(join(game, "way", "rock.txt")).real, join(outside, "rock.txt"));
    is("a junction into a closed folder is closed", code(disk().see(join(game, "shut", "relay.txt"))), "closed");
    is("the same when nothing is there", code(disk().see(join(game, "shut", "nothing"))), "closed");
    is("a folder with a junction into a closed folder is refused", code(disk().list(game, false)), "link");
    rmdirSync(join(game, "shut"));
    is("a folder with another junction is refused", code(disk().list(game, false)), "link");
    is("a path through a junction is not opened as it is", read({ ...decided(rock), real: join(game, "way", "rock.txt") }).end, "changed");
    rmdirSync(join(game, "way"));
  });
  await check("symbolic link", () => {
    try { symlinkSync(join(outside, "rock.txt"), join(game, "link.txt"), "file"); } catch { return say("skipped", "a symbolic link to a file", administrator); }
    is("a symbolic link is told with its real place", seen(join(game, "link.txt")).real, join(outside, "rock.txt"));
    rmSync(join(game, "link.txt"));
  });
  await check("short name", () => {
    const short = run("cmd.exe", ["/d", "/c", `for %I in ("${win32.dirname(rock)}") do @echo %~snxI`]).stdout?.trim() ?? "";
    if (!/~\d/.test(short)) return say("skipped", "a short name", "this drive makes none");
    is("a short name is told with its long one", seen(join(game, short, "rock.txt")).real, rock);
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
    is("a file with a second name is not read", read(decided(rock)).end, "second_name");
    rmSync(at("second.txt"));
  });
  await check("drive letter for a folder", () => {
    const letter = freeLetter();
    if (!letter || run("subst.exe", [letter, outside]).status !== 0) return say("skipped", "a drive letter for a folder", "none could be made");
    letters.push({ letter, remove: () => { run("subst.exe", [letter, "/D"]); } });
    const found = disk().see(`${letter}\\rock.txt`);
    // Either the real place is told, or nothing is.
    say(!found.ok || found.real === join(outside, "rock.txt") ? "pass" : "fail", "a drive letter for a folder is told with its real place", found.ok ? "" : `refused, ${found.code}`);
  });
  await check("mapped drive", () => {
    const letter = freeLetter(), share = `\\\\localhost\\${root[0]}$${root.slice(2)}`;
    // The share of a whole drive is open to administrators only.
    if (!letter || run("net.exe", ["use", letter, share, "/persistent:no"]).status !== 0) return needed("a mapped network drive", administrator);
    letters.push({ letter, remove: () => { run("net.exe", ["use", letter, "/delete", "/y"]); } });
    is("a mapped network drive is refused", code(disk().see(`${letter}\\outside\\rock.txt`)), "not_local", "path");
  });
  await check("link to a network path", () => {
    try { symlinkSync("\\\\localhost\\nothing", join(game, "net"), "dir"); } catch { return needed("a link to a network path", administrator); }
    is("a link to a network path is refused before it is followed", code(disk().see(join(game, "net", "x"))), "not_local");
    rmdirSync(join(game, "net"));
  });

  const sub = join(game, "sub"), content = Buffer.alloc(3 * piece, "inside ");
  const swap = () => { renameSync(sub, at("aside")); symlinkSync(outside, sub, "junction"); };
  const back = () => { if (existsSync(at("aside"))) { rmdirSync(sub); renameSync(at("aside"), sub); } };
  put(join(sub, "large.bin"), content);
  put(join(outside, "large.bin"), Buffer.alloc(content.length, "OUTSIDE"));
  await check("swap before the opening", () => {
    const got = read(decided(join(sub, "large.bin")), { beforeOpen: swap });
    back();
    is("a junction that comes in before the opening is refused", got.end, "changed");
    is("nothing of the outside file came through", String(got.bytes.length), "0");
    const twice = read(decided(join(sub, "large.bin")), { beforeOpen: swap, afterOpen: back });
    back();
    is("also when it is gone again after the opening", twice.end, "changed", "unreadable");
    is("and nothing came through then", String(twice.bytes.length), "0");
  });
  await check("swap during the reading", () => {
    let done = false, refused = false;
    const got = read(decided(join(sub, "large.bin")), {}, () => { if (!done) { done = true; try { swap(); } catch { refused = true; } } });
    back();
    say(content.subarray(0, got.bytes.length).equals(got.bytes) ? "pass" : "fail", "a swap during the reading brings in no other bytes", refused ? "Windows did not allow the swap" : "");
    is("and it is noticed", got.end, ...refused ? ["ok"] : ["changed"]);
  });
  // A folder on the way becomes a junction to a closed one at one moment, and is itself again at a later one.
  await check("swaps to a closed folder and back", () => {
    const above = join(game, "above"), path = join(above, "deep", "note.txt"), kept = at("above-aside");
    put(path, "inside");
    for (const [there, closed] of [["with the file there", at("data")], ["without it", join(places.home, ".ssh")]] as const) {
      if (there === "with the file there") put(join(closed, "deep", "note.txt"), "OUTSIDE, and longer"); else mkdirSync(join(closed, "deep"), { recursive: true });
      put(join(closed, "deep", "OUTSIDE.txt"), "OUTSIDE");
      let away = false, allowed = true, tried = false;
      const swap = () => { if (tried) return; tried = true; try { renameSync(above, kept); symlinkSync(closed, above, "junction"); away = true; } catch { allowed = false; } };
      const back = () => { if (existsSync(kept)) { if (existsSync(above)) rmdirSync(above); renameSync(kept, above); } away = false; };
      const looks = (moment: number): Hooks => { let count = 0; return { stat(stats, seenPath) { if (seenPath?.startsWith(above) && ++count === moment) swap(); else if (away && seenPath === path) back(); return stats; } }; };
      const file = decided(path), tries: [string, () => string][] = [
        ...[1, 2, 3, 4, 5].map((moment): [string, () => string] => [`after look ${moment} of see()`, () => { const found = disk(looks(moment)).see(path); return found.ok ? found.print.size === 6n ? "inside" : "OUTSIDE" : found.code; }]),
        ["after the path was followed", () => { const found = disk({ resolved: swap }).see(path); return found.ok ? found.print.size === 6n ? "inside" : "OUTSIDE" : found.code; }],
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
        tried = false; allowed = true;
        let got = "an error";
        try { got = work(); } finally { back(); }
        // Refused, or the right file. The numbers, names and bytes of the closed one never come out.
        const fine = ["inside", "changed", "closed", "unreadable", "link"].includes(got);
        say(fine ? "pass" : "fail", `a swap ${moment}, ${there}`, `${got}${allowed ? "" : ", Windows did not allow the swap"}${tried ? "" : ", this moment did not come"}`);
      }
    }
  });
  await check("a drive letter for the folder of all homes", () => {
    const letter = freeLetter();
    put(at("users", "other", "notes.txt"), "closed");
    if (!letter || run("subst.exe", [letter, at("users")]).status !== 0) return needed("a drive letter for the folder of all homes", "none could be made");
    letters.push({ letter, remove: () => { run("subst.exe", [letter, "/D"]); } });
    for (const path of ["other\\notes.txt", "other\\nothing", "me\\.ssh\\id_made_up", "me\\.ssh\\nothing"]) is(`through a drive letter for all homes, ${path}`, code(disk().see(`${letter}\\${path}`)), "closed");
    const own = freeLetter();
    if (!own || run("subst.exe", [own, places.home]).status !== 0) return needed("a drive letter for the home", "none could be made");
    letters.push({ letter: own, remove: () => { run("subst.exe", [own, "/D"]); } });
    for (const path of [".ssh\\id_made_up", ".ssh\\nothing"]) is(`through a drive letter for the home, ${path}`, code(disk().see(`${own}\\${path}`)), "closed");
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

  if (!cloud) return say("skipped", "a file whose content is only in the cloud", "start this again with --cloud and your cloud folder");
  await check("a file whose content is only in the cloud", async () => {
    const folder = mkdtempSync(join(realpathSync.native(cloud), "agentrelay-paths-"));
    cloudFolders.push(folder);
    const file = put(join(folder, "rock.bin"), Buffer.alloc(8 * piece, "cloud "));
    console.log("         Waiting up to three minutes for the cloud program to take the file ...");
    let away = false;
    for (const end = Date.now() + 180_000; !away && Date.now() < end; await pause(5_000)) {
      run("attrib.exe", ["-P", "+U", file]);
      // O: the content is not here. The name and the size still are.
      away = /^[A-Z ]*O/.test(run("attrib.exe", [file]).stdout?.slice(0, 20) ?? "");
    }
    if (!away) return say("skipped", "a file whose content is only in the cloud", "the cloud program did not free its space");
    const here = createReader({ places, onWindows: true, limits: { read: 5_000, open: 5_000 } }), look = await here.look({ kind: "file", path: file });
    is("a look at it does not fetch it", code(look), "ok");
    if (!look.ok) return;
    const [{ real, print }] = look.seen as [Seen], started = Date.now();
    const got = await here.read([{ real, print, within: folder, secrets: true }], () => {});
    // Fetched in time, fetched and so changed, or given up with its own reason.
    is(`reading it ends in time, after ${Date.now() - started} ms with ${code(got)}`, code(got), "ok", "changed", "away");
  });
}

try { await all(); } finally {
  for (const { remove } of letters) remove();
  for (const folder of [root, ...cloudFolders]) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  for (const folder of [root, ...cloudFolders]) say(existsSync(folder) ? "fail" : "pass", "what this check made is gone");
}
console.log(`\n${failed ? `${failed} failed` : "None failed"}, ${skipped} skipped. Node ${process.version}, Windows ${execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), ["/d", "/c", "ver"], { encoding: "utf8" }).trim()}.`);
if (missing.length) console.log(`Not proven, so sending has to stay off: ${missing.join(", ")}.`);
process.exitCode = failed ? 1 : missing.length ? 3 : 0;
