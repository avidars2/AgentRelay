// How the assembled service starts, stops, fails and comes back. Every run
// uses a temporary directory. No real state directory or credential store.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, connect, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { assemble } from "../src/dashboard/assembly.js";
import { askForLink } from "../src/dashboard/host/relaunch.js";
import { lockName } from "../src/dashboard/host/lock.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { loopback } from "./ar4-devices-kit.js";
import { call, json, place, signIn, tokenOf, within } from "./ar4-host-support.js";
import { cleanupChild } from "./helpers.js";

const left = (directory: string) => readdirSync(directory, { recursive: true }).map(String)
  .filter(name => name.endsWith(".sock") || name.endsWith(".lock") || name.endsWith(".takeover")).sort();

test("a stop gives everything back, and a second one waits for the first", async t => {
  const f = await assembled(t, { pairing: true });
  await f.team();
  await f.tab();
  assert.deepEqual(left(f.stateDirectory), [lockName, join("launch", "tasks.sock"), "tasks.sock"].sort());
  const first = f.app.stop();
  assert.equal(f.app.stop(), first);
  f.time.advance(5_000);
  await within(first, "the stop");
  assert.equal(f.time.pending, 0);
  assert.deepEqual(left(f.stateDirectory), []);
  assert.equal(f.app.devices.port(), null);
  await assert.rejects(call(f.app, "/"));
});

test("a start that fails leaves no timer, lock or socket, and the next one works", async t => {
  const f = await assembled(t, { pairing: true });
  // A session with an end is what the clock of a start sets a timer for.
  const { builder } = await f.team();
  await f.running(builder);
  await f.stop();
  assert.equal(f.time.pending, 0);
  // The store refuses to record what became of the running task.
  const store = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => store.close());
  store.exec("CREATE TRIGGER broken BEFORE INSERT ON task_history BEGIN SELECT RAISE(ABORT, 'broken store'); END");
  await assert.rejects(assemble(f.setup), /broken store/);
  assert.equal(f.time.pending, 0);
  assert.deepEqual(left(f.stateDirectory), []);
  store.exec("DROP TRIGGER broken");
  const taken = createServer().listen(0, loopback);
  await once(taken, "listening");
  t.after(() => taken.close());
  const attempts: [Parameters<typeof assemble>[0], RegExp][] = [
    [{ ...f.setup, port: (taken.address() as AddressInfo).port }, /already in use/],
    [{ ...f.setup, assets: join(f.root, "nowhere") }, /./],
    [{ ...f.setup, port: 80 }, /port 80/]
  ];
  for (const [options, problem] of attempts) {
    await assert.rejects(assemble(options), problem);
    assert.equal(f.time.pending, 0, String(problem));
    assert.deepEqual(left(f.stateDirectory), [], String(problem));
  }
  await f.restart();
  assert.deepEqual(f.view().agents.map(item => item.name).sort(), ["Fable", "Sable"]);
});

test("a second service for the same workspace is refused and the first goes on", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  await assert.rejects(assemble(f.setup), /already running.*--link/);
  const id = await f.running(builder);
  assert.equal(f.row(id).phase, "running");
  assert.equal((await call(f.app, "/")).status, 200);
});

test("the service starts again after it was killed", { timeout: 30_000 }, async t => {
  const f = await assembled(t, { pairing: true });
  const { builder } = await f.team();
  const id = await f.running(builder);
  const { stateDirectory, assets } = f;
  await f.stop();
  const child = spawn(process.execPath, ["dist/tests/ar4-assembly-child.js", stateDirectory, assets, String(f.time.clock())],
    { env: { HOME: f.root }, stdio: ["ignore", "pipe", "inherit"] });
  cleanupChild(t, child);
  const exited = once(child, "exit");
  assert.match(String((await within(once(child.stdout, "data"), "the child", 15_000))[0]), /ready/);
  child.kill("SIGKILL");
  assert.deepEqual(await exited, [null, "SIGKILL"]);
  // What a kill leaves behind.
  assert.deepEqual(left(stateDirectory), [lockName, join("launch", "tasks.sock"), "tasks.sock"].sort());
  await f.restart();
  assert.equal(f.row(id).phase, "uncertain");
  const back = await f.peer(builder.identity);
  assert.equal((await back.call({ op: "status" })).error, undefined);
  assert.match(await askForLink(stateDirectory), /#launch=/);
});

test("the running service gives a new sign-in link over its private endpoint only", async t => {
  const f = await assembled(t);
  const unused = f.app.launch();
  const link = await askForLink(f.stateDirectory);
  assert.equal(new URL(link).origin, f.app.origin);
  const exchange = (from: string) => call(f.app, paths.session, json({ token: tokenOf(from) }, { origin: f.app.origin }));
  // The new link cancels the unused one. Who is signed in stays signed in.
  assert.equal((await exchange(unused)).status, 401);
  assert.equal((await exchange(link)).status, 200);
  assert.equal((await call(f.app, paths.history, { headers: f.session.read })).status, 200);
  // Anything but the one request ends the connection without an answer.
  for (const text of ['{"op":"link","extra":1}\n', '{"op":"status"}\n', "nonsense\n", "x".repeat(1_000)]) {
    const socket = connect(join(f.stateDirectory, "launch", "tasks.sock"));
    let heard = "";
    socket.on("data", chunk => { heard += chunk; });
    socket.on("error", () => {});
    socket.write(text);
    await within(once(socket, "close"), "the refusal");
    assert.equal(heard, "");
  }
  await f.stop();
  await assert.rejects(askForLink(f.stateDirectory), /No dashboard is running/);
  await assert.rejects(askForLink(join(f.root, "elsewhere")), /No dashboard is running/);
  assert.equal(existsSync(join(f.root, "elsewhere")), false);
});

test("the real command serves an empty workspace, gives a new link and stops once", { timeout: 60_000 }, async t => {
  // A copy of the build with a small page, and a home directory of its own.
  // Without --lan the command opens no credential store and no LAN listener.
  const { root, assets } = place(t);
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  cpSync("dist/src", join(root, "dist", "src"), { recursive: true });
  cpSync("dist/dashboard", join(root, "dist", "dashboard"), { recursive: true });
  mkdirSync(join(root, "dashboard"));
  cpSync(assets, join(root, "dashboard", "dist"), { recursive: true, filter: path => !path.endsWith("leak.txt") });
  symlinkSync(resolve("node_modules"), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  function run(...args: string[]) {
    // Only the terminal is pretended. It is what lets the link be printed.
    const child: ChildProcess = spawn(process.execPath, ["--import", "data:text/javascript,process.stdout.isTTY=true",
      join(root, "dist", "src", "dashboard.js"), ...args], { env: { HOME: home, PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"] });
    cleanupChild(t, child);
    const seen = { text: "", errors: "" };
    let wake = () => {};
    child.stdout!.on("data", chunk => { seen.text += chunk; wake(); });
    child.stderr!.on("data", chunk => { seen.errors += chunk; });
    const exited = once(child, "exit");
    void exited.then(() => wake());
    const says = (what: RegExp) => within((async () => {
      while (!what.test(seen.text)) {
        if (child.exitCode !== null) throw Error(`It ended early: ${seen.errors}`);
        await new Promise<void>(done => { wake = done; });
      }
      return what.exec(seen.text)!;
    })(), String(what), 20_000);
    return { child, seen, exited, says };
  }
  const linkText = /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}(?=\n)/;
  const service = run();
  const link = (await service.says(linkText))[0];
  await service.says(/Stop with Ctrl\+C/);
  // Everything it keeps is inside the temporary home directory.
  const state = join(home, "Library", "Application Support", "AgentRelay", "ar3");
  assert.ok(existsSync(join(state, "tasks.sqlite")));
  const again = run("--link");
  const fresh = (await again.says(linkText))[0];
  assert.deepEqual(await within(again.exited, "the end of --link"), [0, null]);
  await service.says(/A new sign-in link was asked for/);
  assert.notEqual(fresh, link);
  const { origin } = new URL(fresh);
  const host = { origin, port: Number(new URL(origin).port), launch: () => fresh, stop: async () => {} };
  assert.equal((await call(host, "/")).status, 200);
  await signIn(host);
  const second = run();
  assert.deepEqual(await within(second.exited, "the refusal", 20_000), [1, null]);
  assert.match(second.seen.errors, /already running/);
  assert.equal(second.seen.text, "");

  service.child.kill("SIGINT");
  service.child.kill("SIGINT");
  assert.deepEqual(await within(service.exited, "the end of the service", 10_000), [0, null]);
  assert.equal(service.seen.errors, "");
  assert.deepEqual(left(state), []);
  rmSync(home, { recursive: true });
});
