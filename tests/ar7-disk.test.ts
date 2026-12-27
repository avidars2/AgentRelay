// The checks of a transfer on a real disk, in temporary folders. A swap between two steps
// is made by a hook at that very moment, so nothing here depends on luck.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { transferLimits } from "../dashboard/src/shared/transfer.js";
import { holdsGit, refusal, type SeenFile } from "../src/dashboard/transfer/contract.js";
import { endOf, keyLimits, noLinkAnywhere, openDisk, provesNoLinks, type Disk } from "../src/dashboard/transfer/disk.js";
import { isGit } from "../src/dashboard/transfer/places.js";
import { overlap, secretCheck } from "../src/dashboard/transfer/secrets.js";
import { code, computer, decided, inode, mac, madeUpToken, readAll, seen, system, tokenKind } from "./ar7-kit.js";

const sha = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
const piece = transferLimits.piece;
// Some disks give two changes the same time when only a few milliseconds lie between them. APFS does not, so on a Mac the
// tests also pass without this wait.
const moment = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
const pipe = (path: string) => execFileSync("mkfifo", [path], { env: { PATH: "/usr/bin:/bin" } });

test("the flag that refuses each link is proven, and the one for the last part only is not enough", () => {
  assert.equal(provesNoLinks(noLinkAnywhere), mac);
  assert.equal(provesNoLinks(0), false);
  if (mac) assert.equal(provesNoLinks(0x100), false);
});

test("a path is told as the disk writes it, whatever was given", t => {
  const { at, put, disk, game } = computer(t), found = seen(disk(), join(game, "rock.txt"));
  assert.deepEqual({ ...found, print: null }, { ok: true, given: join(game, "rock.txt"), real: join(game, "rock.txt"), kind: "file", print: null, names: 1, volume: false });
  assert.equal(found.print.file, inode(join(game, "rock.txt")));
  assert.equal(typeof found.print.changed, "bigint");
  symlinkSync(game, at("way"));
  assert.equal(seen(disk(), at("way", "rock.txt")).real, join(game, "rock.txt"));
  assert.equal(seen(disk(), game + "/").kind, "folder");
  put("caf\u00e9/Rock.txt");
  // Only where the disk takes the two spellings for one name.
  if (existsSync(at("CAFE\u0301", "rock.TXT"))) assert.equal(seen(disk(), at("CAFE\u0301", "rock.TXT")).real, realpathSync.native(at("caf\u00e9", "Rock.txt")));
  assert.equal(code(disk().see(at("nothing"))), "missing");
  assert.equal(code(disk().see(at("caf\u00e9", "Rock.txt", "x"))), "missing");
  assert.equal(code(disk().see("rock.txt")), "path");
  assert.equal(code(disk().see(`${game}/../game/rock.txt`)), "path");
});

// The rule alone, with made-up answers of a disk. That Windows gives such answers only the check on a real one shows.
test("on Windows the end of a way is compared with the folder as the disk writes it, and a swap still shows", () => {
  const mark = "1:7", typed = "c:\\Work\\GAME", game = "C:\\work\\game", rock = `${game}\\rock.txt`;
  const end = (folder: string, file: string, number = mark, name: string | null = "ROCK.txt") => endOf("win32", typed, mark, name, {
    real: path => path === typed ? folder : path === "./ROCK.txt" ? file : assert.fail(path), number: path => path === folder ? number : assert.fail(path) });
  assert.equal(end(game, rock), rock);
  assert.equal(end(game, "", mark, null), game);
  assert.equal(end("C:\\", "C:\\rock.txt"), "C:\\rock.txt");
  // Another folder is at that path now. Both answers of the disk agree, and only its number tells.
  assert.equal(end("C:\\outside", "C:\\outside\\rock.txt", "1:9"), null);
  assert.equal(end("C:\\outside", "", "1:9", null), null);
  // It came between the two questions, or for the file only.
  assert.equal(end(game, "C:\\outside\\rock.txt"), null);
  assert.equal(end(game, `${game}\\in\\rock.txt`), null);
  // Windows can hold two folders that differ in capitals only.
  assert.equal(end(game, "C:\\work\\Game\\rock.txt"), null);
  // The folder itself moved. It is told where it is, and is judged there.
  assert.equal(end("C:\\moved", "C:\\moved\\rock.txt"), "C:\\moved\\rock.txt");
});

test("elsewhere the end of a way is compared with what the system says, and nothing more is asked", () => {
  const end = (at: string, name: string | null) => endOf("darwin", at, "1:7", name, { real: path => { assert.equal(path, "./rock.txt"); return "/work/game/rock.txt"; }, number: () => assert.fail("asked") });
  assert.equal(end("/work/game", "rock.txt"), "/work/game/rock.txt");
  assert.equal(end("/work/Game", "rock.txt"), null);
  assert.equal(end("/work/Game", null), "/work/Game");
});

test("a closed place gives one answer, whether something is there or not, also through a link", t => {
  const { home, at, put, disk, game } = computer(t), closed = refusal("closed");
  put("vault/key.txt");
  symlinkSync(at("vault"), join(home, ".kept"));
  symlinkSync(join(home, ".ssh"), join(game, "keys"));
  symlinkSync(at("data", "relay.txt"), join(game, "there"));
  symlinkSync(at("data", "nothing"), join(game, "gone"));
  symlinkSync("../../../../data", join(game, "around"));
  // Nothing is at the end of this one, so only its text can tell.
  symlinkSync(join(home, "work", "nowhere", ".git"), join(game, "no-git"));
  put("users/me/work/tree/.git", "gitdir: x");
  put("users/me/Library/x");
  for (const path of [join(home, ".ssh", "id_made_up"), join(home, ".ssh", "nothing"), join(home, ".ssh"), join(home, ".nothing"), join(home, "Library", "x"), join(home, "Library", "y", "z"),
    join(game, "keys", "id_made_up"), join(game, "keys", "nothing"), join(game, "keys"), join(game, "there"), join(game, "gone"), join(game, "around", "relay.txt"), join(game, "around", "nothing", "x"), join(game, "no-git"), join(game, "no-git", "config"),
    at("users", "other", "notes.txt"), at("users", "other", "nothing"), at("users", "nobody"), at("data", "relay.txt"), at("data", "nothing"), at("checkout", "src", "main.txt"),
    join(home, "work", "tree", ".git"), join(home, "work", ".git"),
    // A folder that a name with a dot in the home folder leads to is closed under its own name too.
    at("vault", "key.txt"), at("vault", "nothing")]) assert.deepEqual(disk().see(path), closed, path);
  assert.equal(code(disk().see(join(home, "work", "nothing"))), "missing");
});

test("a closed folder is found by its number when its text says nothing", t => {
  const { root, home, at, places, disk } = computer(t);
  // The checkout is known by a link here, so its text and that of the path differ.
  symlinkSync(at("checkout"), at("known-as"));
  assert.equal(code(openDisk({ places: { ...places, closed: [at("known-as")] }, mounts: ["/"] }).see(at("checkout", "src", "main.txt"))), "closed");
  // The second way of macOS to the same folder. realpath keeps it as it was given.
  if (mac) {
    const second = "/System/Volumes/Data" + root;
    assert.equal(realpathSync.native(second), second);
    for (const path of ["data/relay.txt", "users/me/.ssh/id_made_up", "users/other/notes.txt"]) assert.deepEqual(disk().see(join(second, path)), refusal("closed"), path);
    assert.equal(seen(disk(), join(second, "users/me/work/game/rock.txt")).kind, "file");
  }
  if (existsSync(join(home, ".SSH"))) for (const path of [join(home, ".SSH", "id_made_up"), at("DATA", "relay.txt"), at("Users", "Other", "notes.txt")]) assert.equal(code(disk().see(path)), "closed", path);
});

test("a decided file is read with its digest, and an empty one too", t => {
  const { put, disk, game } = computer(t), content = Buffer.alloc(piece + 5, "rock ");
  put("users/me/work/game/large.bin", content);
  const large = readAll(disk(), decided(disk(), join(game, "large.bin"), game, true));
  assert.deepEqual({ ...large, pieces: large.pieces.map(({ length }) => length) }, { ok: true, end: { bytes: content.length, sha256: sha(content) }, pieces: [piece, 5] });
  put("users/me/work/game/empty.txt", "");
  const empty = readAll(disk(), decided(disk(), join(game, "empty.txt"), game));
  assert.deepEqual(empty, { ok: true, end: { bytes: 0, sha256: sha("") }, pieces: [] });
});

test("a link that comes in between the check and the opening is never followed", t => {
  const { at, put, disk, game } = computer(t);
  const inside = put("users/me/work/game/sub/rock.txt", "inside"), outside = put("outside/rock.txt", "secret");
  let opened = false;
  const swapped = disk({
    beforeOpen() { renameSync(join(game, "sub"), join(game, "aside")); symlinkSync(at("outside"), join(game, "sub")); },
    afterOpen() { opened = true; }
  });
  const answer = readAll(swapped, decided(disk(), inside, game));
  assert.deepEqual([code(answer), answer.pieces.length], ["changed", 0]);
  // On macOS the system itself refuses, so the outside file was not even opened.
  if (mac) assert.equal(opened, false);
  // The swap back while the wrong file is open does not help either.
  rmSync(join(game, "sub"));
  renameSync(join(game, "aside"), join(game, "sub"));
  const back = readAll(disk({
    beforeOpen() { renameSync(join(game, "sub"), join(game, "aside")); symlinkSync(at("outside"), join(game, "sub")); },
    afterOpen() { rmSync(join(game, "sub")); renameSync(join(game, "aside"), join(game, "sub")); }
  }), decided(disk(), inside, game));
  assert.deepEqual([code(back), back.pieces.length], ["changed", 0]);
  assert.equal(statSync(outside).size, 6);
});

test("a swap before the opening or while the file is read never brings in the outside file", t => {
  const { at, put, disk, game } = computer(t), content = Buffer.alloc(2 * piece + 9, "inside ");
  const inside = put("users/me/work/game/sub/rock.bin", content);
  put("outside/rock.bin", Buffer.alloc(content.length, "OUTSIDE"));
  const swap = () => { renameSync(join(game, "sub"), join(game, "aside")); symlinkSync(at("outside"), join(game, "sub")); };
  const file = decided(disk(), inside, game);
  const during = readAll(disk(), file, count => { if (count === 1) swap(); });
  assert.deepEqual(Buffer.concat(during.pieces), content);
  // The open file is the right one. Linux also sees that the way to it changed.
  assert.equal(code(during), mac ? "ok" : "changed");
  assert.equal(code(readAll(disk(), file)), "changed");
  // Another file with this name has another number.
  rmSync(join(game, "sub"));
  put("users/me/work/game/sub/rock.bin", content);
  assert.equal(code(readAll(disk(), file)), "changed");
});

test("a file that changes is refused, also with its old size and time", t => {
  const { put, disk, game } = computer(t), path = put("users/me/work/game/note.txt", "first"), old = decided(disk(), path, game);
  const { atime, mtime } = statSync(path);
  moment();
  writeFileSync(path, "other");
  utimesSync(path, atime, mtime);
  assert.equal(code(readAll(disk(), old)), "changed");
  const large = put("users/me/work/game/large.bin", Buffer.alloc(piece * 2)), file = decided(disk(), large, game);
  assert.equal(code(readAll(disk(), file, count => { if (count === 1) writeFileSync(large, "grown", { flag: "a" }); })), "changed");
  const again = decided(disk(), large, game);
  assert.equal(code(readAll(disk(), again, count => { if (count === 1) truncateSync(large, piece); })), "changed");
  // All was read when it is written again with the same size.
  const whole = decided(disk(), large, game);
  moment();
  assert.equal(code(readAll(disk(), whole, () => writeFileSync(large, Buffer.alloc(piece)))), "changed");
  // One more unit than an ordinary number can tell apart.
  const print = { ...again.print, file: whole.print.file + 2n ** 60n };
  assert.equal(code(disk().open({ ...decided(disk(), large, game), print })), "changed");
});

test("a pipe is no file and does not hold the reader up", { timeout: 20_000 }, t => {
  const { put, disk, game } = computer(t), path = put("users/me/work/game/note.txt");
  pipe(join(game, "pipe"));
  assert.equal(code(disk().see(join(game, "pipe"))), "not_plain");
  // It takes the place of the file at the last moment. Without a mark this opening waits
  // until somebody opens the other end. A shell does that late, so that a wait ends and shows.
  const swapped = disk({ beforeOpen() {
    rmSync(path);
    pipe(path);
    const other = spawn("/bin/sh", ["-c", '/bin/sleep 4; exec 3<>"$0"; /bin/sleep 1', path], { stdio: "ignore", detached: true });
    t.after(() => { try { process.kill(-other.pid!, "SIGKILL"); } catch { /* It has ended. */ } });
  } });
  const file = decided(disk(), path, game), started = Date.now();
  assert.equal(code(swapped.open(file)), "not_plain");
  assert.ok(Date.now() - started < 3_000, "The opening waited for the other end");
});

// Every file of a folder, with its bytes as they came through the checks.
function sentAll(disk: Disk, folder: string, secrets = true) {
  const list = disk.list(folder, secrets);
  assert.ok(list.ok, code(list));
  const files = list.rows.flatMap(row => row.kind === "file" ? [row] : []);
  for (const { parts, print } of files) {
    const file = { real: join(folder, ...parts), print, within: folder, secrets, ...parts.slice(0, -1).some(isGit) && { git: true as const } }, read = readAll(disk, file);
    assert.equal(code(read), "ok", parts.join("/"));
    assert.deepEqual(Buffer.concat(read.pieces), readFileSync(file.real), parts.join("/"));
  }
  return files.map(({ parts }) => parts.join("/"));
}

test("a file with a second name is sent like any other", t => {
  const { at, put, disk, game } = computer(t), path = put("users/me/work/game/note.txt", "a note");
  linkSync(path, at("second"));
  linkSync(path, join(game, "same.txt"));
  assert.equal(seen(disk(), path).names, 3);
  for (const within of [game, null]) for (const name of ["note.txt", "same.txt"]) assert.equal(code(readAll(disk(), decided(disk(), join(game, name), within, true))), "ok", name);
  // Both names in the folder go as two files.
  assert.deepEqual(sentAll(disk(), game), ["note.txt", "rock.txt", "same.txt"]);
  // Each of them counts in the size, because the other computer needs room for both.
  const list = disk().list(game, true), survey = disk().survey(game, 5_000), all = BigInt(2 * "a note".length + "a rock".length);
  assert.ok(list.ok && survey.ok);
  assert.deepEqual([list.bytes, survey.bytes, survey.files], [all, all, 3]);
});

// The owner decided this. A chat that may give a file a second name but may not read it gets it read this way.
test("the place of the other name does not count, also when it is closed", t => {
  const { at, home, put, disk, game } = computer(t);
  put("users/me/.config/tool/settings");
  put("users/me/Library/Cookies/x");
  for (const [name, other] of [["key.txt", join(home, ".config", "tool", "settings")], ["relay.txt", at("checkout", "src", "main.txt")], ["other.txt", at("users", "other", "notes.txt")], ["cookies.txt", join(home, "Library", "Cookies", "x")]] as const) {
    linkSync(other, join(game, name));
    assert.equal(code(disk().see(other)), "closed", "by its own name");
  }
  assert.deepEqual(sentAll(disk(), game), ["cookies.txt", "key.txt", "other.txt", "relay.txt", "rock.txt"]);
});

test("a second name of a dot file of the home folder stays closed wherever it lies", t => {
  const { put, disk, game } = computer(t), name = join(game, "sub", "net.txt");
  put("users/me/work/game/sub/a.txt");
  const { print } = seen(disk(), join(game, "rock.txt"));
  linkSync(put("users/me/.netrc", "closed"), name);
  assert.deepEqual(disk().see(name), refusal("closed"));
  assert.deepEqual(disk().list(game, false), refusal("closed"));
  assert.equal(code(disk().open({ real: name, print, within: game, secrets: false })), "closed");
});

test("a second name of a key or a sign-in stays closed wherever it lies", t => {
  const kept = [".ssh/id_made_up", ".ssh/config", ".gnupg/private-keys-v1.d/a.key", ".aws/credentials", ".azure/tokens.json", ".kube/config", ".docker/config.json", ".docker/contexts/meta/a/meta.json",
    ".config/gh/hosts.yml", ".config/gcloud/legacy_credentials/me/adc.json", ".claude/.credentials.json", ".codex/auth.json", ".gemini/oauth_creds.json", ...mac ? ["Library/Keychains/a/keychain.db"] : []];
  for (const path of [...kept.map(path => `users/me/${path}`), "data/relay.txt", "data/a/b/log.txt", "codex/auth.json"]) {
    const { put, at, disk, game } = computer(t), name = join(game, "sub", "note.txt");
    put("users/me/work/game/sub/a.txt");
    const { print } = seen(disk(), join(game, "rock.txt"));
    linkSync(put(path, "closed"), name);
    assert.deepEqual(disk().see(name), refusal("closed"), path);
    assert.deepEqual(disk().list(game, false), refusal("closed"), path);
    assert.equal(code(disk().open({ real: name, print, within: game, secrets: false })), "closed", path);
    const survey = disk().survey(game, 5_000);
    assert.ok(survey.ok);
    assert.deepEqual([survey.closed, survey.files], [[["sub", "note.txt"]], 2], path);
    // It was replaced since then. What it held before has lost its closed place, and this name is the only one.
    renameSync(put("new"), at(path));
    assert.equal(code(disk().see(name)), "ok", path);
  }
});

test("reading the places of keys has limits, and what lies on top in them comes first", t => {
  const { put, disk, game } = computer(t), link = (path: string) => { const name = join(game, path.replaceAll("/", "-")); linkSync(put(`users/me/${path}`), name); return name; };
  const deep = link(".aws/a/b/c/key"), deeper = link(".aws/a/b/c/d/key"), top = link(".kube/config"), cached = link(".kube/cache/a/b");
  assert.deepEqual([deep, deeper, top, cached].map(path => code(disk().see(path))), ["closed", "ok", "closed", "closed"]);
  // A large folder uses up the number of its own place only, and only after the files beside it.
  for (let n = 0; n < 5; n++) put(`users/me/.kube/cache/${n}`);
  assert.deepEqual([deep, top, cached].map(path => code(disk({ keys: { entries: 3 } }).see(path))), ["ok", "closed", "ok"]);
  assert.equal(code(disk({ keys: { entries: 4 } }).see(deep)), "closed");
  // One folder that goes deep does not come before the one beside it.
  const beside = ["p", "q"].map(name => { for (let n = 0; n < 3; n++) put(`users/me/.gnupg/${name}/sub/${n}`); return link(`.gnupg/${name}/key`); });
  assert.deepEqual(beside.map(path => code(disk({ keys: { entries: 6 } }).see(path))), ["closed", "closed"]);
  // Without any time nothing is known by its number, and the rest works.
  assert.equal(code(disk({ keys: { time: -1 } }).see(top)), "ok");
  assert.equal(code(disk({ keys: { time: -1 } }).see(join(game, "rock.txt"))), "ok");
  // More than the most in one place, and the one after it is read all the same.
  for (let n = 0; n < keyLimits.entries + 10; n++) put(`users/me/.docker/many/${n}`);
  const last = link(".config/gcloud/key");
  assert.equal(code(disk().see(last)), "closed");
});

test("the time to read the places of keys is for all of them together", t => {
  const { put, disk, game } = computer(t), name = join(game, "note.txt");
  for (let n = 0; n < 4; n++) put(`users/me/.gnupg/${n}`);
  linkSync(put("users/me/.aws/key"), name);
  // Each look at the clock takes a millisecond here. The key is the seventh entry, and no place has more than four.
  const after = (time: number) => {
    let now = 0;
    const clock = t.mock.method(Date, "now", () => now++), made = disk({ keys: { time } });
    clock.mock.restore();
    return code(made.see(name));
  };
  assert.deepEqual([after(5), after(20)], ["ok", "closed"]);
});

test("a link in a place of keys is not followed, and a place that is a link is", t => {
  const { home, put, at, disk, game } = computer(t);
  put("apart/key");
  put("users/me/work/dots/config");
  symlinkSync(at("apart"), join(home, ".aws"));
  symlinkSync(join(home, "work", "dots", "config"), join(home, ".ssh", "config"));
  linkSync(at("apart", "key"), join(game, "a.txt"));
  linkSync(join(home, "work", "dots", "config"), join(game, "b.txt"));
  assert.deepEqual(["a.txt", "b.txt"].map(name => code(disk().see(join(game, name)))), ["closed", "ok"]);
});

test("the secret check reads a file with a second name too", t => {
  const { home, put, disk, game } = computer(t);
  linkSync(put("users/me/.config/tool/made_up", `x ${madeUpToken}`), join(game, "note.txt"));
  assert.equal(code(readAll(disk(), decided(disk(), join(game, "note.txt"), game, true))), "secret");
  // By the name under which it is sent.
  linkSync(join(home, "work", "game-keys", "rock.txt"), join(game, "server.pem"));
  assert.deepEqual(disk().list(game, true), refusal("secret", { names: [["server.pem"]], secrets: ["a private key file"] }));
});

test("a file that changes through its other name is refused", t => {
  const { at, put, disk, game } = computer(t), path = put("users/me/work/game/large.bin", Buffer.alloc(2 * piece, "x ")), other = at("other.bin");
  linkSync(path, other);
  const file = () => {
    const list = disk().list(game, true);
    assert.ok(list.ok);
    return { real: path, print: (list.rows.find(({ parts }) => parts[0] === "large.bin") as SeenFile).print, within: game, secrets: true };
  };
  // Between the list and the reading, with the old size and times.
  const old = file(), { atime, mtime } = statSync(path);
  moment();
  writeFileSync(other, Buffer.alloc(2 * piece, "y "));
  utimesSync(other, atime, mtime);
  // Only the number of pieces: to show 8 MB as a difference takes all the memory there is.
  const late = readAll(disk(), old);
  assert.deepEqual([code(late), late.pieces.length], ["changed", 0]);
  // times: of the file before the change.
  type Times = { atime: Date; mtime: Date };
  for (const [what, change] of [
    ["the same size", () => writeFileSync(other, Buffer.alloc(2 * piece, "z "))],
    ["the same size and the old times", ({ atime, mtime }: Times) => { writeFileSync(other, Buffer.alloc(2 * piece, "z ")); utimesSync(other, atime, mtime); }],
    ["a new name", () => linkSync(path, at("fourth.bin"))],
    ["longer", () => writeFileSync(other, "more", { flag: "a" })], ["shorter", () => truncateSync(other, piece)]
  ] as const) {
    writeFileSync(other, Buffer.alloc(2 * piece, "x "));
    const now = file(), times = statSync(path);
    moment();
    assert.equal(code(readAll(disk(), now, count => { if (count === 1) change(times); })), "changed", what);
  }
  // One name more is a change of the file too.
  const before = file();
  moment();
  linkSync(path, at("third.bin"));
  assert.equal(code(disk().open(before)), "changed");
});

test("a local clone and its original can both be sent, though they share files", t => {
  const { root, home, put, disk } = computer(t), work = join(home, "work"), first = join(work, "first"), second = join(work, "second");
  // A made-up repository, without any setting of the user.
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=made up", "-c", "user.email=made-up@example.com", "-c", "commit.gpgsign=false", ...args],
    { stdio: "pipe", env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(root, "none") } });
  git("init", "--quiet", "--template=", first);
  put("users/me/work/first/a.txt", "one");
  git("-C", first, "add", "a.txt");
  git("-C", first, "commit", "--quiet", "-m", "a change");
  const alone = sentAll(disk(), first), objects = alone.filter(path => /^\.git\/objects\/..\//.test(path));
  git("clone", "--quiet", "--local", "--template=", first, second);
  assert.equal(objects.length, 3);
  for (const path of objects) assert.equal(statSync(join(second, path)).nlink, 2, path);
  assert.deepEqual(sentAll(disk(), first), alone);
  const cloned = sentAll(disk(), second);
  for (const path of ["a.txt", ...objects]) assert.ok(cloned.includes(path), path);
});

test("a tree of packages that shares files with a store is sent, and its links are left out", t => {
  const { put, disk, game } = computer(t), kept = put("users/me/store/v3/files/ab/cdef", "module.exports = 1;"), names = ["one", "two"];
  const inner = (name: string) => ["node_modules", ".pnpm", `${name}@1.0.0`, "node_modules", name];
  for (const name of names) {
    mkdirSync(join(game, ...inner(name)), { recursive: true });
    linkSync(kept, join(game, ...inner(name), "index.js"));
    symlinkSync(join(...inner(name).slice(1)), join(game, "node_modules", name));
  }
  assert.equal(statSync(kept).nlink, 3);
  assert.deepEqual(sentAll(disk(), game), [...names.map(name => [...inner(name), "index.js"].join("/")), "rock.txt"]);
  const list = disk().list(game, true);
  assert.deepEqual(list.ok && list.left, names.map(name => ({ parts: ["node_modules", name], reason: "link" })));
});

test("in a folder a file of another drive is refused", t => {
  const { put, disk, game } = computer(t), path = put("users/me/work/game/note.txt");
  // No second drive is made here. What the system says about the file is changed instead.
  const moved = disk({ stat: (stats, at) => { if (at === null || at === path) stats.dev += 1n; return stats; } });
  const print = decided(disk(), path, game);
  assert.equal(code(moved.open({ ...print, print: { ...print.print, device: print.print.device + 1n } })), mac ? "not_local" : "other_device");
  const opened = disk({ stat: (stats, at) => { if (at === null) stats.dev += 1n; return stats; } });
  assert.equal(code(opened.open({ ...print, print: { ...print.print, device: print.print.device + 1n } })), "other_device");
  assert.deepEqual(moved.list(game, true), refusal("other_device", { names: [["note.txt"]] }));
  if (mac) assert.equal(code(openDisk({ places: computer(t).places, mounts: [] }).see(path)), "not_local");
});

test("a file outside the folder that has to hold it is not opened", t => {
  const { home, at, disk, game } = computer(t), beside = join(home, "work", "game-keys", "rock.txt");
  assert.equal(code(disk().open(decided(disk(), beside, game))), "changed");
  symlinkSync(game, at("way"));
  const file = decided(disk(), join(game, "rock.txt"), game);
  assert.equal(code(disk().open({ ...file, real: at("way", "rock.txt") })), "changed");
  assert.equal(code(disk().open({ ...file, within: at("way") })), "changed");
  assert.equal(code(disk().open({ ...file, real: join(home, ".ssh", "id_made_up") })), "closed");
  assert.equal(code(disk().next()), "failed");
});

test("a folder is listed with its empty folders, and what a system makes is counted", t => {
  const { put, disk, game } = computer(t);
  for (const name of [".DS_Store", "a/Thumbs.db", "a/._rock.txt", "a/Icon\r"]) put(`users/me/work/game/${name}`);
  put("users/me/work/game/a/b/deep.txt", "1234");
  mkdirSync(join(game, "empty"));
  const list = disk().list(game, true);
  assert.ok(list.ok);
  assert.deepEqual(list.rows.map(({ kind, parts }) => [kind, ...parts]), [["folder", "a"], ["folder", "a", "b"], ["file", "a", "b", "deep.txt"], ["folder", "empty"], ["file", "rock.txt"]]);
  assert.deepEqual([list.bytes, list.leftOut], [10n, 4]);
  assert.equal(code(disk().list(join(game, "rock.txt"), true)), "kind");
});

test("one thing that cannot be sent refuses the whole folder", t => {
  const { disk, put, at, game } = computer(t);
  const refused = (path: string, make: () => void, answer: ReturnType<typeof refusal>, secrets = true) => {
    make();
    assert.deepEqual(disk().list(game, secrets), answer, path);
    rmSync(join(game, path), { recursive: true });
    assert.ok(disk().list(game, secrets).ok);
  };
  const inGame = (path: string, content?: string) => () => { put(`users/me/work/game/${path}`, content); };
  refused("way:", () => symlinkSync(at("outside"), join(game, "way:")), refusal("name", { names: [["way:"]] }));
  refused("tree", () => { mkdirSync(join(game, "tree")); symlinkSync(at("outside"), join(game, "tree", ".ssh")); }, refusal("closed"));
  refused("pipe", () => pipe(join(game, "pipe")), refusal("not_plain", { names: [["pipe"]] }));
  refused("a:b", inGame("a:b"), refusal("name", { names: [["a:b"]] }));
  refused("nul.txt", inGame("nul.txt"), refusal("name", { names: [["nul.txt"]] }));
  refused("tree", inGame("tree/.git/x/.ssh/key"), refusal("closed"));
  refused("keys", inGame("keys/.ssh/x"), refusal("closed"));
  refused(".env", inGame(".env"), refusal("secret", { names: [[".env"]], secrets: ["a file with settings that are often secret"] }));
  refused("ID_RSA", inGame("ID_RSA"), refusal("secret", { names: [["ID_RSA"]], secrets: ["a private key file"] }));
  inGame(".env")();
  assert.ok(disk().list(game, false).ok);
  // Only a disk that tells the two apart can hold both.
  if (!existsSync(join(game, "ROCK.txt"))) refused("ROCK.txt", inGame("ROCK.txt"), refusal("same_name", { names: [["ROCK.txt"], ["rock.txt"]] }), false);
  put(`users/me/work/game/${Array(64).fill("d").join("/")}/x`);
  assert.equal(code(disk().list(game, false)), "name");
});

test("a home folder is not listed, nor what is around or beside it", t => {
  const { root, home, at, disk } = computer(t);
  for (const path of [home, at("users"), root, "/"]) assert.deepEqual(disk().list(path, true), refusal("closed"), path);
  // This one holds a checkout by its number only.
  symlinkSync(join(home, "work"), join(home, ".moved"));
  assert.deepEqual(disk().list(join(home, "work"), true), refusal("closed"));
});

test("a folder that changes while it is listed is refused", t => {
  const { at, put, disk, game } = computer(t);
  put("users/me/work/game/sub/rock.txt");
  put("outside/other.txt");
  let done = false;
  const swapped = disk({ stat(stats, path) {
    if (path === join(game, "sub") && !done) { done = true; renameSync(join(game, "sub"), at("aside")); symlinkSync(at("outside"), join(game, "sub")); }
    return stats;
  } });
  assert.equal(code(swapped.list(game, true)), "changed");
});

test("a swap above the listed folder brings no name out of another one", t => {
  for (const moment of ["found", "entered", "standing"] as const) {
    const { home, put, disk, game } = computer(t), a = join(game, "a"), listed = join(a, ".config");
    put("users/me/work/game/a/.config/x");
    put("users/me/.config/id_rsa");
    put("users/me/.config/customer-name.txt");
    let away = false, tried = 0;
    // The folder above the listed one becomes a link to the home folder, and turns back once names were read.
    const swap = () => { if (tried++) return; renameSync(a, join(game, "aside")); symlinkSync(home, a); away = true; };
    const back = () => { if (!away) return; rmSync(a); renameSync(join(game, "aside"), a); away = false; };
    let looks = 0, names = 0;
    const answer = disk({
      folder(path) { if (moment === "entered" && path === listed) swap(); },
      stat(stats, path) {
        if (path === listed && ++looks === { found: 1, entered: 0, standing: 2 }[moment]) swap();
        if (path && /id_rsa|customer/.test(path) && ++names === 2) back();
        return stats;
      }
    }).list(game, true);
    back();
    assert.equal(tried > 0, true, moment);
    assert.deepEqual(answer, refusal("changed"), moment);
    assert.ok(disk().list(game, true).ok);
  }
});

test("a swap above the listed folder tells nothing about a closed folder, also not that it is large", t => {
  const { home, at, put, disk, game } = computer(t), sub = join(game, "sub"), listed = join(sub, "in");
  put("users/me/work/game/sub/in/x");
  // The other folder has a link to the keys in it, and more names than fit.
  symlinkSync(join(home, ".ssh"), join(home, "work", "b"));
  mkdirSync(at("users", "me", "work", "other", "in"), { recursive: true });
  symlinkSync(join(home, ".ssh"), join(home, "work", "other", "in", "b"));
  for (const name of ["1", "2", "3", "4"]) put(`users/me/work/other/in/${name}`);
  for (const entries of [20_000, 5]) {
    let looks = 0;
    const answer = disk({ entries, stat(stats, path) {
      if (path === listed && ++looks === 2) { renameSync(sub, at("aside")); symlinkSync(join(home, "work", "other"), sub); }
      return stats;
    } }).list(game, false);
    rmSync(sub);
    renameSync(at("aside"), sub);
    assert.equal(looks > 1, true);
    assert.deepEqual(answer, refusal("changed"), String(entries));
  }
});

test("a swap of a folder above between two looks tells nothing about a file in a closed place", t => {
  const { home, at, put, disk, game } = computer(t), sub = join(game, "sub"), path = put("users/me/work/game/sub/in/id_made_up");
  put("users/me/.ssh/in/id_made_up", "a key");
  mkdirSync(join(home, ".aws", "in"), { recursive: true });
  const results = new Map<string, string[]>();
  // How often a folder on the way is looked at before it is swapped. In .aws there is no such file.
  for (const target of [".ssh", ".aws"]) for (const moment of [1, 2, 3, 4, 5]) for (const returns of [true, false]) {
    let looks = 0, away = false;
    const back = () => { if (away) { rmSync(sub); renameSync(at("aside"), sub); away = false; } };
    const swapped = disk({ stat(stats, seenPath) {
      if (seenPath?.startsWith(sub) && ++looks === moment) { renameSync(sub, at("aside")); symlinkSync(join(home, target), sub); away = true; }
      else if (returns && seenPath === path) back();
      return stats;
    } });
    const answer = swapped.see(path), what = `${target} ${moment} ${returns}`;
    back();
    // The right file, or nothing. Never the size of the key, and the same answer whether it is there.
    if (answer.ok) assert.equal(answer.print.size, 9n, what); else assert.ok(["changed", "closed"].includes(answer.code), `${what} ${answer.code}`);
    results.set(`${moment} ${returns}`, [...results.get(`${moment} ${returns}`) ?? [], code(answer)!]);
  }
  for (const [what, [there, absent]] of results) assert.equal(there, absent, what);
  assert.ok([...results.values()].flat().includes("changed"));
});

test("what changes after the way was followed is told as a change, whatever is there now", t => {
  const { home, at, put, disk, game } = computer(t), rock = join(game, "rock.txt"), aside = at("aside");
  const after = (work: () => void) => { const answer = disk({ resolved: work }).see(rock); rmSync(rock, { force: true }); renameSync(aside, rock); return answer; };
  // Gone, another file, and a link into a closed place where something is or not.
  assert.deepEqual(after(() => renameSync(rock, aside)), refusal("changed"));
  assert.deepEqual(after(() => { renameSync(rock, aside); put("users/me/work/game/rock.txt", "another"); }), refusal("changed"));
  for (const name of ["id_made_up", "nothing"]) assert.deepEqual(after(() => { renameSync(rock, aside); symlinkSync(join(home, ".ssh", name), rock); }), refusal("changed"), name);
  // Also while the folders of the found path are walked once more.
  let ready = false;
  const late = disk({ resolved() { ready = true; }, stat(stats, path) { if (ready && path === game) { ready = false; renameSync(rock, aside); } return stats; } }).see(rock);
  renameSync(aside, rock);
  assert.deepEqual(late, refusal("changed"));
  // The same for a folder on the way, right after the look at it.
  const sub = join(game, "sub"), path = put("users/me/work/game/sub/in/x");
  mkdirSync(join(home, ".ssh", "in"));
  for (const name of ["in", "nothing", "id_made_up"]) {
    let done = false;
    const answer = disk({ stat(stats, seenPath) { if (seenPath === sub && !done) { done = true; renameSync(sub, aside); symlinkSync(join(home, ".ssh", name), sub); } return stats; } }).see(path);
    rmSync(sub);
    renameSync(aside, sub);
    assert.deepEqual(answer, refusal("changed"), name);
  }
  // A file is no folder. That was so before.
  assert.equal(code(disk().see(join(rock, "x"))), "missing");
});

test("a locked folder in a closed place gives the same answer as none", t => {
  const { home, at, put, disk, game } = computer(t), sub = join(game, "sub"), path = put("users/me/work/game/sub/in/x"), aside = at("aside");
  const file = decided(disk(), path, game), locked = join(home, ".ssh", "locked");
  mkdirSync(join(home, ".ssh", "free", "in"), { recursive: true });
  mkdirSync(locked);
  chmodSync(locked, 0);
  // The folder of the test could not be removed otherwise.
  try {
    for (const name of ["locked", "free", "nothing"]) for (const [what, work] of [
      ["see", (from: ReturnType<typeof disk>) => from.see(path)], ["open", (from: ReturnType<typeof disk>) => from.open(file)], ["list", (from: ReturnType<typeof disk>) => from.list(game, false)]] as const) {
      let done = false;
      const swap = () => { done = true; renameSync(sub, aside); symlinkSync(join(home, ".ssh", name), sub); };
      const answer = work(disk({ stat(stats, seenPath) { if (seenPath === sub && !done) swap(); return stats; } }));
      rmSync(sub);
      renameSync(aside, sub);
      assert.deepEqual(answer, refusal("changed"), `${what} ${name}`);
    }
  } finally { chmodSync(locked, 0o700); }
});

test("a folder that moves while a link in it is followed is judged where it is", t => {
  const { home, put, disk, game } = computer(t), sub = join(game, "sub"), link = join(sub, "l"), there = join(home, "sub");
  put("users/me/work/game/sub/x");
  put("users/me/.there/x");
  for (const name of [".there", ".nothing"]) {
    symlinkSync(join("..", name, "x"), link);
    let done = false;
    const answer = disk({ stat(stats, path) { if (path === link && !done) { done = true; renameSync(sub, there); } return stats; } }).see(link);
    renameSync(there, sub);
    rmSync(link);
    assert.deepEqual(answer, refusal("closed"), name);
  }
  // A way that ends with .. ends in the folder above, with the number of that one.
  symlinkSync("..", link);
  assert.equal(seen(disk(), link).real, game);
});

test("a link is read in the folder that the child stands in", t => {
  const { home, at, put, disk, game } = computer(t), sub = join(game, "sub"), link = join(sub, "l");
  put("users/me/work/game/sub/x");
  symlinkSync("x", link);
  mkdirSync(at("outside"));
  symlinkSync(join(home, ".ssh", "id_made_up"), at("outside", "l"));
  let done = false;
  const answer = disk({ stat(stats, path) { if (path === link && !done) { done = true; renameSync(sub, at("aside")); symlinkSync(at("outside"), sub); } return stats; } }).see(link);
  // It moved, and it is told where it is now. The other link of that name has no say.
  assert.equal(answer.ok && answer.real, at("aside", "x"));
});

test("the top of a drive that is closed by its number closes what is on it", t => {
  const { home, disk, game } = computer(t);
  assert.equal(code(disk().see(join(game, "nothing"))), "missing");
  symlinkSync("/", join(home, ".all"));
  for (const name of ["nothing", "rock.txt"]) assert.deepEqual(disk().see(join(game, name)), refusal("closed"));
});

test("each folder of a found path has to be the one that was looked at", t => {
  const { at, put, disk, game } = computer(t), sub = join(game, "sub"), path = put("users/me/work/game/sub/in/x");
  put("outside/in/x");
  let ready = false, away = false;
  // The folder becomes a link to another drive between the look and the step into it.
  const answer = disk({ resolved() { ready = true; }, stat(stats, seenPath) {
    if (ready && !away && seenPath === sub) { away = true; renameSync(sub, at("aside")); symlinkSync(at("outside"), sub); return stats; }
    return away ? Object.assign(Object.create(Object.getPrototypeOf(stats) as object), stats, { dev: 99n }) as typeof stats : stats;
  } }).see(path);
  assert.equal(away, true);
  assert.deepEqual(answer, refusal("changed"));
});

test("a listed folder is the one that was found, and nothing changes in it meanwhile", t => {
  const { home, at, put, disk, game } = computer(t), sub = join(game, "sub");
  put("users/me/work/game/sub/1");
  put("users/me/work/game/sub/2");
  // The folder .ssh itself comes in its place, with no link.
  const moved = disk({ folder(path) { if (path === sub) { renameSync(sub, at("aside")); renameSync(join(home, ".ssh"), sub); } } }).list(game, false);
  renameSync(sub, join(home, ".ssh"));
  renameSync(at("aside"), sub);
  assert.deepEqual(moved, refusal("changed"));
  assert.deepEqual(disk({ entries: 3 }).list(game, false), refusal("too_many"));
  // A name comes in while it is read. That counts before any other reason to stop.
  for (const entries of [3, 20_000]) {
    let done = false;
    assert.deepEqual(disk({ entries, stat(stats, path) { if (path && path !== sub && path.startsWith(sub) && !done) { done = true; put(`users/me/work/game/sub/new-${entries}`); } return stats; } }).list(game, false), refusal("changed"), String(entries));
    assert.equal(done, true);
  }
});

test("a home that is reached through a link stays open, and what is closed in it stays closed", t => {
  const { home, at, places } = computer(t);
  symlinkSync(home, at("users", "known"));
  symlinkSync(at("users"), at("all"));
  for (const [usual, made] of [[at("users", "known"), { home: at("users", "known"), homes: [at("users")] }], [at("all", "me"), { home: at("all", "me"), homes: [at("all")] }]] as const) {
    const disk = openDisk({ places: { ...places, ...made, homes: [...made.homes] }, mounts: ["/"] });
    for (const way of [usual, home]) {
      assert.equal(seen(disk, join(way, "work", "game", "rock.txt")).real, join(home, "work", "game", "rock.txt"), way);
      assert.ok(disk.list(join(home, "work", "game"), true).ok);
      for (const path of [join(way, ".ssh", "id_made_up"), join(way, ".ssh", "nothing"), join(way, "..", "other", "notes.txt")]) assert.equal(code(disk.see(path.replace("/me/../", "/").replace("/known/../", "/"))), "closed", path);
      assert.equal(code(disk.list(home, true)), "closed");
    }
  }
});

test("a folder that is closed by its number only is not listed, and no file in it is opened", t => {
  const { home, at, put, disk, game } = computer(t), key = put("vault/key.txt"), file = decided(disk(), key, null);
  put("users/me/work/game/kept/x");
  assert.equal(code(disk().open(file)), "ok");
  assert.ok(disk().list(game, true).ok);
  // Names with a dot in the home folder close what they lead to. Neither place says so in its text.
  symlinkSync(at("vault"), join(home, ".kept"));
  symlinkSync(join(game, "kept"), join(home, ".also"));
  assert.deepEqual(disk().open(file), refusal("closed"));
  assert.deepEqual(disk().list(game, true), refusal("closed"));
});

test("the folder that has to hold a file may not be a link for a moment either", t => {
  const { at, disk, game } = computer(t), file = decided(disk(), join(game, "rock.txt"), game);
  let looks = 0;
  // The file was found already. The folder is itself again before the opening.
  const swapped = disk({
    stat(stats, path) { if (path === file.real && ++looks === 1) { renameSync(game, at("aside")); symlinkSync(at("aside"), game); } return stats; },
    beforeOpen() { rmSync(game); renameSync(at("aside"), game); }
  });
  assert.deepEqual(swapped.open(file), refusal("changed"));
  assert.equal(looks, 1);
});

test("a folder with too many things in it is refused", t => {
  const { put, disk, game } = computer(t);
  put("users/me/work/game/a/b.txt");
  assert.ok(disk({ entries: 3 }).list(game, true).ok);
  assert.deepEqual(disk({ entries: 2 }).list(game, true), refusal("too_many"));
  assert.equal(transferLimits.entries, 20_000);
});

test("the secret check looks at the bytes that are sent, also on the border of two pieces", t => {
  const { put, disk, game } = computer(t);
  const check = (content: string | Buffer, name = "note.txt", secrets = true) => {
    const file = put(`users/me/work/game/${name}`, content);
    return readAll(disk(), decided(disk(), file, game, secrets));
  };
  const hit = refusal("secret", { names: [["note.txt"]], secrets: [tokenKind] });
  assert.deepEqual(check(`use ${madeUpToken} here`), { ...hit, pieces: [] });
  assert.ok(!JSON.stringify(check(madeUpToken)).includes(madeUpToken.slice(4, 12)));
  assert.equal(code(check(madeUpToken, "note.txt", false)), "ok");
  // Half of it at the end of the first piece, half at the start of the second.
  for (const before of [2, 12, 22]) {
    const content = Buffer.concat([Buffer.alloc(piece - before, "x "), Buffer.from(` ${madeUpToken} `), Buffer.alloc(100, "y ")]);
    const answer = check(content);
    assert.deepEqual([code(answer), answer.pieces.length], ["secret", 1], String(before));
  }
  // A full second piece is read into the same memory as the first one.
  const full = check(Buffer.concat([Buffer.alloc(piece - 12, "x "), Buffer.from(` ${madeUpToken} `), Buffer.alloc(piece, "y ")]));
  assert.deepEqual([code(full), full.pieces.length], ["secret", 1]);
  for (const text of [Buffer.from(`\ufeffuse ${madeUpToken}`, "utf16le"), Buffer.from(`use ${madeUpToken}`, "utf16le").swap16(), Buffer.concat([Buffer.from("x"), Buffer.from(madeUpToken, "utf16le")])]) {
    assert.equal(code(check(text)), "secret");
    assert.equal(code(check(Buffer.concat([Buffer.alloc(piece - 31, 0x20), text]))), "secret");
  }
  // At the very end of the file, in both orders, with and without a mark at the start, and at an odd place.
  const ends = { "a password or key in quotes": 'pass' + 'word="123456789012"', [tokenKind]: madeUpToken.slice(0, 24), "an AWS key id": "AK" + "IA" + "ABCDEFGHIJKLMNOP", "a Google API key": "AI" + "za" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ012345678" };
  for (const [kind, text] of Object.entries(ends)) for (const start of ["\ufeff", ""]) for (const swap of [false, true]) for (const before of ["", "x"]) {
    const wide = Buffer.from(`${start} ${text}`, "utf16le"), answer = check(Buffer.concat([Buffer.from(before), swap ? wide.swap16() : wide]));
    assert.deepEqual([code(answer), answer.pieces.length, "secrets" in answer && answer.secrets], ["secret", 0, [kind]], `${kind} ${swap} ${before}`);
  }
  assert.equal(code(check("nothing here")), "ok");
  assert.equal(code(check("nothing here", ".npmrc")), "secret");
  assert.equal(code(check("nothing here", ".ENV.local")), "secret");
  assert.equal(code(check("nothing here", ".env.example")), "ok");
  // The name comes from the disk and not from the link that was given.
  const secret = put("users/me/work/game/server.pem", "nothing here");
  symlinkSync(secret, join(game, "harmless.txt"));
  assert.equal(code(disk().open(decided(disk(), join(game, "harmless.txt"), game, true))), "secret");
});

test("a secret that is written after the look and before the reading is not sent", t => {
  const { put, disk, game } = computer(t), path = put("users/me/work/game/note.txt", "harmless ".repeat(10));
  const file = decided(disk(), path, game, true);
  writeFileSync(path, ` ${madeUpToken}`.padEnd(90));
  // Even when the service would decide about the file as it is now.
  const answer = readAll(disk(), { ...file, print: seen(disk(), path).print });
  assert.deepEqual([code(answer), answer.pieces.length], ["secret", 0]);
  // And when it is written while the file is read.
  const large = put("users/me/work/game/large.bin", Buffer.alloc(2 * piece, "x "));
  const during = readAll(disk(), decided(disk(), large, game, true), count => {
    if (count === 1) writeFileSync(large, Buffer.concat([Buffer.alloc(piece, "x "), Buffer.from(` ${madeUpToken} `.padEnd(piece))]));
  });
  assert.deepEqual([code(during), during.pieces.length], ["secret", 1]);
});

test("small pieces are put together before they are checked", () => {
  const check = secretCheck();
  assert.deepEqual(madeUpToken.split("").flatMap(letter => check(Buffer.from(letter))).slice(-1), [tokenKind]);
  const far = secretCheck();
  assert.deepEqual(far(Buffer.from(madeUpToken.slice(0, 12))), []);
  assert.deepEqual(far(Buffer.alloc(overlap, " ")), []);
  assert.deepEqual(far(Buffer.from(madeUpToken.slice(12))), []);
});

test("what a link out of the approved folders leads to is not looked at", t => {
  const { home, put, disk, game } = computer(t), art = join(home, "work", "art"), way = join(game, "way"), looked: string[] = [];
  put("users/me/work/art/in/x");
  const from = disk({ stat(stats, path) { if (path) looked.push(path); return stats; } });
  for (const target of [join(art, "in", "x"), join(art, "nothing"), join("..", "art", "in"), join("..", "art", "nothing")]) {
    symlinkSync(target, way);
    looked.length = 0;
    for (const path of [way, join(way, "x")]) assert.deepEqual(from.see(path, [game]), refusal("leads_out"), target);
    assert.ok(looked.includes(way));
    assert.deepEqual(looked.filter(path => path.startsWith(art)), []);
    rmSync(way);
  }
  // Without a link nothing changes, and a path in no approved folder is looked at as before.
  assert.ok(from.see(join(game, "rock.txt"), [game]).ok);
  assert.equal(code(from.see(join(art, "nothing"), [game])), "missing");
});

test("links in a folder are left out and named, and nothing behind them is looked at", t => {
  const { home, at, put, disk, game } = computer(t), looked: string[] = [];
  put("outside/secret.txt");
  put("users/me/work/game/sub/a.txt", "12");
  for (const [to, ...path] of [[at("outside", "secret.txt"), "file"], [at("outside"), "folder"], [at("nothing"), "gone"], [join(home, ".ssh"), "keys"], ["rock.txt", "inside"], ["..", "sub", "up"], [at("data"), "sub", ".git"], [game, "sub", "._way"]])
    symlinkSync(to!, join(game, ...path));
  const list = disk({ stat(stats, path) { if (path) looked.push(path); return stats; } }).list(game, true);
  assert.ok(list.ok);
  assert.deepEqual(list.rows.map(({ parts }) => parts.join("/")), ["rock.txt", "sub", "sub/a.txt"]);
  assert.deepEqual(list.left, [["file"], ["folder"], ["gone"], ["inside"], ["keys"], ["sub", "._way"], ["sub", ".git"], ["sub", "up"]].map(parts => ({ parts, reason: "link" })));
  assert.deepEqual([list.bytes, list.leftOut, holdsGit(list.rows)], [8n, 0, false]);
  // Neither by the way through a link nor at the place where it leads.
  assert.ok(looked.length > 5 && !looked.some(path => [at("outside"), join(home, ".ssh"), join(game, "folder") + "/"].some(start => path.startsWith(start))));
  // The link itself, or one above, as before.
  assert.equal(code(disk().list(join(game, "folder"), true)), "changed");
  assert.equal(code(disk().see(join(game, "keys"))), "closed");
});

test("a folder with only links is an empty one, and more than can be named refuse it", t => {
  const { home, disk } = computer(t), many = join(home, "work", "many");
  mkdirSync(many);
  assert.ok(disk().list(many, true).ok);
  for (let at = 0; at < transferLimits.left; at++) symlinkSync("nothing", join(many, `l${at}`));
  const list = disk().list(many, true);
  assert.ok(list.ok);
  assert.deepEqual([list.rows, list.bytes, list.left.length], [[], 0n, transferLimits.left]);
  // They count like every other name.
  assert.equal(code(disk({ entries: transferLimits.left - 1 }).list(many, true)), "too_many");
  symlinkSync("nothing", join(many, "one-more"));
  assert.deepEqual(disk().list(many, true), refusal("too_many_left"));
});

test("a file or folder that became a link after the list is not read", t => {
  for (const what of ["file", "folder", "between"] as const) {
    const { at, put, disk, game } = computer(t);
    put("outside/a.txt", "12");
    put("users/me/work/game/sub/a.txt", "12");
    const list = disk().list(game, false);
    assert.ok(list.ok);
    const row = list.rows.find(({ parts }) => parts.length === 2) as SeenFile, file = { real: join(game, "sub", "a.txt"), print: row.print, within: game, secrets: false };
    const swap = () => {
      const path = what === "folder" ? join(game, "sub") : file.real;
      renameSync(path, at("aside"));
      symlinkSync(what === "folder" ? at("outside") : at("outside", "a.txt"), path);
    };
    if (what !== "between") swap();
    const read = readAll(disk(what === "between" ? { beforeOpen: swap } : {}), file);
    assert.deepEqual([read.ok, code(read), read.pieces], [false, "changed", []], what);
  }
});

test("a .git folder goes with the folder around it, and only so", t => {
  const { put, disk, game, home, root } = computer(t);
  put("users/me/work/game/.git/config", "a config");
  put("users/me/work/game/.git/hooks/pre-commit", "a hook");
  put("users/me/work/game/sub/.GIT/HEAD", "a head");
  put("users/me/work/game/.git/modules/x/.git/y", "deep");
  const list = disk().list(game, true);
  assert.ok(list.ok);
  assert.deepEqual(list.rows.flatMap(row => row.kind === "file" ? [row.parts.join("/")] : []), [".git/config", ".git/hooks/pre-commit", ".git/modules/x/.git/y", "rock.txt", "sub/.GIT/HEAD"]);
  assert.deepEqual([holdsGit(list.rows), list.left], [true, []]);
  for (const row of list.rows) if (row.kind === "file") {
    const file = { real: join(game, ...row.parts), print: row.print, within: game, secrets: true }, inGit = row.parts.some(isGit);
    if (inGit) {
      assert.equal(code(disk().open(file)), "closed", "without the mark");
      for (const within of [null, join(home, "work", "game-keys"), join(game, ".git")]) if (!(within?.endsWith(".git") && row.parts[0] !== ".git")) assert.equal(code(disk().open({ ...file, within, git: true })), "closed", String(within));
    }
    assert.ok(readAll(disk(), { ...file, ...inGit && { git: true as const } }).ok, row.parts.join("/"));
  }
  // Named by itself it stays closed, with everything in it.
  for (const path of [join(game, ".git"), join(game, ".git", "config"), join(game, ".git", "nothing"), join(game, "sub", ".git")]) assert.deepEqual(disk().see(path), refusal("closed"));
  for (const path of [join(game, ".git"), join(game, ".git", "hooks")]) assert.deepEqual(disk().list(path, false), refusal("closed"));
  // The mark opens nothing else.
  put("users/me/work/game/.git/.ssh/key");
  const print = seen(disk(), join(game, "rock.txt")).print;
  for (const [real, within] of [[join(game, ".git", ".ssh", "key"), game], [join(home, ".ssh", "id_made_up"), home], [join(root, "data", "relay.txt"), root]] as const)
    assert.equal(code(disk().open({ real, print, within, secrets: false, git: true })), "closed", real);
});

test("a .git that is a file is left out and named, and never read", t => {
  const { put, disk, game } = computer(t);
  put("users/me/work/game/tree/.git", "gitdir: x");
  put("users/me/work/game/tree/a.txt", "12");
  put("users/me/work/game/sub/.Git", "gitdir: y");
  const list = disk().list(game, true);
  assert.ok(list.ok);
  assert.deepEqual(list.rows.map(({ parts }) => parts.join("/")), ["rock.txt", "sub", "tree", "tree/a.txt"]);
  assert.deepEqual([list.left, list.bytes, holdsGit(list.rows)], [[{ parts: ["sub", ".Git"], reason: "git_pointer" }, { parts: ["tree", ".git"], reason: "git_pointer" }], 8n, false]);
  const { print } = seen(disk(), join(game, "rock.txt"));
  for (const git of [undefined, true] as const) assert.equal(code(disk().open({ real: join(game, "tree", ".git"), print, within: game, secrets: false, ...git && { git } })), "closed");
  rmSync(join(game, "tree", ".git"));
  pipe(join(game, "tree", ".git"));
  assert.equal(code(disk().list(game, true)), "not_plain");
});

test("the secret check looks into a .git folder as anywhere", t => {
  const { put, disk, game } = computer(t);
  put("users/me/work/game/.git/config", `url = https://${madeUpToken}@example.com`);
  const list = disk().list(game, true);
  assert.ok(list.ok);
  const row = list.rows.find(({ parts }) => parts.length === 2) as SeenFile, file = { real: join(game, ".git", "config"), print: row.print, within: game, git: true as const };
  assert.deepEqual([code(readAll(disk(), { ...file, secrets: true })), code(readAll(disk(), { ...file, secrets: false }))], ["secret", "ok"]);
  put("users/me/work/game/.git/.env");
  assert.equal(code(disk().list(game, true)), "secret");
  assert.ok(disk().list(game, false).ok);
});

test("in one folder a file with a second name goes, and a link to that name is left out", t => {
  const { at, disk, game } = computer(t);
  linkSync(join(game, "rock.txt"), at("again.txt"));
  symlinkSync(at("again.txt"), join(game, "way"));
  assert.deepEqual(sentAll(disk(), game), ["rock.txt"]);
  const list = disk().list(game, true);
  assert.deepEqual(list.ok && list.left, [{ parts: ["way"], reason: "link" }]);
});

// Not run on a Mac. A junction needs no rights on Windows.
test("a junction in a folder on Windows is left out and named", { skip: system !== "win32" }, t => {
  const { at, put, disk, game } = computer(t);
  put("outside/a.txt");
  symlinkSync(at("outside"), join(game, "way"), "junction");
  symlinkSync(at("data"), join(game, "shut"), "junction");
  const list = disk().list(game, true);
  assert.ok(list.ok);
  assert.deepEqual([list.rows.map(({ parts }) => parts), list.left.map(({ parts }) => parts)], [[["rock.txt"]], [["shut"], ["way"]]]);
});
