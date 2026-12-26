import "./no-client.js";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { eventsProtocol, paths } from "../dashboard/src/live/contracts/wire.js";
import { createHost } from "../src/dashboard/host/index.js";
import { createPlaceholderProviders } from "../src/dashboard/host/placeholders.js";
import { cleanupChild, installedPackages, noStore } from "./helpers.js";
import { call, fakeTime, json, place, signIn, tab, within } from "./ar4-host-support.js";

// These are refused. If one is not, it still finds no client and no state of this user: the
// import has replaced the home folder and the PATH that a child gets. noStore keeps the
// credential store of this computer away.
const launch = (...args: string[]) =>
  spawnSync(process.execPath, [...noStore(), "dist/src/dashboard.js", ...args], { encoding: "utf8", timeout: 10_000 });

test("the launch refuses to start away from a terminal", () => {
  const plain = launch();
  assert.equal(plain.status, 1);
  // Refused before anything of the real workspace is opened.
  assert.match(plain.stderr, /Run this in a terminal/);
  // A pipe is not a terminal, so no sign-in link may be written to it.
  const piped = launch("--demo");
  assert.equal(piped.status, 1);
  assert.match(piped.stderr, /Run this in a terminal/);
  const unknown = launch("--demo", "--open");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^Usage: /);
  // The program for Codex: a name or an absolute path.
  for (const program of ["", "./codex", "tools/codex", "../codex", "tools\\codex"]) assert.match(launch("--codex", program).stderr, /^Usage: /, program);
  for (const program of ["codex", "/no/such/codex"]) assert.match(launch("--codex", program).stderr, /Run this in a terminal/);
  for (const run of [plain, piped, unknown]) assert.equal(run.stdout, "");
});

test("on Windows a full path for --codex that is no .exe is refused at the start, with the reason", () => {
  // Only the name of the system is pretended. Without a terminal nothing starts either way.
  // On this system a path with a drive counts as relative and gets the usage instead, so these
  // show only that the start asks. ar12-wake-programs.test.ts has the paths of Windows.
  const windows = (program: string) => spawnSync(process.execPath, ["--import", "data:text/javascript,Object.defineProperty(process,'platform',{value:'win32'})",
    "dist/src/dashboard.js", "--codex", program], { encoding: "utf8", timeout: 10_000, env: { ...process.env, LOCALAPPDATA: "C:\\none" } });
  for (const program of ["/no/such/codex.cmd", "/no/such/codex", "/no/such/codex.exe", ...process.platform === "win32" ? ["C:\\no\\such\\codex.cmd"] : []]) {
    const { status, stderr } = windows(program);
    assert.equal(status, 1);
    assert.match(stderr, /^On Windows --codex needs the full path of a program, with its drive, that ends in \.exe\./, program);
  }
  for (const program of ["//no/such/codex.EXE", "codex", ...process.platform === "win32" ? ["C:\\no\\such\\codex.EXE"] : []]) assert.match(windows(program).stderr, /^Run this in a terminal/, program);
  // The way to start it that the guide gives for each system.
  assert.match(windows("tools\\codex.exe").stderr, /^Usage: node dist\/src\/dashboard\.js \[--port[^]*\n +node dist\/src\/dashboard\.js --link\n/);
  if (process.platform !== "win32") assert.match(launch("--codex", "").stderr, /^Usage: npm run dashboard -- \[--port[^]*\n +npm run dashboard -- --link\n/);
});

test("a second Ctrl+C during the stop changes nothing and the lock is removed", async t => {
  // The real command from a copy of the build, with a small page next to it,
  // so the test does not depend on a built dashboard.
  const { root, assets } = place(t);
  const temp = join(root, "temp");
  mkdirSync(temp, { mode: 0o700 });
  cpSync("dist/src", join(root, "dist", "src"), { recursive: true });
  cpSync("dist/dashboard", join(root, "dist", "dashboard"), { recursive: true });
  mkdirSync(join(root, "dashboard"));
  cpSync(assets, join(root, "dashboard", "dist"), { recursive: true, filter: path => !path.endsWith("leak.txt") });
  symlinkSync(installedPackages(), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  // Only the terminal is pretended. It is what lets the link be printed.
  const child = spawn(process.execPath, [...noStore(), "--import", "data:text/javascript,process.stdout.isTTY=true",
    join(root, "dist", "src", "dashboard.js"), "--demo"],
  { env: { ...process.env, TMPDIR: temp }, stdio: ["ignore", "pipe", "inherit"] });
  cleanupChild(t, child);
  const exited = once(child, "exit");
  let printed = "";
  const link = await within(new Promise<string>((done, failed) => {
    child.stdout.on("data", chunk => {
      printed += chunk;
      const found = /(http:\/\/127\.0\.0\.1:\d+)\/#launch=([\w-]{43})\n[^]*Ctrl\+C/.exec(printed);
      if (found) done(found[0].split("\n")[0]!);
    });
    child.on("exit", () => failed(Error("The command ended early")));
  }), "the sign-in link", 15_000);
  assert.equal(readdirSync(temp).length, 1);

  // A tab that never closes its side keeps the stop going for a moment.
  const origin = new URL(link).origin;
  const host = { origin, port: Number(new URL(origin).port), launch: () => link, stop: async () => {} };
  const session = await signIn(host);
  const stuck = connect(host.port, "127.0.0.1");
  t.after(() => stuck.destroy());
  stuck.on("error", () => {});
  let heard = "";
  let wake = () => {};
  stuck.on("data", chunk => { heard += chunk; wake(); });
  const hears = (what: string) => within((async () => {
    while (!heard.includes(what)) await new Promise<void>(done => { wake = done; });
  })(), what);
  stuck.write(`GET ${paths.events} HTTP/1.1\r\nHost: 127.0.0.1:${host.port}\r\nOrigin: ${origin}\r\n` +
    `Sec-WebSocket-Protocol: ${eventsProtocol}, ${session.proof}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
    "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
  await hears('"type":"snapshot"');
  child.kill("SIGINT");
  await hears('"reason":"shutdown"');
  child.kill("SIGINT");
  assert.deepEqual(await within(exited, "the command to end", 10_000), [0, null]);
  assert.deepEqual(readdirSync(temp), []);
});

test("the placeholder providers carry one Freeze through the host", async t => {
  const time = fakeTime();
  const { state, actions } = createPlaceholderProviders(time.clock);
  const host = await createHost({ state, actions, clock: time.clock, timers: time.timers, ...place(t) });
  t.after(async () => {
    const stopped = host.stop();
    time.advance(60_000);
    await stopped;
  });
  const session = await signIn(host);
  const open = await tab(host, session);
  const first = await open.next();
  assert.deepEqual(first.type === "snapshot" && [first.view.name, first.view.mode, first.view.agents, first.view.capabilities],
    ["Placeholder workspace", "live", [], { freeze: { available: true } }]);

  const send = (intent: object) => call(host, paths.intents, json(intent, session.write)).then(reply => reply.json());
  const freeze = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
  assert.deepEqual(await send(freeze), { status: "confirmed", duplicate: false, version: 2, summary: "Dispatch is frozen." });
  const delta = await open.next();
  assert.deepEqual(delta.type === "delta" && delta.delta.set, { version: 2, policyVersion: 2, frozen: true });
  // The same operation again changes nothing and says so.
  assert.deepEqual(await send(freeze), { status: "confirmed", duplicate: true, version: 2, summary: "Dispatch is frozen." });
  assert.equal((await send({ ...freeze, enabled: false })).code, "op_conflict");
  assert.equal((await send({ ...freeze, operationId: "op-2", enabled: false })).code, "stale");
  assert.equal((await send({ ...freeze, operationId: "op-3", actor: "moss" })).code, "unavailable");
  assert.equal((await send({ operationId: "op-4", expectedVersion: 2, kind: "cancel", taskId: "t", taskVersion: 1 })).code, "unavailable");
  assert.equal((await send({ ...freeze, operationId: "op-5", enabled: false, policyVersion: 2 })).status, "confirmed");
  await open.next();
  assert.equal(open.frames.length, 3);
  assert.deepEqual((await call(host, paths.history, { headers: session.read })).json(), { entries: [], next: null });
});

test("the host never reads operator input or starts a process", () => {
  const folder = join("src", "dashboard", "host");
  const sources = [join("src", "dashboard.ts"), ...readdirSync(folder).map(name => join(folder, name))];
  assert.ok(sources.length > 5);
  for (const file of sources) {
    assert.doesNotMatch(readFileSync(file, "utf8"),
      /process\.stdin|node:readline|child_process|node:worker_threads|node:vm|\beval\(|new Function\(/, file);
  }
});
