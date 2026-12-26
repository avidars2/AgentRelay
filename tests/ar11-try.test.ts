// #49, step 7d. The starter for the first try on one computer: which folder it takes, what it
// starts and what is left after it. The relay is a real process on loopback, the credential store
// is a stand-in, and the home folder is a temporary one.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, Server } from "node:net";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { RemoteAccess, RemoteAsk, RemoteDo } from "../dashboard/src/live/contracts/remote.js";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { applicationData } from "../src/paths.js";
import { markName, openPractice, practiceFolder } from "../try/practice.js";
import { startTry, type Try } from "../try/start.js";
import { memoryCredentials } from "./ar4-devices-kit.js";
import { call, json, signIn, within } from "./ar4-host-support.js";
import { pageFolder } from "./ar11-relay-app-kit.js";
import { cleanupChild, disposable, installedPackages, noStore } from "./helpers.js";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check: () => unknown, what: string, ms = 15_000) {
  for (const end = Date.now() + ms; !await check();) {
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await new Promise(done => setTimeout(done, 25));
  }
}
const isFree = (port: number) => new Promise<boolean>(done => {
  const server = createServer().once("error", () => done(false));
  server.listen(port, "127.0.0.1", () => { server.close(() => done(true)); });
});
const room = "A".repeat(43);

test("a folder with a real workspace or with anything else is refused, and nothing in it changes", async t => {
  const home = disposable(t), real = join(home, "AgentRelay");
  mkdirSync(join(real, "ar3"), { recursive: true, mode: 0o700 });
  new DatabaseSync(join(real, "ar3", "tasks.sqlite")).close();
  const other = (name: string, fill: (folder: string) => void) => {
    const folder = join(home, name);
    mkdirSync(folder, { mode: 0o700 });
    fill(folder);
    return folder;
  };
  const link = join(home, "link");
  symlinkSync(real, link);
  const refused: [string, RegExp][] = [
    [real, /belongs to your real AgentRelay/], [join(real, "ar3"), /belongs to your real/], [join(real, "practice"), /belongs to your real/], [home, /belongs to your real/],
    [link, /must not be a link/], [join(link, "practice"), /belongs to your real/],
    // A real one somewhere else, as a copy or from another user name.
    [other("copy", folder => { cpSync(join(real, "ar3"), folder, { recursive: true }); }), /no practice workspace/],
    [other("notes", folder => { writeFileSync(join(folder, "a.txt"), "a"); }), /no practice workspace/],
    [other("empty mark", folder => { writeFileSync(join(folder, markName), ""); }), /no practice workspace/],
    [other("other mark", folder => { writeFileSync(join(folder, markName), JSON.stringify({ practice: 1, port: 80, room: null })); }), /no practice workspace/],
    [other("linked mark", folder => {
      writeFileSync(join(home, "mark"), JSON.stringify({ practice: 1, port: 50_000, room: null }));
      symlinkSync(join(home, "mark"), join(folder, markName));
    }), /no practice workspace/],
    [other("open to others", folder => {
      writeFileSync(join(folder, markName), JSON.stringify({ practice: 1, port: 50_000, room: null }));
      chmodSync(folder, 0o755);
    }), /Private user-owned directory required/]
  ];
  const all = () => (readdirSync(home, { recursive: true, encoding: "utf8" })).sort();
  const before = all();
  for (const [folder, why] of refused) await assert.rejects(openPractice(folder, real), why, folder);
  assert.deepEqual(all(), before);
  // The usual one stands beside the real one.
  assert.equal(practiceFolder(), `${applicationData()} practice`);
});

test("a new folder gets a free port and keeps it, and a port that somebody else has is refused", async t => {
  const home = disposable(t), folder = join(home, "practice"), first = await openPractice(folder, join(home, "real"));
  assert.ok(first.port >= 1024 && ![4173, 4174, 4319].includes(first.port));
  first.room = room;
  const again = await openPractice(folder, join(home, "real"));
  assert.deepEqual([again.port, again.room], [first.port, room]);
  const other = createServer();
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(first.port, "127.0.0.1", done); });
  await assert.rejects(openPractice(folder, join(home, "real")), new RegExp(`Another program uses port ${first.port}`));
  await new Promise(done => { other.close(done); });
  assert.equal((await openPractice(folder, join(home, "real"))).port, first.port);
});

// The page at the machine, without a browser.
async function machine(it: Try) {
  const host = { origin: it.origin, port: Number(new URL(it.origin).port), launch: it.launch, stop: async () => {} };
  const session = await signIn(host);
  return {
    async ask<K extends RemoteDo>(body: RemoteAsk<K>) {
      const reply = await call(host, paths.remote, json(body, session.write));
      assert.equal(reply.status, 200, reply.text);
      return (reply.json() as { answer: { ok: boolean } }).answer;
    },
    async read() { return (await call(host, paths.remote, { headers: session.read })).json() as RemoteAccess; }
  };
}

test("it starts the practice workspace and the real relay on loopback alone, and a stop leaves nothing", async t => {
  const folder = join(disposable(t), "practice"), assets = pageFolder(t), vault = memoryCredentials(), said: string[] = [];
  const hosts: unknown[] = [], { listen } = Server.prototype;
  t.mock.method(Server.prototype, "listen", function (this: Server, ...given: unknown[]) {
    const [first, second] = given as [{ path?: string; host?: string } | string | number, unknown];
    hosts.push(typeof first === "object" ? first.path ? "socket" : first.host : typeof first === "string" ? "socket" : second);
    return (listen as (...args: unknown[]) => Server).apply(this, given);
  });
  const options = { folder, assets, credentials: vault.store, say: (text: string) => { said.push(text); } };
  let it = await startTry(options);
  t.after(() => it.stop());
  // Until access was turned on nobody asked the store, and no relay runs, because it has no name to know.
  assert.deepEqual([it.link(), it.relayRuns, vault.kept.size, existsSync(join(folder, "state", "tasks.sqlite"))], ["none", false, 0, true]);
  let page = await machine(it);
  assert.deepEqual(await page.ask({ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } }), { ok: true });
  assert.deepEqual(await page.ask({ do: "on" }), { ok: true });
  await until(() => it.link() === "connected", "the link");
  const port = Number(new URL(it.page).port), pid = it.relayPid!;
  const { workspace } = await page.read();
  // It is the real relay with its own policy, for this one workspace.
  const reply = await fetch(`http://localhost:${port}/`), text = await reply.text();
  assert.match(reply.headers.get("content-security-policy")!, new RegExp(`connect-src ws://localhost:${port}; .*frame-ancestors 'none'`));
  assert.ok(text.includes(workspace!) && alive(pid) && pid !== process.pid);
  assert.deepEqual([...new Set(hosts)].sort(), ["127.0.0.1", "::1", "socket"]);
  // The second address was only looked at. Nothing stays there.
  assert.equal(hosts.filter(host => host === "::1").length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, markName), "utf8")), { practice: 1, port, room: workspace });

  // Ctrl+C reaches it too, and it waits for the goodbyes of the service.
  process.kill(pid, "SIGINT");
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual([alive(pid), it.link()], [true, "connected"]);
  await it.relayOff();
  assert.equal(alive(pid), false);
  await until(() => it.link() === "waiting", "the loss of the link");
  await it.relayOn();
  await until(() => it.link() === "connected", "the link again");
  const second = it.relayPid!;
  await it.stop();
  const left = alive(second);
  // A relay that is left would keep this test running.
  if (left) process.kill(second, "SIGKILL");
  assert.deepEqual([left, await isFree(port), it.stop() === it.stop()], [false, true, true]);
  await assert.rejects(fetch(it.origin));

  // The same folder again: access comes back by itself, under the same address.
  it = await startTry(options);
  assert.equal(it.page, `http://localhost:${port}`);
  await until(() => it.link() === "connected", "the link after the restart");
  page = await machine(it);
  // Other keys have another name, and the relay is started for that one.
  assert.deepEqual(await page.ask({ do: "start_over" }), { ok: true });
  assert.deepEqual(await page.ask({ do: "on" }), { ok: true });
  const { workspace: next } = await page.read();
  assert.ok(next && next !== workspace);
  await until(() => fetch(`http://localhost:${port}/`).then(async reply => (await reply.text()).includes(next), () => false), "the relay with the new name");
  await it.stop();
  assert.deepEqual(said, []);
  // The store was only asked for entries of this practice workspace.
  assert.ok([...vault.kept.keys()].every(name => /^(remote\.(key|room|access)|browser)\./.test(name)));
});

test("the made-up agents take work, wait for approvals and do it, and nobody else is in there", async t => {
  const it = await startTry({ folder: join(disposable(t), "practice"), assets: pageFolder(t), credentials: memoryCredentials().store, say() {} });
  t.after(() => it.stop());
  const view = it.view;
  await until(() => view().approvals.length === 2 && view().tasks.some(task => task.phase === "running"), "the made-up work");
  assert.deepEqual(view().agents.map(({ name, role }) => [name, role]).sort(), [["Harbour lead", "orchestrator"], ["Lamp keeper", "builder"]]);
  assert.deepEqual([view().clients, view().machines.map(({ name }) => name), view().tasks.length], [[], ["Practice computer"], 4]);
  assert.equal(view().runsFrom, undefined);
});

test("a port that is taken meanwhile and a relay that dies are told, and the service goes on", async t => {
  const said: string[] = [], it = await startTry({ folder: join(disposable(t), "practice"), assets: pageFolder(t), credentials: memoryCredentials().store, say: text => { said.push(text); } });
  t.after(() => it.stop());
  const page = await machine(it), port = Number(new URL(it.page).port);
  const other = createServer(socket => socket.destroy());
  t.after(() => { other.close(); });
  await new Promise<void>(done => { other.listen(port, "127.0.0.1", done); });
  await page.ask({ do: "set_up", addresses: { page: it.page, relayAddress: it.relayAddress, way: "alone" } });
  await page.ask({ do: "on" });
  await until(() => said.length, "the word about the port");
  assert.deepEqual([said.splice(0), it.relayRuns], [["The practice relay did not start. The system said EADDRINUSE."], false]);
  await new Promise(done => { other.close(done); });
  await it.relayOn();
  await until(() => it.link() === "connected", "the link");
  process.kill(it.relayPid!, "SIGKILL");
  await until(() => said.length, "the word about the end");
  assert.deepEqual([said, it.relayRuns, (await page.read()).open], [["The practice relay has ended."], false, true]);
});

// The command as somebody types it. It thinks that it has a terminal, and the stand-in for the store
// ends it with 9 as soon as the program of the store is asked for.
const terminal = `data:text/javascript,${encodeURIComponent('Object.defineProperty(process.stdout, "isTTY", { value: true })')}`;
function command(t: TestContext, args: string[], preloads = [...noStore(), "--import", terminal]) {
  const root = disposable(t), home = join(root, "home");
  mkdirSync(home);
  // The build, with a page beside it.
  for (const name of ["src", "dashboard", "relay", "try"]) cpSync(join("dist", name), join(root, "dist", name), { recursive: true });
  cpSync(pageFolder(t), join(root, "dashboard", "dist"), { recursive: true });
  symlinkSync(installedPackages(), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const child = spawn(process.execPath, [...preloads, join(root, "dist", "try", "main.js"), ...args], { cwd: root, env: { HOME: home, PATH: "" }, stdio: ["pipe", "pipe", "pipe"] });
  cleanupChild(t, child);
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { out += chunk; });
  return { root, home, child, out: () => out, ended: once(child, "exit").then(([code]) => code as number | null) };
}
// As after an earlier try, so the relay starts at once.
async function earlier(t: TestContext) {
  const home = disposable(t), folder = join(home, "practice"), place = await openPractice(folder, join(home, "real"));
  place.room = room;
  return { folder, port: place.port };
}
const answers = (port: number) => fetch(`http://127.0.0.1:${port}/health`).then(reply => reply.ok, () => false);

test("the command prints what the operator needs and no secret, takes its words, and Ctrl+C ends all of it", async t => {
  const { folder, port } = await earlier(t), run = command(t, ["--folder", folder]);
  await until(() => run.out().includes("Stop with Ctrl+C."), "the text of the command");
  await until(() => answers(port), "the relay");
  const text = run.out();
  assert.ok(text.includes(`http://localhost:${port}`) && text.includes(`ws://localhost:${port}`) && /http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43}\n/.test(text), text);
  // Nothing long but the sign-in link and the folder.
  assert.deepEqual(text.replace(/#launch=[\w-]{43}/, "").replaceAll(folder, "").match(/[\w-]{32,}/g), null);
  run.child.stdin.write("relay off\n");
  await until(() => run.out().includes("The practice relay is off."), "the end of the relay");
  assert.equal(await answers(port), false);
  run.child.stdin.write("relay on\n");
  await until(() => run.out().includes("The practice relay is on."), "the relay again");
  assert.equal(await answers(port), true);
  run.child.kill("SIGINT");
  assert.equal(await within(run.ended, "the end of the command", 15_000), 0, run.out());
  assert.match(run.out(), /Stopped\. Nothing of the try is running\.\n$/);
  assert.deepEqual([await answers(port), await isFree(port)], [false, true]);
  // Nothing was written into the home folder but by a try without --folder.
  assert.deepEqual(readdirSync(run.home), []);
});

test("the relay ends also when the command is killed", async t => {
  const { folder, port } = await earlier(t), run = command(t, ["--folder", folder]);
  await until(() => answers(port), "the relay");
  run.child.kill("SIGKILL");
  await run.ended;
  await until(async () => await isFree(port), "the end of the relay");
});

test("without a terminal, with a wrong option or on a real workspace the command does nothing", async t => {
  const none = command(t, [], noStore());
  assert.equal(await within(none.ended, "the end of the command", 15_000), 1);
  assert.match(none.out(), /Run this in a terminal/);
  const wrong = command(t, ["--lan", "127.0.0.1"]);
  assert.equal(await within(wrong.ended, "the end of the command", 15_000), 1);
  assert.match(wrong.out(), /^Usage: node dist\/try\/main\.js/);
  const real = disposable(t);
  new DatabaseSync(join(real, "tasks.sqlite")).close();
  const run = command(t, ["--folder", real]);
  assert.equal(await within(run.ended, "the end of the command", 15_000), 1);
  assert.match(run.out(), /no practice workspace\. Nothing was changed/);
  for (const { home } of [none, wrong, run]) assert.deepEqual(readdirSync(home), []);
});

test("nothing that ships names the starter, and only the starter turns remote access on", () => {
  const read = (file: string) => readFileSync(resolve(file), "utf8");
  const listed = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(file => /\.([cm]?[jt]sx?|json|sh|ps1|toml)$/.test(file) && !/(^|[\\/])(node_modules|dist)[\\/]/.test(file)).map(file => join(folder, file));
  // The package has no list of files and no program, so what is started is what its scripts name. None of
  // them names this folder, and neither does the one image that is built from here.
  const pack = JSON.parse(read("package.json")) as Record<string, unknown> & { scripts: Record<string, string> };
  assert.deepEqual([pack.private, ...["files", "bin", "main", "exports"].map(name => pack[name])], [true, undefined, undefined, undefined, undefined]);
  assert.ok(Object.values(pack.scripts).length > 5 && Object.values(pack.scripts).every(line => !/\btry\b/.test(line)));
  assert.doesNotMatch(read(join("relay", "Dockerfile")), /\btry\//);
  assert.deepEqual(readdirSync("try").sort(), ["main.ts", "practice.ts", "relay.ts", "start.ts"]);
  const shipped = ["src", join("dashboard", "src"), join("relay", "src"), "plugins", "scripts"].flatMap(listed);
  assert.ok(shipped.length > 150);
  // However it is written: in an import, or as a path to a program.
  assert.deepEqual(shipped.filter(file => /["'`/]try\/|["'`]try["'`]/.test(read(file))), []);
  // Who gives the assembly its option, who lets a page at localhost be the remote one, and who takes
  // the real store.
  const all = [...shipped, ...listed("try")], naming = (what: RegExp) => all.filter(file => what.test(read(file).replace(/^\s*\/\/.*$/gm, "")));
  const start = join("try", "start.ts"), remote = join("src", "dashboard", "remote"), assembly = join("src", "dashboard", "assembly.ts");
  assert.deepEqual(naming(/\bassemble\(/), [assembly, join("src", "dashboard.ts"), start].sort());
  assert.deepEqual(naming(/\bremoteAccess\b/), [assembly, start]);
  assert.deepEqual(naming(/\blocalPage\b/), [join(remote, "join.ts"), join(remote, "state.ts"), start]);
  assert.deepEqual(naming(/\blocalPage: true\b/), [start]);
  assert.deepEqual(listed("try").filter(file => /platformCredentialStore/.test(read(file))), [join("try", "main.ts")]);
  // No listener for other computers, no search for them and no program of a client.
  assert.doesNotMatch(listed("try").map(read).join("\n"), /\bpairing\b|\bdiscover\b|\bcodex\b|0\.0\.0\.0|--lan/);
  assert.deepEqual(read(join("try", "relay.ts")).match(/.*\.listen\(.*/g), ['    await relay.listen(port, "127.0.0.1");']);
});
