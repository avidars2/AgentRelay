// How the assembled service starts, stops, fails and comes back. Every run
// uses a temporary directory. No real state directory or credential store.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, connect, type AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { assemble } from "../src/dashboard/assembly.js";
import { linkRequests, requestLink } from "../src/dashboard/host/relaunch.js";
import { lockName } from "../src/dashboard/host/lock.js";
import { taskEndpoint, windowsScripts } from "../src/dashboard/sessions/ipc.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { loopback, station } from "./ar4-devices-kit.js";
import { call, json, place, signIn, tokenOf, within } from "./ar4-host-support.js";
import { cleanupChild, installedPackages, noStore } from "./helpers.js";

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
  // A first start with pairing leaves the identity of this computer, and only that.
  assert.equal(f.vault.kept.size, 1);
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
  assert.equal(await requestLink(stateDirectory), true);
});

test("a new sign-in link appears only in the terminal of the service, at most one in 30 seconds", async t => {
  const f = await assembled(t);
  const unused = f.app.launch();
  const ask = async (text: string) => {
    const socket = connect(join(f.stateDirectory, "launch", "tasks.sock"));
    let heard = "";
    socket.on("data", chunk => { heard += chunk; });
    socket.on("error", () => {});
    socket.write(text);
    await within(once(socket, "close"), "the end of the request");
    return heard;
  };
  // Everything that the one who asks can see.
  assert.equal(await ask('{"op":"new_link"}\n'), '{"shown":true}\n');
  assert.equal(f.terminal.length, 1);
  const link = f.terminal[0]!;
  assert.equal(new URL(link).origin, f.app.origin);
  for (let again = 0; again < 20; again++) assert.equal(await ask('{"op":"new_link"}\n'), '{"shown":false}\n');
  assert.equal(f.terminal.length, 1);
  const exchange = (from: string) => call(f.app, paths.session, json({ token: tokenOf(from) }, { origin: f.app.origin }));
  // The new link cancels the unused one. Who is signed in stays signed in.
  assert.equal((await exchange(unused)).status, 401);
  assert.equal((await exchange(link)).status, 200);
  assert.equal((await call(f.app, paths.history, { headers: f.session.read })).status, 200);
  f.time.advance(linkRequests.everyMs - 1);
  assert.equal(await requestLink(f.stateDirectory), false);
  f.time.advance(1);
  assert.equal(await requestLink(f.stateDirectory), true);
  assert.equal(f.terminal.length, 2);
  // Anything but the one request ends the connection without an answer.
  f.time.advance(linkRequests.everyMs);
  for (const text of ['{"op":"new_link","extra":1}\n', '{"op":"status"}\n', "nonsense\n", "x".repeat(1_000)]) {
    assert.equal(await ask(text), "");
  }
  assert.equal(f.terminal.length, 2);
  await f.stop();
  await assert.rejects(requestLink(f.stateDirectory), /No dashboard is running/);
  await assert.rejects(requestLink(join(f.root, "elsewhere")), /No dashboard is running/);
  assert.equal(existsSync(join(f.root, "elsewhere")), false);
});

// It shows what is said and sent for each answer of the checks, not what Windows answers.
test("on Windows a request without a dashboard says so, and one to a pipe that is not private is refused",
  { skip: process.platform === "win32" && "A socket file stands in for the pipe, and here it would be a real one" }, async t => {
    const before = process.cwd();
    const { root } = place(t);
    process.chdir(root);
    t.after(() => process.chdir(before));
    const state = "C:\\state", answers = { folder: "", pipe: "" };
    let pipes = ["another pipe"];
    const host = { platform: "win32" as const, env: { SystemRoot: "C:\\Windows" }, pipes: () => pipes, run: (_file: string, args: readonly string[]) =>
      ({ code: 0, stdout: args.at(-1) === windowsScripts.pipe ? answers.pipe : answers.folder }) };
    await assert.rejects(requestLink(state, host), /No dashboard is running/);
    mkdirSync(join(state, "launch"), { recursive: true });
    await assert.rejects(requestLink(state, host), { message: "Private user-owned directory required" });
    answers.folder = "private";
    await assert.rejects(requestLink(state, host), /No dashboard is running/);
    let came = 0;
    const server = createServer(socket => { came++; socket.on("error", () => {}); socket.on("data", () => { socket.end('{"shown":true}\n'); }); });
    t.after(() => { server.close(); });
    const { address } = taskEndpoint(join(state, "launch"), host);
    server.listen(address);
    await once(server, "listening");
    pipes = [address.split("\\").at(-1)!];
    await assert.rejects(requestLink(state, host), { message: "Private user-owned pipe required" });
    assert.equal(came, 0);
    answers.pipe = "private";
    assert.equal(await requestLink(state, host), true);
  });

test("silent clients cannot hold the place of one that asks for a link", async t => {
  const f = await assembled(t);
  const silent = [];
  for (let index = 0; index <= linkRequests.maxClients; index++) {
    const socket = connect(join(f.stateDirectory, "launch", "tasks.sock"));
    t.after(() => socket.destroy());
    socket.on("error", () => {});
    const closed = once(socket.resume(), "close");
    await once(socket, "connect");
    silent.push({ socket, closed });
  }
  // One more than there are places: the oldest had to go, and no other.
  await within(silent[0]!.closed, "the oldest silent client");
  assert.deepEqual(silent.slice(1).map(({ socket }) => socket.closed), silent.slice(1).map(() => false));
  assert.equal(await requestLink(f.stateDirectory), true);
});

// The built command in a folder of its own, with a small page and a home directory of its
// own. It starts no program at all: no-store.ts stands in for all of them. noted has every
// program that it wanted to start, every place where it listens, and "store" for each time
// that it asked for the credential store of this computer.
function command(t: TestContext) {
  const { root, assets } = place(t);
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  // The command looks for Codex itself, so its PATH is an empty folder.
  const programs = join(root, "programs");
  mkdirSync(programs);
  cpSync("dist/src", join(root, "dist", "src"), { recursive: true });
  cpSync("dist/dashboard", join(root, "dist", "dashboard"), { recursive: true });
  mkdirSync(join(root, "dashboard"));
  cpSync(assets, join(root, "dashboard", "dist"), { recursive: true, filter: path => !path.endsWith("leak.txt") });
  symlinkSync(installedPackages(), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  // Asking for the store starts nothing, so the copy says it itself.
  const log = join(root, "log"), store = join(root, "dist", "src", "dashboard", "devices", "credentials.js");
  const source = readFileSync(store, "utf8"), asks = /export function platformCredentialStore\(.*\) \{\n/;
  assert.match(source, asks);
  writeFileSync(store, 'import { appendFileSync as noteStore } from "node:fs";\n' +
    source.replace(asks, line => `${line}noteStore(${JSON.stringify(log)}, '["store"]\\n');\n`));
  const noted = () => readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line) as string[]);
  function run(terminal: boolean, ...args: string[]) {
    // Only the terminal is pretended. It is what lets the link be printed.
    const child: ChildProcess = spawn(process.execPath, [...(terminal ? ["--import", "data:text/javascript,process.stdout.isTTY=true"] : []), ...noStore(`?all&log=${encodeURIComponent(log)}`),
      join(root, "dist", "src", "dashboard.js"), ...args], { env: { HOME: home, PATH: programs }, stdio: ["ignore", "pipe", "pipe"] });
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
  return { home, run, noted };
}
const linkText = /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}(?=\n)/;

test("the real command serves an empty workspace, prints a new link when asked and stops once", { timeout: 60_000 }, async t => {
  // Without --lan the command opens no credential store and no LAN listener.
  const { home, run, noted } = command(t);
  const service = run(true);
  const link = (await service.says(linkText))[0];
  await service.says(/Stop with Ctrl\+C/);
  // Everything it keeps is inside the temporary home directory.
  const state = join(home, "Library", "Application Support", "AgentRelay", "ar3");
  assert.ok(existsSync(join(state, "tasks.sqlite")));
  // Whoever asks learns nothing. The link is in the terminal of the service.
  const again = run(false, "--link");
  assert.deepEqual(await within(again.exited, "the end of --link"), [0, null]);
  assert.deepEqual(again.seen, { text: "A new link was printed in the terminal where the dashboard is running\n", errors: "" });
  const fresh = (await service.says(/(?<=asked for with --link[^]*)http:\S+#launch=[\w-]{43}(?=\n)/))[0];
  const soon = run(false, "--link");
  assert.deepEqual(await within(soon.exited, "the refused --link"), [1, null]);
  assert.match(soon.seen.errors, /less than 30 seconds ago/);
  assert.doesNotMatch(soon.seen.text + soon.seen.errors, /launch=/);
  assert.notEqual(fresh, link);
  const { origin } = new URL(fresh);
  const host = { origin, port: Number(new URL(origin).port), launch: () => fresh, stop: async () => {} };
  assert.equal((await call(host, "/")).status, 200);
  await signIn(host);
  const second = run(true);
  assert.deepEqual(await within(second.exited, "the refusal", 20_000), [1, null]);
  assert.match(second.seen.errors, /already running/);
  assert.equal(second.seen.text, "");

  service.child.kill("SIGINT");
  service.child.kill("SIGINT");
  assert.deepEqual(await within(service.exited, "the end of the service", 10_000), [0, null]);
  assert.equal(service.seen.errors, "");
  assert.deepEqual(left(state), []);
  assert.deepEqual(noted().filter(([what]) => what !== "listen"), []);
  rmSync(home, { recursive: true });
});

test("the real command without --lan calls no credential store at its start, and one delete when trust is removed", { timeout: 60_000 }, async t => {
  // A workspace with a paired machine, and one whose secret could not be deleted.
  const f = await assembled(t, { pairing: true });
  const [laptop, old] = [await station(t, "Laptop").open(), await station(t, "Old").open()];
  await f.pair(laptop);
  await f.pair(old);
  f.vault.state.broken = true;
  confirmed(await f.submit({ kind: "device", machineId: old.id, action: "revoke", fingerprint: null }));
  const self = f.view().machines.find(item => item.host)!.id;
  await f.stop();
  const { home, run, noted } = command(t);
  const state = join(home, "Library", "Application Support", "AgentRelay", "ar3");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  cpSync(join(f.stateDirectory, "tasks.sqlite"), join(state, "tasks.sqlite"));
  const service = run(true);
  const link = (await service.says(linkText))[0];
  await service.says(/Stop with Ctrl\+C/);
  const { origin } = new URL(link);
  const host = { origin, port: Number(new URL(origin).port), launch: () => link, stop: async () => {} };
  const session = await signIn(host);
  // Only the page and the private sockets. No program, and nothing asked for the store.
  assert.deepEqual(noted().filter(([what]) => what !== "listen"), []);
  assert.deepEqual([...new Set(noted().map(([, at]) => at))].sort(), [loopback, "socket"]);
  const reply = await call(host, paths.intents, json({ operationId: "remove", expectedVersion: 0, kind: "device", machineId: laptop.id,
    action: "revoke", fingerprint: null }, session.write));
  assert.match(confirmed(reply.json() as Outcome).summary, /^Removed trust in Laptop\. /);
  // Only a Mac has this tool.
  assert.deepEqual(noted().filter(([what]) => what !== "listen"), [["store"], ...(process.platform !== "darwin" ? []
    : [["/usr/bin/security", "delete-generic-password", "-a", `peer.${self}.${laptop.id}`, "-s", "agentrelay.devices"]])]);
  service.child.kill("SIGINT");
  assert.deepEqual(await within(service.exited, "the end of the service", 10_000), [0, null]);
});
