// The checks of a transfer on a real disk, in temporary folders. A swap between two steps
// is made by a hook at that very moment, so nothing here depends on luck.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { transferLimits } from "../dashboard/src/shared/transfer.js";
import { refusal } from "../src/dashboard/transfer/contract.js";
import { noLinkAnywhere, openDisk, provesNoLinks } from "../src/dashboard/transfer/disk.js";
import { overlap, secretCheck } from "../src/dashboard/transfer/secrets.js";
import { code, computer, decided, inode, mac, madeUpToken, readAll, seen, tokenKind } from "./ar7-kit.js";

const sha = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
const piece = transferLimits.piece;
// Some disks tell two changes apart only when a few milliseconds lie between them.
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
    const other = spawn("/bin/sh", ["-c", 'sleep 4; exec 3<>"$0"; sleep 1', path], { stdio: "ignore", detached: true });
    t.after(() => { try { process.kill(-other.pid!, "SIGKILL"); } catch { /* It has ended. */ } });
  } });
  const file = decided(disk(), path, game), started = Date.now();
  assert.equal(code(swapped.open(file)), "not_plain");
  assert.ok(Date.now() - started < 3_000, "The opening waited for the other end");
});

test("in a folder a file with a second name and one of another drive are refused", t => {
  const { at, put, disk, game } = computer(t), path = put("users/me/work/game/note.txt");
  linkSync(path, at("second"));
  assert.equal(seen(disk(), path).names, 2);
  assert.equal(code(disk().open(decided(disk(), path, game))), "second_name");
  // Allowed once by the operator, who was told about the second name.
  assert.equal(code(disk().open(decided(disk(), path, null))), "ok");
  assert.deepEqual(disk().list(game, true), refusal("second_name", { names: [["note.txt"]] }));
  rmSync(at("second"));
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
  refused("way", () => symlinkSync(at("outside"), join(game, "way")), refusal("link", { names: [["way"]] }));
  refused("pipe", () => pipe(join(game, "pipe")), refusal("not_plain", { names: [["pipe"]] }));
  refused("a:b", inGame("a:b"), refusal("name", { names: [["a:b"]] }));
  refused("nul.txt", inGame("nul.txt"), refusal("name", { names: [["nul.txt"]] }));
  refused("tree", inGame("tree/.git"), refusal("closed"));
  refused("tree", inGame("tree/.git/config"), refusal("closed"));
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
  for (const text of [Buffer.from(`\ufeffuse ${madeUpToken}`, "utf16le"), Buffer.from(`use ${madeUpToken}`, "utf16le").swap16(), Buffer.concat([Buffer.from("x"), Buffer.from(madeUpToken, "utf16le")])]) {
    assert.equal(code(check(text)), "secret");
    assert.equal(code(check(Buffer.concat([Buffer.alloc(piece - 31, 0x20), text]))), "secret");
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
