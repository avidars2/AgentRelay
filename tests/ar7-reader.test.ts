// The child process of a transfer, seen from the service: that it does the work, that it
// is ended when it hangs or is stopped, and what it cannot do.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, symlinkSync, truncateSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { refusal } from "../src/dashboard/transfer/contract.js";
import { childLimits, createReader, passedOnWindows, type ReaderOptions } from "../src/dashboard/transfer/reader.js";
import { placesHere } from "../src/dashboard/transfer/here.js";
import { isClosed } from "../src/dashboard/transfer/places.js";
import { transferLimits } from "../dashboard/src/shared/transfer.js";
import { applicationData } from "../src/paths.js";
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

test("the service keeps no piece of a long file", slow, async t => {
  const { reader, game, put, disk } = setup(t), size = 512 * 2 ** 20, file = put("users/me/work/game/long.bin");
  truncateSync(file, size);
  let read = 0, most = 0;
  const sent = await reader.read([decided(disk(), file, game)], piece => { read += piece.length; most = Math.max(most, process.memoryUsage().arrayBuffers); });
  assert.deepEqual([sent.ok, read], [true, size]);
  // Some pieces wait for the next collection. All of them would be 512 MiB.
  assert.ok(most < size / 2, `${Math.round(most / 2 ** 20)} MiB`);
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

test("a child that hangs is ended when the service ends", slow, async t => {
  const { game } = setup(t);
  execFileSync("mkfifo", [join(game, "pipe")], { env: { PATH: "/usr/bin:/bin" } });
  const { stdout, status } = spawnSync(process.execPath, ["dist/tests/ar7-exit-while-hanging.js", join(game, "rock.txt")], { encoding: "utf8", env: {}, timeout: 30_000 });
  assert.equal(status, 0);
  const pid = Number(stdout), alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(pid > 1, stdout);
  t.after(() => { if (alive()) process.kill(pid, "SIGKILL"); });
  await until(() => !alive());
});

test("only a few children run at once, some jobs wait and more are refused", slow, async t => {
  const { reader, game, places, put } = setup(t), rock = join(game, "rock.txt"), look = { kind: "file" as const, path: rock };
  assert.deepEqual([childLimits.atOnce, childLimits.waiting], [4, 16]);
  await until(() => children().length === 0);
  // Children that never answer, so that all of them are there when they are counted.
  const program = new URL(`file://${put("try/idle.mjs", "process.on('disconnect', () => process.exit()); process.on('message', () => {});")}`);
  const stuck = createReader({ places, program, mount: "/nothing/mount" }), stop = new AbortController(), alone = new AbortController();
  const jobs = Array.from({ length: 30 }, (_, at) => stuck.look(look, at === 10 ? alone.signal : stop.signal));
  await until(() => children().length === 4);
  await new Promise(done => setTimeout(done, 300));
  assert.equal(children().length, 4);
  // One that waits can be stopped at once, and its place in the queue is free again.
  alone.abort();
  assert.equal(code(await jobs[10]!), "stopped");
  jobs.push(stuck.look(look, stop.signal));
  // Those that wait can be stopped too.
  stop.abort();
  assert.deepEqual((await Promise.all(jobs)).map(code), [...Array(20).fill("stopped"), ...Array(10).fill("busy"), "stopped"]);
  // Each one that ends hands its place on.
  assert.deepEqual((await Promise.all(Array.from({ length: 20 }, () => reader.look(look)))).map(code), Array(20).fill("ok"));
});

test("each job gives its place back, also when nobody waits for it", slow, async t => {
  const { reader, disk, game } = setup(t), rock = join(game, "rock.txt"), file = decided(disk(), rock, game);
  for (let at = 0; at < childLimits.atOnce + 2; at++) {
    const over = () => new Promise<{ ok: false; code: string }>(done => setTimeout(() => done({ ok: false, code: "no place" }), 5_000).unref());
    assert.equal(code(await Promise.race([reader.look({ kind: "file", path: rock }), over()])), "ok");
    assert.equal(code(await Promise.race([reader.read([file], () => {}), over()])), "ok");
  }
});

test("long transfers do not keep a look waiting", slow, async t => {
  const { reader, disk, game } = setup(t), rock = join(game, "rock.txt"), stop = new AbortController();
  let taken = 0;
  const jobs = Array.from({ length: childLimits.atOnce }, () => reader.read([decided(disk(), rock, game)], () => { taken++; return new Promise(() => {}); }, stop.signal));
  await until(() => taken === childLimits.atOnce);
  const answer = await Promise.race([reader.look({ kind: "file", path: rock }), new Promise<null>(done => setTimeout(() => done(null), 5_000))]);
  stop.abort();
  assert.ok(answer?.ok);
  assert.deepEqual((await Promise.all(jobs)).map(code), Array(childLimits.atOnce).fill("stopped"));
});

test("a file that slows the secret check down is refused, and the reason says so", slow, async t => {
  const { game, disk, places, put } = setup(t), reader = createReader({ places, limits: { check: 500 } });
  const file = put("users/me/work/game/note.txt", "eyJ-".repeat(65_536) + ` ${madeUpToken}`);
  assert.deepEqual(await reader.read([decided(disk(), file, game, true)], () => assert.fail("Nothing can come")), refusal("slow", { at: 0 }));
  await until(() => children().length === 0);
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

test("on Windows sending is allowed since the check passed there, and refused without that", async () => {
  assert.equal(passedOnWindows, true);
  const places = { system: "win32" as const, home: "C:\\Users\\me", homes: ["C:\\Users"], closed: [] };
  // By itself a reader goes on to the path. This text is refused before anything is started.
  assert.equal(code(await createReader({ places }).look({ kind: "file", path: "nothing" })), "path");
  const reader = createReader({ places, onWindows: false });
  const rock = "C:\\work\\rock.txt", print = { device: 1n, file: 1n, size: 1n, modified: 1n, changed: 1n };
  for (const answer of [await reader.available(), await reader.look({ kind: "file", path: rock }), await reader.list("C:\\work", true),
    await reader.read([{ real: rock, print, within: null, secrets: true }], () => {})]) assert.deepEqual(answer, refusal("unchecked"));
  // Also for a path that is refused elsewhere, so the reason is always the same there.
  for (const path of ["nothing", "C:\\work\\.ssh\\x"]) assert.equal(code(await reader.look({ kind: "file", path })), "unchecked");
});

test("the check for a real Windows computer does nothing anywhere else", slow, () => {
  if (process.platform === "win32") return;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["dist/tests/ar7-windows-check.js"], { encoding: "utf8", env: {} });
  assert.deepEqual([status, stdout, stderr], [2, "", "This check is for a Windows computer. It did nothing.\n"]);
});

test("the check for Windows takes no folder in which its outside files would be closed without a link", slow, () => {
  const run = (work: string) => spawnSync(process.execPath, ["dist/tests/ar7-windows-check.js", "--work", work], { encoding: "utf8", env: {} });
  for (const work of ["C:\\Users\\me\\AppData\\Local\\Temp", "c:\\USERS\\me", "D:\\Users\\Public", "C:\\Windows\\Temp", "C:\\ProgramData\\x", "\\\\localhost\\c$\\x", "C:check", "check", "/work"]) {
    const { status, stdout, stderr } = run(work);
    assert.deepEqual([status, stdout], [4, ""], work);
    assert.match(stderr, /^Make an empty folder .* pass it as --work .* because .*\n$/, work);
  }
  // A fitting one gets as far as the next question, which is the system.
  if (process.platform !== "win32") for (const work of ["C:\\agentrelay-check", "D:\\"]) assert.equal(run(work).status, 2, work);
});

test("the check for Windows takes no cloud folder on a network path", slow, () => {
  const run = (cloud: string) => spawnSync(process.execPath, ["dist/tests/ar7-windows-check.js", "--work", "C:\\agentrelay-check", "--cloud", cloud], { encoding: "utf8", env: {} });
  for (const cloud of ["\\\\server\\share", "OneDrive"]) assert.deepEqual([run(cloud).status, run(cloud).stdout], [4, ""], cloud);
  if (process.platform !== "win32") assert.equal(run("C:\\Users\\me\\OneDrive").status, 2);
});

// Windows is played only as far as this question: which system it is, and where the named folder really lies. 9: a folder would have been made.
test("the check for Windows judges where its folder really lies, and not only its text", slow, () => {
  const run = (real: string) => spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(`import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
    Object.defineProperty(process, "platform", { value: "win32" });
    fs.realpathSync.native = () => ${JSON.stringify(real)}; fs.statSync = () => ({ isDirectory: () => true }); fs.mkdtempSync = () => process.exit(9); syncBuiltinESMExports();`),
    "dist/tests/ar7-windows-check.js", "--work", "C:\\agentrelay-check"], { encoding: "utf8", env: { LOCALAPPDATA: "C:\\made-up" } });
  assert.equal(run("C:\\agentrelay-check").status, 9);
  for (const real of ["C:\\Users\\me\\check", "\\\\server\\share", "C:\\Windows\\Temp"]) {
    const { status, stderr } = run(real);
    assert.equal(status, 4, real);
    assert.match(stderr, /^Make an empty folder /, real);
  }
});

test("a drive that the system does not call local is refused, also when it cannot be asked", slow, async t => {
  const { reader, game, places } = setup(t);
  assert.ok((await reader.look({ kind: "file", path: join(game, "rock.txt") })).ok);
  if (mac) assert.equal(code(await createReader({ places, mount: "/nothing/mount" }).look({ kind: "file", path: join(game, "rock.txt") })), "not_local");
});

const folder = resolve("src/dashboard/transfer");
const source = (file: string) => readFileSync(file, "utf8");
// Each form of an import. One whose name is put together, or is no plain text, fails.
function imports(text: string) {
  for (const [whole] of text.matchAll(/\bimport\s*\((?!\s*(["'`])[^"'`$]*\1\s*[,)])[^)]*/g)) assert.fail(whole);
  return [...text.matchAll(/(?:\bfrom|\bimport\s*\(?)\s*(["'`])([^"'`]+)\1/g)].map(([, , name]) => name!);
}
test("the test for imports sees each form of one", () => {
  assert.deepEqual(imports(`import "a"; import { x } from 'b'; await import(\`c\`); export * from "d"; import e from"e";`), ["a", "b", "c", "d", "e"]);
  for (const text of ["import(name)", "import(\"node:\" + name)", "import(`node:${name}`)"]) assert.throws(() => imports(text), text);
});

test("only one file of the transfer reaches the disk", () => {
  const files = readdirSync(folder);
  assert.ok(files.includes("disk.ts") && files.length >= 9);
  for (const file of files.filter(file => file !== "disk.ts")) {
    const text = source(join(folder, file));
    assert.ok(!imports(text).some(name => /^(?:node:)?(?:fs|fs\/promises|module|process|worker_threads|vm)$/.test(name)), file);
    assert.ok(!/getBuiltinModule|createRequire|\brequire\(|process\.binding|realpath/.test(text.replace(/\/\/.*/g, "")), file);
    // The service side gets no function that opens anything. Only the child has the disk.
    if (file !== "child.ts" && file !== "received-child.ts") assert.ok(!/^import (?!type)[^;]*"\.\/disk\.js"/m.test(text), file);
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

test("the child has no database that could write", slow, async t => {
  const { places, put } = setup(t);
  const program = put("try/child.mjs", `process.on("message", async () => process.send({ ok: false, code: await import("node:sqlite").then(() => "loaded", error => error.code) }));
    process.on("disconnect", () => process.exit());`);
  assert.equal(code(await createReader({ places, program: new URL(`file://${program}`) }).available()), "ERR_UNKNOWN_BUILTIN_MODULE");
});

test("a home that is reached through a link works through the child too", slow, async t => {
  const { places, home, at, game } = setup(t);
  symlinkSync(home, at("users", "known"));
  const reader = createReader({ places: { ...places, home: at("users", "known") } });
  for (const path of [at("users", "known", "work", "game"), game]) assert.ok((await reader.look({ kind: "folder", path })).ok, path);
  assert.ok((await reader.list(game, true)).ok);
  assert.equal(code(await reader.look({ kind: "file", path: join(home, ".ssh", "id_made_up") })), "closed");
});

test("the closed places of this computer hold the data of AgentRelay and the checkout it runs from", () => {
  const places = placesHere();
  assert.ok(isClosed(resolve("package.json"), places));
  assert.ok(places.closed.includes(applicationData()));
  // Also by the numbers of its files. The checkout is no secret.
  assert.ok(places.keys!.includes(applicationData()));
  assert.ok(!places.keys!.some(path => join(path, "package.json") === resolve("package.json")));
  assert.ok(isClosed(join(applicationData(), "x"), places));
  assert.ok(places.closed.some(folder => join(folder, "package.json") === resolve("package.json")));
  assert.ok(isClosed(join(places.home, ".anything"), places));
});

// Each new file that uses the transfer has to be named here on purpose.
test("the code of chats reaches only the words and shapes of a transfer, and nothing that decides, reads the disk or stores", () => {
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts") && !file.startsWith("dashboard/transfer/"));
  assert.ok(all.length > 50);
  // Any mention of the path counts, so no form of an import gets by.
  const users = all.filter(file => /transfer\/|shared\/transfer/.test(source(join("src", file)).replace(/\/\/.*/g, "")));
  // assembly.ts connects the news, client-frames.ts and clients.ts know its shape.
  assert.deepEqual(users.sort(), ["dashboard/actions/receiving.ts", "dashboard/actions/transfers.ts", "dashboard/assembly.ts",
    "dashboard/text/client-frames.ts", "dashboard/text/clients.ts"]);
  // What chats, other computers and the page's own server run, with all that it loads.
  const from = ["connector", "dashboard/text", "dashboard/devices", "dashboard/host", "dashboard/messages", "dashboard/wake", "dashboard/state", "dashboard/sessions"]
    .flatMap(folder => readdirSync(join("dist/src", folder), { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".js")).map(file => join("dist/src", folder, file)));
  from.push("dist/src/mcp.js", "dist/src/task-socket.js", "dist/src/task-service.js");
  const seen = new Set<string>();
  const follow = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, , name] of source(file).matchAll(/(?:\bfrom|\bimport\s*\(?)\s*(["'`])(\.[^"'`]+)\1/g)) follow(resolve(file, "..", name!));
  };
  for (const file of from) follow(resolve(file));
  assert.ok(from.length > 40 && seen.size >= from.length);
  const reached = () => [...seen].filter(file => /dashboard\/transfer\/|shared\/transfer\.js|actions\/transfers\.js/.test(file));
  // The words, the shapes and the text of paths. A new one has to be named here on purpose.
  assert.deepEqual(reached().map(file => relative("dist", file)).sort(), ["dashboard/src/shared/transfer.js", "src/dashboard/transfer/contract.js", "src/dashboard/transfer/names.js", "src/dashboard/transfer/places.js"]);
  for (const name of ["desk", "record", "requests", "reader", "disk", "running", "running-store", "talk", "received", "news", "news-wake", "none"]) {
    assert.ok(existsSync(join("dist/src/dashboard/transfer", `${name}.js`)) && !seen.has(resolve("dist/src/dashboard/transfer", `${name}.js`)), name);
  }
  // The assembly does, so this would be seen.
  follow(resolve("dist/src/dashboard/assembly.js"));
  assert.ok(reached().length > 10);
});

test("only the inbox call of a joined chat reads the news, and only the next frame of that connection marks it as told, each in one place", () => {
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts")), uses: string[] = [];
  for (const file of all) uses.push(...(source(join("src", file)).replace(/\/\/.*/g, "").match(/\bnews!?\??\.(?:untold|handed|told|loud|waking|waitingFor)\b(?:\([\w.]*)?/g) ?? []).map(found => `${file} ${found}`));
  assert.deepEqual(uses.sort(), ["dashboard/assembly.ts news.handed", "dashboard/assembly.ts news.told", "dashboard/assembly.ts news.untold", "dashboard/text/clients.ts news!.handed(agent", "dashboard/text/clients.ts news!.told(heard.agent", "dashboard/text/clients.ts news.untold(agent",
    "dashboard/text/clients.ts news.waitingFor(agent", "dashboard/transfer/news-wake.ts news.waking(clock"]);
  // newsBeside() is called once, and agent is the session of the connection there.
  const calls = source(join("src", "dashboard/text/clients.ts")).replace(/\/\/.*/g, "");
  // Every place that names it, so it cannot get another name and be asked for another chat. The first ones are an import, a parameter, its type and three questions whether it is there.
  assert.deepEqual((calls.match(/[\w$.]*\bnews\b\S*/g) ?? []).sort(), ["news.js\";", "news,", "news?:", "news", "news", "news)", "news.waitingFor(agent,", "news.untold(agent,", "news!.handed(agent,", "news!.told(heard.agent,"].sort());
  assert.match(calls, /=>\s+news \? news\.waitingFor\(agent, [^\n]*\n\s+const newsWaits = \(agent: string\) => !!news && [^\n]*/);
  // What the next frame marks comes from the inbox call of this connection, and goes with it.
  assert.deepEqual(calls.match(/connection\.heard = .*/g), ["connection.heard = { agent, ids: told.heard };", "connection.heard = null;"]);
  assert.match(calls, /const \{ heard \} = connection;\s+connection\.heard = null;\s+if \(heard\) storeAfter\(true, \(\) => news!\.told\(heard\.agent, heard\.ids, clock\(\)\)\);/);
  assert.deepEqual(calls.match(/newsBeside\([^)]*\)?/g), ["newsBeside(connection: Connection, agent: string, texts: HandedText[], takes: (id: string)", "newsBeside(connection, agent, open.texts, look.takes)"]);
  assert.match(calls, /function inbox\([^)]*\{ id, repeat, after \}[^)]*\) \{\s+const agent = self\.session;\s+goesOn\(agent\);/);
  assert.match(calls, /case "inbox": return inbox\(caller, connection, self, call, alone\);/);
});

test("only the calls of joined chats ask for a transfer, in one place", () => {
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  // The function is in desk.ts. The assembly hands it to the calls of joined chats, and those use it once.
  assert.match(source(join(folder, "desk.ts")), /async function ask\(session/);
  const asks: string[] = [];
  for (const file of all) {
    const text = source(join("src", file)).replace(/\/\/.*/g, "");
    asks.push(...(text.match(/(?:desk|files)\??\.ask\b/g) ?? []).map(found => `${file} ${found}`));
    if (file !== "dashboard/assembly.ts") assert.ok(!/\b(?:app|service|assembly)\??\.files\b/.test(text), file);
  }
  assert.deepEqual(asks.sort(), ["dashboard/assembly.ts desk.ask", "dashboard/text/clients.ts files.ask"]);
  // Every place where the calls of chats name what the assembly gave them, so it cannot get another name and be asked for another chat.
  // Each use is with the session of the proven connection. The last ones are a type, a field of a line, and the count of files in it.
  const calls = source(join("src", "dashboard/text/clients.ts")).replace(/\/\/.*/g, "");
  assert.deepEqual((calls.match(/[\w$.]*\bfiles\b\S*/g) ?? []).sort(), ["files!.isOut(line)", "files)", "files)", "files,", "files.ask(self.session,", "files.list(self.session),", "files.one(self.session,", "files?.takes(self.session,",
    "files?:", "done.files,", "files:", "files:", "files:"].sort());
  assert.doesNotMatch(calls, /\barguments\b/);
});
