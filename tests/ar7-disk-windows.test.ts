// The disk code with a process that answers as Windows is thought to. It is a model on a Mac or Linux and no proof about Windows, which
// only tests/ar7-windows-check.ts on a real one gives. It is made after the one of the review.
// cwd() only repeats the text of chdir(), and the real path of a text is asked as a whole. How Node takes "./name" there is not known, so
// each test runs in every reading of it:
//   text: "./name" is put behind the text of cwd() first
//   open: "./name" goes from the folder that is open, and chdir() goes by the text
//   both: both go from the folder that is open
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs, { type BigIntStats } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { openReceived, type Hooks } from "../src/dashboard/transfer/disk.js";
import { code, computer, ownFolder } from "./ar7-kit.js";
import { need, receiver, top } from "./ar7-received-kit.js";

const readings = ["text", "open", "both"] as const;
type Reading = typeof readings[number];
const skip = process.platform === "win32";

const raw = { ...fs }, rawReal = fs.realpathSync.native;
// short: short names in full paths, each with the full path that it stands for. The list of a folder shows only the long one.
// listing: called with the full path right before the names of a folder are read, where the disk code has no hook of its own.
function likeWindows(t: Pick<TestContext, "after">, reading: Reading, root: string, short: Record<string, string> = {}, listing: (path: string) => void = () => {}) {
  const chdir = process.chdir.bind(process), cwd = process.cwd.bind(process);
  let text = cwd();
  const long = (path: string) => { for (const [one, other] of Object.entries(short)) if (path === one || path.startsWith(one + "/")) return other + path.slice(one.length); return path; };
  process.chdir = path => { const to = resolve(text, path); chdir(reading === "both" && !Object.keys(short).length ? path : long(to)); text = to; };
  process.cwd = () => text;
  const changed = fs as unknown as Record<string, unknown>, names = ["lstatSync", "statSync", "openSync", "opendirSync", "readdirSync", "readlinkSync", "mkdirSync", "unlinkSync", "rmdirSync"] as const;
  for (const name of names) changed[name] = (path: unknown, ...more: unknown[]) => {
    const go = raw[name] as (...given: unknown[]) => unknown;
    if (typeof path !== "string" || !text.startsWith(root) && !path.startsWith(root)) return go(path, ...more);
    const full = resolve(text, path);
    if (name === "readdirSync") listing(full);
    // The flags that refuse a link are not there on Windows.
    if (name === "openSync" && typeof more[0] === "number") more[0] &= ~(0x20000000 | raw.constants.O_NOFOLLOW);
    return go(reading === "text" || long(full) !== full ? long(full) : path, ...more);
  };
  fs.realpathSync.native = ((path: string) => rawReal(long(resolve(text, path)))) as typeof rawReal;
  syncBuiltinESMExports();
  const end = () => { Object.assign(fs, Object.fromEntries(names.map(name => [name, raw[name]]))); fs.realpathSync.native = rawReal; syncBuiltinESMExports(); process.chdir = chdir; process.cwd = cwd; };
  t.after(end);
  return end;
}

// A folder that becomes a link, in one of two ways. moved: it is carried away and a link to it is left. in place: it is empty, becomes a
// link to another folder and keeps its number, which the hook stat plays.
function turning(aside: string, other: string) {
  let was: { path: string; ino: bigint; dev: bigint } | null = null;
  return {
    turn(path: string, how: "moved" | "in place") {
      const { ino, dev } = raw.lstatSync(path, { bigint: true });
      raw.renameSync(path, aside);
      raw.symlinkSync(how === "moved" ? aside : other, path);
      if (how === "in place") was = { path, ino, dev };
    },
    stat(stats: BigIntStats, path: string | null) { if (was && path === was.path && stats.isSymbolicLink()) { stats.ino = was.ino; stats.dev = was.dev; } return stats; }
  };
}

for (const reading of readings) for (const how of ["moved", "in place"] as const) {
  test(`a listed folder that becomes a link brings in no name, ${how}, ${reading}`, { skip }, t => {
    const { root, at, put, disk, game } = computer(t, ownFolder(t)), sub = join(game, "sub");
    const ready = () => { raw.rmSync(sub, { recursive: true, force: true }); raw.rmSync(at("aside"), { recursive: true, force: true }); raw.mkdirSync(sub); if (how === "moved") put("users/me/work/game/sub/inside.txt"); };
    put("outside/OUTSIDE.txt", "0123456789");
    likeWindows(t, reading, root);
    ready();
    assert.deepEqual(need(disk({ likeWindows: true }).list(game, false)).rows.map(({ parts }) => parts.join("/")), how === "moved" ? ["rock.txt", "sub", "sub/inside.txt"] : ["rock.txt", "sub"]);
    const hooks = (): Hooks => { const { turn, stat } = turning(at("aside"), at("outside")); let done = false; return { likeWindows: true, stat, folder(path) { if (path === sub && !done) { done = true; turn(path, how); } } }; };
    assert.equal(code(disk(hooks()).list(game, false)), "changed");
    ready();
    const counted = need(disk(hooks()).survey(game, 5_000));
    assert.deepEqual([counted.files, counted.whole], [1, false]);
    // The folder that is listed itself.
    ready();
    assert.equal(code(disk(hooks()).list(sub, false)), "changed");
  });

  test(`a received part that became a link gets nothing and loses nothing, ${how}, ${reading}`, { skip }, t => {
    const { root, at, place, places } = receiver(t), { turn, stat } = turning(at("aside"), at("outside")), id = randomUUID(), part = join(place, `.incoming-${id}`);
    raw.mkdirSync(at("outside"));
    likeWindows(t, reading, root);
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true, stat });
    need(disk.make(place));
    const { mark } = need(disk.begin(place, id));
    need(disk.folders(place, id, mark, []));
    turn(part, how);
    const there = how === "moved" ? at("aside") : at("outside");
    raw.writeFileSync(join(there, "old.txt"), "old");
    for (const answer of [disk.folders(place, id, mark, [[1, "made", null]]), disk.create(place, id, mark, ["new.txt"], 1, false), disk.create(place, id, mark, ["old.txt"], 1, true)]) assert.equal(code(answer), "changed");
    disk.close();
    assert.deepEqual(raw.readdirSync(there), ["old.txt"]);
    assert.equal(raw.readFileSync(join(there, "old.txt"), "utf8"), "old");
  });

  test(`a folder above a received place that becomes a link is noticed before anything is made there, ${how}, ${reading}`, { skip }, t => {
    const { root, at, home, places } = receiver(t), { turn, stat } = turning(at("aside"), at("outside")), above = join(home, "New");
    raw.mkdirSync(at("outside"));
    raw.mkdirSync(above);
    likeWindows(t, reading, root);
    let done = false;
    // Right after the last look at the folder, before the step into it.
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true, stat(stats, path) { const said = stat(stats, path); if (path === above && !done) { done = true; turn(above, how); } return said; } });
    assert.equal(code(disk.make(join(above, "one"))), "changed");
    assert.equal(done, true);
    assert.deepEqual(raw.readdirSync(at("outside")), []);
    assert.deepEqual(raw.readdirSync(at("aside")), []);
  });
}

for (const reading of readings) test(`another folder in the place of the one that is open is not taken for it, ${reading}`, { skip }, t => {
  const { root, at, put, disk, game } = computer(t, ownFolder(t)), sub = join(game, "sub");
  put("users/me/work/game/sub/inside.txt");
  put("outside/OUTSIDE.txt");
  likeWindows(t, reading, root);
  // After the step into it and the first look: the folder goes away, and another one with no link takes its name.
  let looks = 0;
  const hooks: Hooks = { likeWindows: true, folder(path) { if (path === sub) looks = 1; }, stat(stats, path) { if (path === sub && looks && looks++ === 1) { raw.renameSync(sub, at("aside")); raw.renameSync(at("outside"), sub); } return stats; } };
  assert.equal(code(disk(hooks).list(game, false)), "changed");
});

for (const reading of readings) {
  test(`cleaning removes nothing of a folder that a part became a link to before its names were read, ${reading}`, { skip }, t => {
    const { root, at, place, places } = receiver(t), { turn, stat } = turning(at("aside"), at("outside")), part = join(place, `.incoming-${randomUUID()}`);
    raw.mkdirSync(at("outside"));
    for (const name of ["one.txt", "two.txt"]) raw.writeFileSync(join(at("outside"), name), "kept");
    let done = false;
    likeWindows(t, reading, root, {}, path => { if (path === part && !done) { done = true; turn(part, "in place"); } });
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true, stat });
    need(disk.make(place));
    raw.mkdirSync(part);
    assert.deepEqual(need(disk.tidy(place, [], [])).strange, [basename(part)]);
    assert.equal(done, true);
    assert.deepEqual(raw.readdirSync(at("outside")), ["one.txt", "two.txt"]);
  });

  test(`cleaning asks again before each file, so one of the same name elsewhere stays, ${reading}`, { skip }, t => {
    const { root, at, place, places } = receiver(t), part = join(place, `.incoming-${randomUUID()}`), file = join(part, "same.txt");
    raw.mkdirSync(at("outside"));
    raw.writeFileSync(join(at("outside"), "same.txt"), "kept");
    likeWindows(t, reading, root);
    let done = false;
    // Right after the look at the file the part is carried away, and a link to another folder is in its place.
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true, stat(stats, path) { if (path === file && !done) { done = true; raw.renameSync(part, at("aside")); raw.symlinkSync(at("outside"), part); } return stats; } });
    need(disk.make(place));
    raw.mkdirSync(part);
    raw.writeFileSync(file, "a part");
    assert.deepEqual(need(disk.tidy(place, [], [])).strange, [basename(part)]);
    assert.equal(done, true);
    assert.equal(raw.readFileSync(join(at("outside"), "same.txt"), "utf8"), "kept");
    assert.equal(raw.readFileSync(join(at("aside"), "same.txt"), "utf8"), "a part");
  });

  test(`a half file that is begun again is not removed in another folder, ${reading}`, { skip }, t => {
    const { root, at, place, places } = receiver(t), id = randomUUID(), part = join(place, `.incoming-${id}`), file = join(part, "same.txt");
    raw.mkdirSync(at("outside"));
    raw.writeFileSync(join(at("outside"), "same.txt"), "kept");
    likeWindows(t, reading, root);
    let done = false;
    // Between the look at the half file and its removal.
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true, stat(stats, path) { if (path === file && !done) { done = true; raw.renameSync(part, at("aside")); raw.symlinkSync(at("outside"), part); } return stats; } });
    need(disk.make(place));
    const { mark } = need(disk.begin(place, id));
    raw.writeFileSync(file, "half");
    assert.equal(code(disk.create(place, id, mark, ["same.txt"], 1, true)), "changed");
    assert.equal(done, true);
    assert.equal(raw.readFileSync(join(at("outside"), "same.txt"), "utf8"), "kept");
    assert.equal(raw.readFileSync(join(at("aside"), "same.txt"), "utf8"), "half");
  });

  test(`an ordinary part is cleaned whole, and a half file in one is begun again, ${reading}`, { skip }, t => {
    const { root, at, place, places } = receiver(t), id = randomUUID(), kept = join(place, `.incoming-${id}`), part = join(place, `.incoming-${randomUUID()}`);
    raw.mkdirSync(at("outside"));
    raw.writeFileSync(join(at("outside"), "one.txt"), "kept");
    likeWindows(t, reading, root);
    const disk = openReceived({ places, mounts: ["/"] }, { top, likeWindows: true });
    need(disk.make(place));
    const { mark } = need(disk.begin(place, id));
    raw.writeFileSync(join(kept, "half.txt"), "half");
    need(disk.create(place, id, mark, ["half.txt"], 1, true));
    disk.close();
    assert.equal(raw.readFileSync(join(kept, "half.txt"), "utf8"), "");
    raw.mkdirSync(join(part, "sub", "deep"), { recursive: true });
    for (const file of ["one.txt", "sub/two.txt", "sub/deep/three.txt"]) raw.writeFileSync(join(part, file), "x");
    raw.symlinkSync(at("outside"), join(part, "way"));
    assert.deepEqual(need(disk.tidy(place, [id], [])).strange, []);
    assert.deepEqual(raw.readdirSync(place), [basename(kept)]);
    assert.deepEqual(raw.readdirSync(at("outside")), ["one.txt"]);
  });

  // The way is followed first and walked once more. The folder is carried away in the second walk, right before the step into it.
  test(`a folder that is carried away while the real path is walked again is not told at its old place, ${reading}`, { skip }, t => {
    const { root, at, put, disk, game } = computer(t, ownFolder(t)), sub = join(game, "sub"), path = put("users/me/work/game/sub/x.txt"), { turn } = turning(at("aside"), at("outside"));
    likeWindows(t, reading, root);
    let ready = false;
    const hooks: Hooks = { likeWindows: true, resolved() { ready = true; }, stat(stats, seenPath) { if (ready && seenPath === sub && !stats.isSymbolicLink()) { ready = false; turn(sub, "moved"); } return stats; } };
    assert.equal(code(disk(hooks).see(path)), "changed");
    assert.equal(raw.lstatSync(sub).isSymbolicLink(), true);
  });
}

for (const reading of readings) test(`a folder on the way that is made a link between the look and the step into it is not followed, ${reading}`, { skip }, t => {
  const { root, home, at, put, disk, game } = computer(t, ownFolder(t)), sub = join(game, "sub");
  put("outside/x.txt");
  likeWindows(t, reading, root);
  // Whatever is behind the link: an open file, a closed one, or nothing.
  for (const [other, name] of [[at("outside"), "x.txt"], [join(home, ".ssh"), "id_made_up"], [at("outside"), "nothing"]] as const) {
    raw.mkdirSync(sub);
    const { turn, stat } = turning(at("aside"), other);
    let done = false;
    const hooks: Hooks = { likeWindows: true, stat(stats, path) { const said = stat(stats, path); if (path === sub && !done) { done = true; turn(sub, "in place"); } return said; } };
    assert.equal(code(disk(hooks).see(join(sub, name))), "changed", name);
    raw.unlinkSync(sub);
    raw.rmdirSync(at("aside"));
  }
});

test("a closed place gives the same answer by its short name as a name that is not there", { skip }, t => {
  for (const reading of readings) {
    const { root, at, home, put, disk, game } = computer(t, ownFolder(t));
    put("users/me/work/game/.git/config");
    put("users/me/work/game/a long name/x.txt");
    raw.symlinkSync(at("outside"), join(game, "a long link"));
    raw.symlinkSync(at("data"), join(game, "data link"));
    put("users/me/work/game/real~1/x.txt");
    const end = likeWindows(t, reading, root, { [join(game, "GIT~1")]: join(game, ".git"), [join(home, "SSH~1")]: join(home, ".ssh"), [at("CHECKO~1")]: at("checkout"), [at("DATA~1")]: at("data"),
      [join(game, "ALONGN~1")]: join(game, "a long name"), [join(game, "ALONGL~1")]: join(game, "a long link"), [join(game, "DATALI~1")]: join(game, "data link") });
    const see = (path: string) => disk({ likeWindows: true }).see(path);
    for (const [closed, inner] of [[join(game, "GIT~1"), "config"], [join(home, "SSH~1"), "id_made_up"], [at("CHECKO~1"), "src"], [at("DATA~1"), "relay.txt"], [join(game, "ALONGL~1"), "x"], [join(game, "DATALI~1"), "relay.txt"]] as const)
      for (const path of [closed, join(closed, inner), join(closed, "nothing"), join(dirname(closed), "NOTHIN~1"), join(dirname(closed), "NOTHIN~1", inner)]) assert.equal(code(see(path)), "missing", `${reading} ${basename(closed)} ${path.slice(root.length)}`);
    // An open one is told with its long name, and a long name that only looks like a short one is itself.
    assert.equal(need(see(join(game, "ALONGN~1", "x.txt"))).real, join(game, "a long name", "x.txt"));
    assert.equal(need(see(join(game, "real~1", "x.txt"))).real, join(game, "real~1", "x.txt"));
    assert.equal(code(see(join(game, "ALONGN~1", "nothing"))), "missing");
    // By its long name it is closed as before.
    assert.equal(code(see(join(game, ".git", "nothing"))), "closed");
    end();
  }
});

test("a file without a number is not taken where the numbers tell one from another", { skip }, t => {
  const { disk, game } = computer(t), none = (stats: BigIntStats) => { stats.ino = 0n; return stats; };
  assert.equal(code(disk({ likeWindows: true, stat: none }).see(join(game, "rock.txt"))), "unreadable");
  assert.equal(code(disk({ likeWindows: true }).see(join(game, "rock.txt"))), "ok");
});

test("a folder that is moved out of the approved ones during the look leads out, also without a link", { skip }, t => {
  const { home, put, disk, game } = computer(t), sub = join(game, "sub"), path = put("users/me/work/game/sub/x.txt");
  const moving = () => disk({ resolved: () => raw.renameSync(sub, join(home, "work", "moved")) });
  assert.equal(code(moving().see(path, [game])), "leads_out");
  raw.renameSync(join(home, "work", "moved"), sub);
  // Outside of every approved folder it is told where it is, as before.
  assert.equal(need(moving().see(path, [])).real, join(home, "work", "moved", "x.txt"));
});
