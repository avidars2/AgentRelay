// The writing side on a real disk, in the process of the test. A swap between two steps is made by a hook.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync, statSync, type BigIntStats } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openReceived, type ReceivedHooks } from "../src/dashboard/transfer/disk.js";
import type { Twig } from "../src/dashboard/transfer/place.js";
import { code, mac, need, nobody, receiver, top } from "./ar7-received-kit.js";

const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
const slow = { timeout: 60_000 };
// live: hooks that a test can set later.
function prepared(t: Parameters<typeof receiver>[0], folders: Twig[] = []) {
  const live: Pick<ReceivedHooks, "between" | "stat"> = {};
  const made = receiver(t), disk = made.disk({ between: moment => live.between?.(moment), stat: (stats, path) => live.stat?.(stats, path) ?? stats }), id = randomUUID();
  need(disk.make(made.place));
  need(disk.test(made.place, "1"));
  const { mark } = need(disk.begin(made.place, id));
  need(disk.folders(made.place, id, mark, folders));
  const write = (...parts: string[]) => { need(disk.create(made.place, id, mark, parts, 1, false)); need(disk.put(Buffer.from("x"))); need(disk.end()); };
  return { ...made, open: made.disk, disk, live, write, id, mark, part: join(made.place, `.incoming-${id}`) };
}
// Another program moves a folder away and leaves a link to it, at a moment that the test names.
const carry = (from: string, to: string) => { renameSync(from, to); symlinkSync(to, from); };
const once = (work: () => void) => { let done = false; return () => { if (!done) { done = true; work(); } }; };
const altered = (stats: BigIntStats, more: Partial<BigIntStats>): BigIntStats => Object.assign(Object.create(Object.getPrototypeOf(stats)), stats, more);

test("only the last folder is made, and never through a link", slow, t => {
  const { disk, place, downloads, at, home } = receiver(t);
  assert.deepEqual(disk().make(place), { ok: true });
  assert.equal(mode(place), "700");
  // Again on the same folder it changes nothing.
  assert.deepEqual(disk().make(place), { ok: true });
  const gone = join(home, "Drive", "AgentRelay");
  assert.equal(code(disk().make(gone)), "missing");
  assert.equal(existsSync(join(home, "Drive")), false);
  mkdirSync(at("elsewhere"));
  symlinkSync(at("elsewhere"), join(home, "way"));
  assert.equal(code(disk().make(join(home, "way", "AgentRelay"))), "changed");
  symlinkSync(at("elsewhere"), join(downloads, "Linked"));
  assert.equal(code(disk().make(join(downloads, "Linked"))), "changed");
  assert.deepEqual(readdirSync(at("elsewhere")), []);
});

test("a place is judged with its real path, and a link, a file and a closed or wide place are refused", slow, t => {
  const { disk, place, places, downloads, at, home, put } = receiver(t), judge = (path: string) => disk().judge(path, nobody);
  assert.deepEqual(judge(place), { ok: true, real: place, there: false, filled: false, cloud: false, near: [] });
  assert.equal(existsSync(place), false);
  need(disk().make(place));
  assert.deepEqual(judge(place + "/"), { ok: true, real: place, there: true, filled: false, cloud: false, near: [] });
  if (existsSync(place.toUpperCase())) assert.equal(need(judge(join(downloads, "AGENTRELAY"))).real, place);
  symlinkSync(downloads, at("way"));
  assert.equal(need(judge(at("way", "New"))).real, join(downloads, "New"));
  symlinkSync(place, join(downloads, "Link"));
  symlinkSync(at("nothing"), join(downloads, "Dead"));
  put(join(downloads, "File"));
  put(join(downloads, "Full", "x"));
  for (const [path, wanted] of [[join(downloads, "Link"), "link"], [join(downloads, "Dead"), "link"], [join(downloads, "File"), "kind"], [join(downloads, "File", "x"), "missing"],
    ["AgentRelay", "path"], [`${downloads}/../x`, "path"], [join(downloads, "a*b"), "path"], [join(downloads, "a:b"), "name"], [join(downloads, "nothing", "x"), "missing"],
    [join(home, ".hidden"), "closed"], [join(home, "Library", "x"), "closed"], [at("users", "other", "x"), "closed"], [at("data", "x"), "closed"], [at("checkout", "src", "x"), "closed"],
    [home, "wide"], [at("users"), "wide"], ["/", "wide"]] as const) assert.equal(code(judge(path)), wanted, path);
  // Around the data of AgentRelay, which is no home here.
  put(at("box", "data", "x"));
  assert.equal(code(openReceived({ places: { ...places, closed: [at("box", "data")] }, mounts: ["/"] }, { top }).judge(at("box"), nobody)), "closed");
  assert.equal(need(judge(join(downloads, "Full"))).filled, true);
});

test("a folder that others can write to is refused", slow, t => {
  const { disk, place } = receiver(t);
  need(disk().make(place));
  chmodSync(place, 0o770);
  assert.equal(code(disk().judge(place, nobody)), "not_own");
  assert.equal(code(disk().make(place)), "not_own");
  assert.equal(code(disk().test(place, "1")), "not_own");
});

test("an approved folder or the folder of a chat may not lie in, at or around it", slow, t => {
  const { disk, place, downloads, at, home, root } = receiver(t);
  need(disk().make(place));
  mkdirSync(join(place, "deep"));
  symlinkSync(downloads, at("way"));
  const near = (other: string, path = place) => ["approved", "chats"].map(kind => need(disk().judge(path, { ...nobody, [kind]: [other] })).near);
  const second = mac ? ["", "/AgentRelay/deep"].map(end => "/System/Volumes/Data" + root + "/users/me/Downloads" + end) : [];
  // One of them is not there now. The last ones say the same folder in another way.
  for (const other of [place, downloads, home, join(place, "deep"), join(place, "gone", "x"), at("way"), at("way", "AgentRelay", "deep"), ...second]) assert.deepEqual(near(other), [["approved"], ["chats"]], other);
  assert.deepEqual(near(downloads, join(downloads, "New")), [["approved"], ["chats"]]);
  // The place is not there, so only the text can tell.
  assert.deepEqual(near(join(downloads, "New", "x"), join(downloads, "New")), [["approved"], ["chats"]]);
  for (const other of [join(home, "work"), join(downloads, "AgentRelay2"), at("nothing"), "\\\\server\\share", "nothing"]) assert.deepEqual(near(other), [[], []], other);
});

test("each mark of a project is seen in the place and above it", slow, t => {
  for (const mark of [".git", ".hg", ".svn", ".p4config", "package.json", "AGENTS.md", "claude.md", "GEMINI.md"]) {
    const { disk, place, downloads, home, put } = receiver(t), near = (path: string) => need(disk().judge(path, nobody)).near;
    assert.deepEqual(near(place), []);
    // A file, as .git is in a worktree.
    put(join(home, mark));
    assert.deepEqual(near(place), ["project"], mark);
    put(join(downloads, "Own", mark));
    assert.deepEqual(near(join(downloads, "Own")), ["project"], mark);
  }
  const { disk, place, home } = receiver(t);
  mkdirSync(join(home, ".git"));
  assert.deepEqual(need(disk().judge(place, nobody)).near, ["project"]);
});

test("a cloud folder is told by its name or by what its program leaves there", slow, t => {
  const { disk, downloads, home, put } = receiver(t), cloud = (path: string) => need(disk().judge(path, nobody)).cloud;
  for (const name of ["OneDrive - Made Up", "Dropbox", "Google Drive"]) { mkdirSync(join(home, name)); assert.equal(cloud(join(home, name, "AgentRelay")), true, name); }
  put(join(home, "synced", ".dropbox.cache", "x"));
  assert.equal(cloud(join(home, "synced", "AgentRelay")), true);
  assert.equal(cloud(join(downloads, "AgentRelay")), false);
});

test("the test file leaves nothing behind, and a place that cannot be used says why", slow, t => {
  const { disk, place, downloads } = receiver(t);
  assert.equal(code(disk().test(place, "1")), "missing");
  need(disk().make(place));
  assert.ok(need(disk().test(place, "1")).free > 0n);
  assert.deepEqual(readdirSync(place), []);
  chmodSync(place, 0o500);
  assert.equal(code(disk().test(place, "1")), "denied");
  chmodSync(place, 0o700);
  renameSync(place, join(downloads, "aside"));
  symlinkSync(join(downloads, "aside"), place);
  for (const answer of [disk().test(place, "1"), disk().space(place), disk().tidy(place, [], []), disk().begin(place, randomUUID())]) assert.equal(code(answer), "changed");
});

test("when a part is a link nothing is written, moved or removed through it", slow, t => {
  const made = prepared(t), { disk, place, at, put, id, mark, part } = made, foreign = put(at("foreign", "x")), fresh = openReceived({ places: made.places, mounts: ["/"] });
  renameSync(part, at("aside"));
  symlinkSync(at("foreign"), part);
  // Whoever was in the part before goes there at once and sees another folder. A new child walks and sees the link.
  for (const [one, told] of [[disk, "changed"], [fresh, "link"]] as const) {
    for (const answer of [one.create(place, id, mark, ["a"], 1, false), one.finish(place, id, mark, "0001 a", [])]) assert.equal(code(answer), told);
  }
  assert.deepEqual(need(disk.tidy(place, [], [])).strange, [`.incoming-${id}`]);
  assert.deepEqual(readdirSync(at("foreign")), ["x"]);
  assert.equal(readFileSync(foreign, "utf8"), "some text");
});

test("a file arrives with rights for this user only, and nobody may run it", slow, t => {
  const { disk, place, id, mark, part } = prepared(t, [[1, "src", null], [2, "deep", null]]);
  need(disk.create(place, id, mark, ["src", "deep", "run.command"], 5, false));
  need(disk.put(Buffer.from("he")));
  need(disk.put(Buffer.from("llo")));
  assert.deepEqual(disk.end(), { ok: true, end: { bytes: 5, sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824" } });
  assert.equal(readFileSync(join(part, "src", "deep", "run.command"), "utf8"), "hello");
  assert.deepEqual([mode(part), mode(join(part, "src", "deep")), mode(join(part, "src", "deep", "run.command"))], ["700", "700", "600"]);
  need(disk.finish(place, id, mark, "0001 Rock", [[1, "src", null], [2, "deep", null], [3, "run.command", 5]]));
  assert.equal(readFileSync(join(place, "0001 Rock", "src", "deep", "run.command"), "utf8"), "hello");
  assert.deepEqual(readdirSync(place), ["0001 Rock"]);
});

test("a file that does not get exactly these rights is not written", slow, t => {
  const { disk, place, id, mark } = prepared(t), before = process.umask(0o200);
  try { assert.equal(code(disk.create(place, id, mark, ["a"], 1, false)), "changed"); } finally { process.umask(before); }
});

test("a file has to be new, and only a half one of an earlier try is replaced", slow, t => {
  const { disk, live, place, id, mark, part, put, at } = prepared(t, [[1, "sub", null]]), create = (name: string[], again = false) => code(disk.create(place, id, mark, name, 1, again));
  put(join(part, "a.txt"), "there");
  assert.equal(create(["a.txt"]), "taken");
  if (existsSync(join(part, "A.TXT"))) assert.equal(create(["A.txt"]), "taken");
  assert.equal(readFileSync(join(part, "a.txt"), "utf8"), "there");
  assert.equal(create(["a.txt"], true), "ok");
  const outside = put(at("outside.txt"), "outside");
  symlinkSync(outside, join(part, "link"));
  assert.equal(create(["link"]), "taken");
  assert.equal(create(["link"], true), "taken");
  assert.equal(create(["sub"], true), "taken");
  // A link that comes in at the last moment.
  live.between = () => symlinkSync(outside, join(part, "late"));
  assert.equal(code(disk.create(place, id, mark, ["late"], 1, false)), "taken");
  assert.equal(readFileSync(outside, "utf8"), "outside");
});

test("a name that was not checked reaches no path", slow, t => {
  const { disk, place, id, mark } = prepared(t);
  for (const parts of [["..", "x"], ["a/b"], ["a\\b"], [""], ["."], [], ["x."], ["NUL"], [".ssh"], [".git", ".ssh"], [".git", "a:b"]]) {
    assert.equal(code(disk.create(place, id, mark, parts, 1, false)), "list", JSON.stringify(parts));
    // The child gets each folder as its depth and its own name.
    assert.equal(code(disk.folders(place, id, mark, [[parts.length, parts.at(-1) ?? "", null]])), "list", JSON.stringify(parts));
  }
  for (const list of [[[2, "a", null]], [[0, "a", null]], [[1, "a", null], [3, "b", null]], [[NaN, "a", null]]] satisfies Twig[][]) assert.equal(code(disk.folders(place, id, mark, list)), "list", JSON.stringify(list));
  for (const other of ["..", "../x", "AgentRelay", id.toUpperCase()]) {
    assert.equal(code(disk.begin(place, other)), "unknown");
    assert.equal(code(disk.create(place, other, mark, ["a"], 1, false)), "unknown");
  }
  for (const name of ["..", "a/b", ".incoming-a", ""]) assert.equal(code(disk.finish(place, id, mark, name, [])), "name");
});

test("a folder that is swapped on the way is noticed", slow, t => {
  const { disk, place, id, mark, part, at } = prepared(t, [[1, "sub", null]]);
  mkdirSync(at("foreign"));
  renameSync(join(part, "sub"), at("aside"));
  symlinkSync(at("foreign"), join(part, "sub"));
  assert.equal(code(disk.create(place, id, mark, ["sub", "a"], 1, false)), "link");
  // Another folder with the same name is not the one that was made.
  renameSync(part, at("part"));
  mkdirSync(part);
  assert.equal(code(disk.create(place, id, mark, ["a"], 1, false)), "changed");
  assert.equal(code(disk.finish(place, id, mark, "0001 a", [])), "changed");
  assert.deepEqual(readdirSync(at("foreign")), []);
});

test("one byte too many is not written, and too few are no whole file", slow, t => {
  const { disk, place, id, mark, part } = prepared(t);
  need(disk.create(place, id, mark, ["a"], 3, false));
  need(disk.put(Buffer.from("abc")));
  assert.equal(code(disk.put(Buffer.from("d"))), "size");
  assert.equal(readFileSync(join(part, "a"), "utf8"), "abc");
  assert.equal(code(disk.put(Buffer.from("d"))), "unknown");
  need(disk.create(place, id, mark, ["b"], 3, false));
  need(disk.put(Buffer.from("ab")));
  assert.equal(code(disk.end()), "size");
});

test("the final name never replaces something, not even an empty folder", slow, t => {
  const { disk, place, id, mark, put, at } = prepared(t);
  mkdirSync(join(place, "0001 empty"));
  put(join(place, "0002 full", "x"));
  symlinkSync(at("nothing"), join(place, "0003 link"));
  put(join(place, "0004 file"));
  const empty = lstatSync(join(place, "0001 empty")).ino;
  for (const name of ["0001 empty", "0002 full", "0003 link", "0004 file"]) assert.equal(code(disk.finish(place, id, mark, name, [])), "taken", name);
  assert.equal(lstatSync(join(place, "0001 empty")).ino, empty);
  need(disk.finish(place, id, mark, "0005 a", []));
});

test("cleaning removes our parts only, follows no link and keeps what others put there", slow, t => {
  const { disk, place, id, part, put, at } = prepared(t), old = `.incoming-${randomUUID()}`, linked = `.incoming-${randomUUID()}`, other = put(at("other", "x")), plain = `.incoming-${randomUUID()}`;
  put(join(place, old, "deep", "er", "x"));
  symlinkSync(at("other"), join(place, old, "deep", "link"));
  linkSync(other, join(place, old, "second"));
  symlinkSync(at("other"), join(place, linked));
  put(join(place, plain));
  put(join(place, ".incoming-notes", "x"));
  put(join(place, "mine", "x"));
  put(join(place, randomUUID(), "x"));
  const all = readdirSync(place).filter(name => name !== old).sort(), said = need(disk.tidy(place, [id], []));
  assert.deepEqual([said.strange.sort(), said.held], [[".incoming-notes", linked, plain].sort(), [id]]);
  assert.deepEqual(readdirSync(place).sort(), all);
  assert.equal(readFileSync(other, "utf8"), "some text");
  assert.equal(existsSync(part), true);
});

test("one part that cannot be removed is told, and the others go", slow, t => {
  const { disk, place, put } = prepared(t), ids = [randomUUID(), randomUUID(), randomUUID()].sort(), path = (at: number) => join(place, `.incoming-${ids[at]}`);
  for (const at of [0, 1, 2]) put(join(path(at), "sub", "x"));
  chmodSync(join(path(1), "sub"), 0);
  try {
    assert.deepEqual(need(disk.tidy(place, [], [{ name: "0001 gone", mark: "1" }])), { ok: true, strange: [`.incoming-${ids[1]}`], held: [], here: [false], more: false });
    assert.deepEqual(readdirSync(place), [`.incoming-${ids[1]}`]);
  } finally { chmodSync(join(path(1), "sub"), 0o700); }
});

test("a part that is swapped for a link while it is cleaned is not followed", slow, t => {
  const { place, at, put, disk, live, part } = prepared(t), other = put(at("other", "x"));
  live.between = once(() => { renameSync(part, at("aside")); symlinkSync(at("other"), part); });
  assert.equal(need(disk.tidy(place, [], [])).strange.length, 0);
  assert.equal(readFileSync(other, "utf8"), "some text");
});

test("a finished folder is removed only when it is empty and still the same one", slow, t => {
  const { disk, place, put } = prepared(t), mark = (name: string) => String(lstatSync(join(place, name)).ino);
  for (const name of ["0001 full", "0002 empty", "0003 other"]) mkdirSync(join(place, name));
  put(join(place, "0001 full", "x"));
  const folders = [{ name: "0001 full", mark: mark("0001 full") }, { name: "0002 empty", mark: mark("0002 empty") }, { name: "0003 other", mark: "1" }, { name: "0004 gone", mark: "2" }];
  assert.deepEqual(need(disk.tidy(place, [], folders)).here, [true, false, false, false]);
  assert.deepEqual(readdirSync(place).filter(name => !name.startsWith(".incoming")).sort(), ["0001 full", "0003 other"]);
});

test("what lies in a finished folder is counted without following a link", slow, t => {
  const { disk, place, put, at } = prepared(t);
  put(join(place, "0001 a", "x"), "12345");
  put(join(place, "0001 a", "sub", "y"), "123");
  symlinkSync(put(at("large"), Buffer.alloc(1000)), join(place, "0001 a", "link"));
  assert.deepEqual(disk.weigh(place, "0001 a", String(lstatSync(join(place, "0001 a")).ino)), { ok: true, files: 2, bytes: 8n, whole: true });
  assert.equal(code(disk.weigh(place, "0001 a", "1")), "changed");
});

test("a space that cannot be read is a refusal", slow, t => {
  const { disk, place } = receiver(t);
  need(disk().make(place));
  assert.equal(code(disk({ free: () => { throw Object.assign(new Error(), { code: "EIO" }); } }).test(place, "1")), "failed");
  rmdirSync(place);
  assert.equal(code(disk().space(place)), "missing");
});

// In all of these the code works in the process of the test, so none of the start flags of the child is on.
const targets = ["outside", "another folder inside"] as const;
const target = (made: ReturnType<typeof prepared>, where: typeof targets[number]) => {
  const to = where === "outside" ? made.at("project") : join(made.place, "Other", "part");
  mkdirSync(join(to, ".."), { recursive: true });
  return to;
};

test("a part that is carried away between two files gets no further file", slow, t => {
  for (const where of targets) for (const what of ["part", "place"] as const) {
    if (what === "place" && where !== "outside") continue;
    const made = prepared(t), { disk, place, id, mark, part, write } = made, to = target(made, where);
    write("a");
    carry(what === "part" ? part : place, to);
    // It ends before anything is opened. The look after the opening would only remove an empty file again.
    let opening = false;
    made.live.between = () => { opening = true; };
    assert.equal(code(disk.create(place, id, mark, ["b"], 1, false)), "changed", `${what} ${where}`);
    assert.equal(opening, false, `${what} ${where}`);
    assert.deepEqual(readdirSync(what === "part" ? to : join(to, `.incoming-${id}`)), ["a"]);
  }
});

test("a part that is carried away at the opening, on the way to a folder or while a file is open gets no byte", slow, t => {
  for (const where of targets) {
    const one = prepared(t), there = target(one, where);
    one.live.between = once(() => carry(one.part, there));
    assert.equal(code(one.disk.create(one.place, one.id, one.mark, ["b"], 1, false)), "changed");
    assert.deepEqual(readdirSync(there), []);

    const two = prepared(t, [[1, "sub", null]]), deep = target(two, where), move = once(() => carry(two.part, deep));
    two.live.stat = (stats, path) => { if (path === join(two.part, "sub")) move(); return stats; };
    let opening = false;
    two.live.between = () => { opening = true; };
    assert.equal(code(two.disk.create(two.place, two.id, two.mark, ["sub", "b"], 1, false)), "changed");
    assert.equal(opening, false);
    assert.deepEqual(readdirSync(join(deep, "sub")), []);

    for (const last of ["put", "end"] as const) {
      const three = prepared(t), open = target(three, where);
      need(three.disk.create(three.place, three.id, three.mark, ["b"], last === "put" ? 2 : 1, false));
      need(three.disk.put(Buffer.from("x")));
      carry(three.part, open);
      assert.equal(code(last === "put" ? three.disk.put(Buffer.from("y")) : three.disk.end()), "changed");
      assert.equal(readFileSync(join(open, "b"), "utf8"), "x");
    }
  }
});

test("a part that is carried away while its folders are made gets no further one", slow, t => {
  for (const where of targets) {
    const made = prepared(t), { disk, place, live } = made, to = target(made, where), id = randomUUID();
    const { mark } = need(disk.begin(place, id));
    let count = 0;
    live.between = () => { if (++count === 2) carry(join(place, `.incoming-${id}`), to); };
    assert.equal(code(disk.folders(place, id, mark, [[1, "a", null], [1, "b", null], [1, "c", null]])), "changed");
    assert.deepEqual(readdirSync(to), ["a"]);
  }
});

test("the last step gives no name when the received folder or the part was carried away", slow, t => {
  const one = prepared(t);
  one.live.between = once(() => carry(one.place, one.at("project")));
  assert.equal(code(one.disk.finish(one.place, one.id, one.mark, "0001 a", [])), "changed");
  assert.deepEqual(readdirSync(one.at("project")), [`.incoming-${one.id}`]);
  // On the way up from the part, before the last look.
  for (const where of targets) {
    const two = prepared(t, [[1, "sub", null]]), to = target(two, where), move = once(() => carry(two.part, to));
    two.live.stat = (stats, path) => { if (path === join(two.part, "sub")) move(); return stats; };
    assert.equal(code(two.disk.finish(two.place, two.id, two.mark, "0001 a", [[1, "sub", null]])), "changed");
    assert.deepEqual(readdirSync(to), ["sub"]);
    assert.equal(existsSync(join(two.place, "0001 a")), false);
    assert.equal(existsSync(join(to, "..", "0001 a")), false);
  }
});

test("a folder from outside with the name of the part never counts as arrived", slow, t => {
  for (const what of ["folder", "link"] as const) {
    const { disk, live, place, id, mark, part, at, put } = prepared(t), foreign = put(at("foreign", `.incoming-${id}`, "x"));
    live.between = once(() => {
      renameSync(part, at("aside"));
      if (what === "folder") mkdirSync(part); else symlinkSync(at("foreign", `.incoming-${id}`), part);
    });
    assert.equal(code(disk.finish(place, id, mark, "0001 a", [])), "changed");
    // The folder outside was neither moved nor changed.
    assert.equal(readFileSync(foreign, "utf8"), "some text");
  }
});

test("a part that was swapped for another folder before the last look is not moved at all", slow, t => {
  const { disk, live, place, id, mark, part, at } = prepared(t);
  // The place is looked at again after the list was compared.
  const swap = once(() => { renameSync(part, at("aside")); mkdirSync(part); });
  live.stat = (stats, path) => { if (path === place) swap(); return stats; };
  assert.equal(code(disk.finish(place, id, mark, "0001 a", [])), "changed");
  assert.deepEqual([existsSync(at("aside")), readdirSync(place)], [true, [`.incoming-${id}`]]);
});

test("what lies in a part has to be the accepted list before it gets its name", slow, t => {
  const list: Twig[] = [[1, "sub", null], [2, "a", 1], [1, "z", 1]];
  const tries: [string, (part: string) => void][] = [["missing", part => unlinkSync(join(part, "sub", "a"))], ["another size", part => writeFileSync(join(part, "z"), "longer")], ["one more", part => writeFileSync(join(part, "sub", "AGENTS.md"), "x")],
    ["one more folder", part => mkdirSync(join(part, "sub", "b"))], ["a folder for a file", part => { unlinkSync(join(part, "z")); mkdirSync(join(part, "z")); }], ["a file for a folder", part => { unlinkSync(join(part, "sub", "a")); rmdirSync(join(part, "sub")); writeFileSync(join(part, "sub"), ""); }],
    ["a link", part => { renameSync(join(part, "z"), join(part, "..", "kept")); symlinkSync("../kept", join(part, "z")); }], ["a second name", part => linkSync(join(part, "z"), join(part, "..", "second"))]];
  for (const [what, change] of tries) {
    const { disk, place, id, mark, part, write } = prepared(t, [[1, "sub", null]]);
    write("sub", "a");
    write("z");
    change(part);
    assert.equal(code(disk.finish(place, id, mark, "0001 a", list)), "differs", what);
    assert.equal(existsSync(join(place, "0001 a")), false, what);
  }
  // The names that the system makes for itself belong to the system that this runs on.
  for (const [system, told] of [["darwin", "ok"], ["linux", "differs"]] as const) {
    const made = prepared(t, [[1, "sub", null]]), { place, id, mark, part, write, put } = made;
    write("sub", "a");
    write("z");
    put(join(part, ".DS_Store"));
    assert.equal(code(made.open({ makes: system }).finish(place, id, mark, "0001 a", list)), told, system);
  }
});

test("folders of somebody else or on another drive are refused, and so is a wrong folder on the way up", slow, t => {
  const { disk, live, place, id, mark, part } = prepared(t, [[1, "sub", null]]);
  live.stat = (stats, path) => path === place ? altered(stats, { uid: stats.uid + 1n }) : stats;
  assert.equal(code(disk.space(place)), "not_own");
  assert.equal(code(disk.judge(place, nobody)), "not_own");
  live.stat = (stats, path) => path === join(part, "sub") ? altered(stats, { dev: stats.dev + 1n }) : stats;
  assert.equal(code(disk.create(place, id, mark, ["sub", "a"], 1, false)), "changed");
  const next = randomUUID(), top = join(place, `.incoming-${next}`);
  live.stat = undefined;
  const { mark: number } = need(disk.begin(place, next));
  let looks = 0;
  // The first two looks are on the way in, the third is on the way back up.
  live.stat = (stats, path) => path === top && ++looks > 2 ? altered(stats, { ino: stats.ino + 1n }) : stats;
  assert.equal(code(disk.folders(place, next, number, [[1, "a", null], [2, "b", null], [1, "c", null]])), "changed");
  assert.deepEqual(readdirSync(top), ["a"]);
});

test("an empty piece is refused", slow, t => {
  const { disk, place, id, mark } = prepared(t);
  need(disk.create(place, id, mark, ["a"], 1, false));
  assert.equal(code(disk.put(Buffer.alloc(0))), "size");
});

test("removing ends when its time is over, and the next time goes on", slow, t => {
  const { disk, place, id, part, put } = prepared(t), old = join(place, `.incoming-${randomUUID()}`);
  for (let at = 0; at < 20; at++) put(join(old, "sub", `f${at}`));
  const first = need(disk.tidy(place, [id], [], -1));
  // What was not removed is no strange thing, and the kept part was still looked at.
  assert.deepEqual([first.more, first.strange, first.held, existsSync(old)], [true, [], [id], true]);
  assert.deepEqual(need(disk.tidy(place, [id], [], 60_000)), { ok: true, strange: [], held: [id], here: [], more: false });
  assert.deepEqual([existsSync(old), existsSync(part)], [false, true]);
});

test("a file with the name of a system file is only let in where the system makes it, and never with a second name or as a link", slow, t => {
  const list: Twig[] = [[1, "sub", null], [2, "a", 1], [1, "z", 1]];
  const tries: [string, string, (part: string, foreign: string) => void][] = [
    ["ok", "beside its file", part => { writeFileSync(join(part, "._z"), "x"); writeFileSync(join(part, "sub", "._a"), "x"); writeFileSync(join(part, "sub", ".DS_Store"), "x"); }],
    ["ok", "beside its folder", part => writeFileSync(join(part, "._sub"), "x")],
    ["differs", "of a file in another folder", part => writeFileSync(join(part, "._a"), "x")],
    ["differs", "of nothing in the list", part => writeFileSync(join(part, "._run.command"), "x")],
    ["differs", "of itself", part => writeFileSync(join(part, "._._z"), "x")],
    ["differs", "of another system", part => writeFileSync(join(part, "Thumbs.db"), "x")],
    ["differs", "in other letters", part => writeFileSync(join(part, ".ds_store"), "x")],
    ["differs", "a second name", (part, foreign) => linkSync(foreign, join(part, "._z"))],
    ["differs", "a second name of the store", (part, foreign) => linkSync(foreign, join(part, ".DS_Store"))],
    ["differs", "a link", (part, foreign) => symlinkSync(foreign, join(part, "._z"))],
    ["differs", "a folder", part => mkdirSync(join(part, ".DS_Store"))]];
  for (const [told, what, change] of tries) {
    const made = prepared(t, [[1, "sub", null]]), { place, id, mark, part, write, put, at } = made, disk = made.open({ makes: "darwin" });
    write("sub", "a");
    write("z");
    change(part, put(at("foreign")));
    // The look before the mark and the last step say the same.
    assert.equal(code(disk.compare(place, id, mark, list)), told, what);
    assert.equal(code(disk.finish(place, id, mark, "0001 a", list)), told, what);
    assert.equal(existsSync(join(place, "0001 a")), told === "ok", what);
  }
});

test("a file that took the place of the open one gets no byte and is not counted as arrived", slow, t => {
  for (const last of ["put", "end"] as const) {
    const { disk, place, id, mark, part, at } = prepared(t);
    need(disk.create(place, id, mark, ["b"], last === "put" ? 2 : 1, false));
    need(disk.put(Buffer.from("x")));
    renameSync(join(part, "b"), at("aside"));
    writeFileSync(join(part, "b"), "other");
    assert.equal(code(last === "put" ? disk.put(Buffer.from("y")) : disk.end()), "changed");
    assert.deepEqual([readFileSync(join(part, "b"), "utf8"), readFileSync(at("aside"), "utf8")], ["other", "x"]);
  }
});

test("the child makes a .git only as a folder", slow, t => {
  const { disk, place, id, mark, part, write } = prepared(t);
  assert.equal(code(disk.folders(place, id, mark, [[1, ".git", null], [2, "hooks", null], [1, "sub", null], [2, ".GIT", null]])), "ok");
  write(".git", "hooks", "pre-commit");
  write("sub", ".GIT", "x");
  assert.equal(mode(join(part, ".git", "hooks", "pre-commit")), "600");
  for (const parts of [["sub", ".git"], [".git", ".GIT"], [".git"]]) assert.equal(code(disk.create(place, id, mark, parts, 1, false)), "list", JSON.stringify(parts));
  assert.equal(code(disk.finish(place, id, mark, ".git", [])), "name");
});

test("cleaning takes a test file that a killed child left, and nothing that only looks like one", slow, t => {
  const { disk, place, id, put, at } = prepared(t), name = (end: string) => `.incoming-test-${end}`, left = name(randomUUID());
  const larger = name(randomUUID()), folder = name(randomUUID()), link = name(randomUUID()), second = name(randomUUID()), others = [larger, folder, link, second, name("x"), name(randomUUID().toUpperCase()), name(randomUUID()) + ".txt"];
  put(join(place, left), left);
  put(join(place, larger), "x".repeat(larger.length + 1));
  mkdirSync(join(place, folder));
  symlinkSync(put(at("other", "x")), join(place, link));
  linkSync(put(at("other", "y"), ""), join(place, second));
  for (const other of others.slice(4)) put(join(place, other), "");
  const said = need(disk.tidy(place, [id], []));
  assert.deepEqual([said.strange.sort(), said.held], [[...others].sort(), [id]]);
  assert.deepEqual(readdirSync(place).sort(), [...others, `.incoming-${id}`].sort());
});
