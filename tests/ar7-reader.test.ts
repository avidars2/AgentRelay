// The child process of a transfer, seen from the service: that it does the work, that it
// is ended when it hangs or is stopped, and what it cannot do.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { refusal } from "../src/dashboard/transfer/contract.js";
import { createReader, passedOnWindows, type ReaderOptions } from "../src/dashboard/transfer/reader.js";
import { placesHere } from "../src/dashboard/transfer/here.js";
import { isClosed } from "../src/dashboard/transfer/places.js";
import { transferLimits } from "../dashboard/src/shared/transfer.js";
import { code, computer, decided, mac, madeUpToken, tokenKind } from "./ar7-kit.js";

const slow = { timeout: 60_000 };
const hanging = new URL("./ar7-child-hang.js", import.meta.url);
// The processes that this test started and that still run.
const children = () => execFileSync("/bin/ps", ["-axo", "pid,ppid,stat,comm"], { encoding: "utf8" }).split("\n")
  .map(line => line.trim().split(/\s+/)).filter(([, parent, state, name]) => parent === String(process.pid) && !state!.startsWith("Z") && !name!.endsWith("ps")).map(([pid]) => pid!);
async function until(ready: () => boolean) {
  for (const end = Date.now() + 10_000; !ready();) {
    assert.ok(Date.now() < end, "It did not happen in time");
    await new Promise(done => setTimeout(done, 20));
  }
}
const setup = (t: Parameters<typeof computer>[0], more: Partial<ReaderOptions> = {}) => {
  const made = computer(t);
  // A child that was not ended would keep this process open, and no failure would show.
  t.after(() => { for (const pid of children()) try { process.kill(Number(pid), "SIGKILL"); } catch { /* It has ended. */ } });
  return { ...made, reader: createReader({ places: made.places, ...more }) };
};

test("a child process looks, lists and reads, and none is left", slow, async t => {
  const { reader, game, put, disk } = setup(t), content = Buffer.alloc(2 * transferLimits.piece + 3, "rock ");
  const large = put("users/me/work/game/large.bin", content), rock = join(game, "rock.txt"), pieces: Buffer[] = [];
  assert.deepEqual(await reader.available(), { ok: true });
  const looked = await reader.look({ kind: "files", paths: [large, rock] });
  assert.ok(looked.ok);
  assert.deepEqual(looked.seen, [disk().see(large), disk().see(rock)]);
  const list = await reader.list(game, true);
  assert.deepEqual(list, disk().list(game, true));
  const read = await reader.read(looked.seen.map(({ real, print }) => ({ real, print, within: game, secrets: true })), (piece, at) => { if (at === 0) pieces.push(piece); });
  assert.ok(read.ok);
  assert.ok(Buffer.concat(pieces).equals(content));
  assert.deepEqual(read.files, [content, Buffer.from("a rock")].map(bytes => ({ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") })));
  await until(() => children().length === 0);
});

test("a refusal says which file it is about, and a closed place starts no child", slow, async t => {
  const { reader, game, home, at, places } = setup(t), rock = join(game, "rock.txt");
  assert.deepEqual(await reader.look({ kind: "files", paths: [rock, at("nothing")] }), refusal("missing", { at: 1 }));
  assert.deepEqual(await reader.look({ kind: "file", path: game }), refusal("kind"));
  assert.deepEqual(await reader.look({ kind: "folder", path: rock }), refusal("kind"));
  // The child of this one ends at once.
  const none = createReader({ places, program: new URL("./nothing-here.js", import.meta.url) });
  assert.equal(code(await none.look({ kind: "file", path: rock })), "failed");
  assert.deepEqual(await none.look({ kind: "file", path: join(home, ".ssh", "nothing") }), refusal("closed"));
  assert.equal(code(await none.look({ kind: "file", path: "rock.txt" })), "path");
});

test("the secret check stops a file before its piece is handed on", slow, async t => {
  const { reader, game, put, disk } = setup(t), file = put("users/me/work/game/note.txt", `use ${madeUpToken}`);
  let taken = 0;
  assert.deepEqual(await reader.read([decided(disk(), file, game, true)], () => { taken++; }), refusal("secret", { names: [["note.txt"]], secrets: [tokenKind], at: 0 }));
  assert.equal(taken, 0);
});

test("a child that hangs at an opening is ended, and the service goes on meanwhile", slow, async t => {
  const { game, disk, places } = setup(t), reader = createReader({ places, program: hanging, limits: { open: 700 } });
  execFileSync("mkfifo", [join(game, "pipe")], { env: { PATH: "/usr/bin:/bin" } });
  let turns = 0;
  const beat = setInterval(() => { turns++; }, 20);
  t.after(() => clearInterval(beat));
  const before = children(), started = Date.now();
  assert.deepEqual(await reader.read([decided(disk(), join(game, "rock.txt"), game)], () => assert.fail("Nothing can come")), refusal("away", { at: 0 }));
  assert.ok(Date.now() - started >= 700);
  assert.ok(turns >= 10, `${turns} turns`);
  await until(() => children().every(pid => before.includes(pid)));
});

test("a stop acts while a child hangs, between two pieces and before anything began", slow, async t => {
  const { game, disk, places, reader, put } = setup(t);
  execFileSync("mkfifo", [join(game, "pipe")], { env: { PATH: "/usr/bin:/bin" } });
  const rock = decided(disk(), join(game, "rock.txt"), game), before = children();
  const stop = new AbortController(), stuck = createReader({ places, program: hanging });
  const waiting = stuck.read([rock], () => assert.fail("Nothing can come"), stop.signal);
  setTimeout(() => stop.abort(), 400);
  assert.equal(code(await waiting), "stopped");
  const large = decided(disk(), put("users/me/work/game/large.bin", Buffer.alloc(3 * transferLimits.piece)), game), between = new AbortController();
  let taken = 0;
  assert.equal(code(await reader.read([large], () => { taken++; between.abort(); }, between.signal)), "stopped");
  assert.equal(taken, 1);
  // Also while whoever takes the piece does not come back.
  const late = new AbortController();
  setTimeout(() => late.abort(), 400);
  assert.equal(code(await reader.read([large], () => new Promise(() => {}), late.signal)), "stopped");
  assert.equal(code(await reader.list(game, true, AbortSignal.abort())), "stopped");
  await until(() => children().every(pid => before.includes(pid)));
});

test("a file whose content was swapped for a link during the way through the service is refused", slow, async t => {
  const { game, disk, reader, put, at } = setup(t), file = decided(disk(), put("users/me/work/game/sub/a.txt", "inside"), game);
  put("outside/a.txt", "secret");
  renameSync(join(game, "sub"), join(game, "aside"));
  symlinkSync(at("outside"), join(game, "sub"));
  assert.deepEqual(await reader.read([file], () => assert.fail("Nothing may come")), refusal("changed", { at: 0 }));
});

test("on Windows sending is not available until the check has passed there", async () => {
  assert.equal(passedOnWindows, false);
  const places = { system: "win32" as const, home: "C:\\Users\\me", homes: ["C:\\Users"], closed: [] }, reader = createReader({ places });
  const rock = "C:\\work\\rock.txt", print = { device: 1n, file: 1n, size: 1n, modified: 1n, changed: 1n };
  for (const answer of [await reader.available(), await reader.look({ kind: "file", path: rock }), await reader.list("C:\\work", true),
    await reader.read([{ real: rock, print, within: null, secrets: true }], () => {})]) assert.deepEqual(answer, refusal("unchecked"));
});

test("the check for a real Windows computer does nothing anywhere else", slow, () => {
  if (process.platform === "win32") return;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["dist/tests/ar7-windows-check.js"], { encoding: "utf8", env: {} });
  assert.deepEqual([status, stdout, stderr], [2, "", "This check is for a Windows computer. It did nothing.\n"]);
});

test("a drive that the system does not call local is refused, also when it cannot be asked", slow, async t => {
  const { reader, game, places } = setup(t);
  assert.ok((await reader.look({ kind: "file", path: join(game, "rock.txt") })).ok);
  if (mac) assert.equal(code(await createReader({ places, mount: "/nothing/mount" }).look({ kind: "file", path: join(game, "rock.txt") })), "not_local");
});

const folder = resolve("src/dashboard/transfer");
const source = (file: string) => readFileSync(file, "utf8");
const imports = (text: string) => [...text.matchAll(/(?:from|import\()\s*"([^"]+)"/g)].map(([, name]) => name!);

test("only one file of the transfer reaches the disk", () => {
  const files = readdirSync(folder);
  assert.ok(files.includes("disk.ts") && files.length >= 9);
  for (const file of files.filter(file => file !== "disk.ts")) {
    const text = source(join(folder, file));
    assert.ok(!imports(text).some(name => /^(?:node:)?(?:fs|fs\/promises|module|process|worker_threads|vm)$/.test(name)), file);
    assert.ok(!/getBuiltinModule|createRequire|\brequire\(|process\.binding|realpath/.test(text.replace(/\/\/.*/g, "")), file);
    // The service side gets no function that opens anything. Only the child has the disk.
    if (file !== "child.ts") assert.ok(!/^import (?!type)[^;]*"\.\/disk\.js"/m.test(text), file);
  }
  assert.ok(!/realpathSync\(/.test(source(join(folder, "disk.ts"))));
});

test("the child loads no database, no network and no way to start a program", () => {
  const seen = new Set<string>(), outside = new Set<string>();
  const follow = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    // A type leaves nothing behind when it is built, so the built files are read.
    for (const name of imports(source(file))) if (name.startsWith(".")) follow(resolve(file, "..", name)); else outside.add(name);
  };
  follow(resolve("dist/src/dashboard/transfer/child-main.js"));
  assert.ok(seen.size > 5);
  assert.deepEqual([...outside].sort(), ["node:crypto", "node:fs", "node:path", "zod"]);
});

test("Node lets the child write nothing and start nothing", slow, async t => {
  const { places, put, at } = setup(t), out = at("written.txt");
  // A child of our own that tries it, started in the same way.
  const program = put("try/child.mjs", `import { writeFileSync } from "node:fs";
    import { spawnSync } from "node:child_process";
    const tried = what => { try { what(); return "done"; } catch (error) { return error.code; } };
    process.on("message", () => process.send({ ok: false, code: [tried(() => writeFileSync(${JSON.stringify(out)}, "x")), tried(() => spawnSync("/bin/ls")), Object.keys(process.env).filter(name => name !== "__CF_USER_TEXT_ENCODING" && name !== "NODE_CHANNEL_FD" && name !== "NODE_CHANNEL_SERIALIZATION_MODE").join()].join(" ") }));
    process.on("disconnect", () => process.exit());`);
  assert.equal(code(await createReader({ places, program: new URL(`file://${program}`) }).available()), "ERR_ACCESS_DENIED ERR_ACCESS_DENIED ");
  assert.ok(!existsSync(out));
});

test("the closed places of this computer hold the data of AgentRelay and the checkout it runs from", () => {
  const places = placesHere();
  assert.ok(isClosed(resolve("package.json"), places));
  assert.ok(isClosed(join(places.home, "Library/Application Support/AgentRelay/x"), places));
  assert.ok(isClosed(join(places.home, ".anything"), places));
});

test("nothing of the running program uses the transfer yet", () => {
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts") && !file.startsWith("dashboard/transfer/"));
  assert.ok(all.length > 50);
  for (const file of all) assert.ok(!/transfer\/|shared\/transfer/.test(source(join("src", file))), file);
});
