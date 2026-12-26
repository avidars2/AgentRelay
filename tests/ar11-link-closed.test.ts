// #48, step 5. Nothing in the shipped program can turn remote access on. The built entry point
// runs as a child with ar11-link-preload.ts, which lets it reach nothing real. Each run must
// first show that the service was up. Only then what is missing counts. All values are made up,
// lie in a temporary folder, and none comes from the real environment.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { paths } from "../dashboard/src/live/contracts/wire.js";
import { cleanupChild, installedPackages, noStore } from "./helpers.js";
import { applicationData } from "../src/paths.js";
import { call, json, place, signIn, within } from "./ar4-host-support.js";

type Note = [what: string, detail: string];
const preload = (log: string, more = "") => new URL(`./ar11-link-preload.js?log=${encodeURIComponent(log)}${more}`, import.meta.url).href;
const notesOf = (log: string) => readFileSync(log, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Note);

// A copy of the build with a small page beside it, a home, a temporary folder and an empty PATH.
function install(t: TestContext) {
  const { root, assets } = place(t);
  for (const name of ["home", "temp", "empty", "dashboard"]) mkdirSync(join(root, name), { mode: 0o700 });
  cpSync("dist/src", join(root, "dist", "src"), { recursive: true });
  cpSync("dist/dashboard", join(root, "dist", "dashboard"), { recursive: true });
  cpSync("dist/relay", join(root, "dist", "relay"), { recursive: true });
  cpSync(assets, join(root, "dashboard", "dist"), { recursive: true, filter: path => !path.endsWith("leak.txt") });
  symlinkSync(installedPackages(), join(root, "node_modules"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const env = { HOME: join(root, "home"), USERPROFILE: join(root, "home"), TMPDIR: join(root, "temp"), TEMP: join(root, "temp"), TMP: join(root, "temp"), PATH: join(root, "empty") };
  return { root, env };
}

// Starts it, uses it as a browser would, stops it, and gives what was written down.
async function run(t: TestContext, { root, env }: ReturnType<typeof install>, args: string[], more: Record<string, string> = {}, deliberate = "", secrets = "") {
  const log = join(root, `notes-${Math.random().toString(36).slice(2)}`);
  writeFileSync(log, "");
  const child = spawn(process.execPath, ["--import", preload(log, (deliberate && `&deliberate=${deliberate}`) + (secrets && `&secrets=${encodeURIComponent(secrets)}`)), join(root, "dist", "src", "dashboard.js"), ...args],
    { cwd: root, env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
  cleanupChild(t, child);
  const exited = once(child, "exit");
  let printed = "", complained = "";
  child.stderr.on("data", chunk => { complained += chunk; });
  const link = await within(new Promise<string>((done, failed) => {
    child.stdout.on("data", chunk => {
      printed += chunk;
      const found = /(http:\/\/127\.0\.0\.1:\d+\/#launch=[\w-]{43})\n[^]*Ctrl\+C/.exec(printed);
      if (found) done(found[1]!);
    });
    child.on("exit", () => failed(Error(`The command ended early: ${complained}`)));
  }), "the sign-in link", 20_000);
  const { origin, port } = new URL(link);
  const host = { origin, port: Number(port), launch: () => link, stop: async () => {} };
  const page = await call(host, "/");
  const session = await signIn(host);
  const history = await call(host, paths.history, { headers: session.read });
  // What the page at the machine would ask for remote access.
  const remote = [await call(host, paths.remote, { headers: session.read }), await call(host, paths.remote, json({ do: "on" }, session.write))].map(reply => reply.status);
  if (deliberate) await new Promise(done => setTimeout(done, 300));
  child.kill("SIGTERM");
  const [code] = await within(exited, "the command to end", 15_000);
  return { notes: notesOf(log), port: Number(port), remote, up: page.status === 200 && page.text.includes('id="root"') && history.status === 200 && code === 0, complained };
}
type Ran = Awaited<ReturnType<typeof run>>;

// The attempts that a run may make are named by the test. They were refused all the same.
function closed({ notes, up, complained }: Ran, named: RegExp[] = []) {
  const of = (what: string) => notes.filter(note => note[0] === what).map(note => note[1]);
  // First that it was up, or everything below would hold for a program that never started.
  assert.ok(up, `the service was up: ${complained}`);
  assert.ok(of("listens").includes("loopback"));
  assert.ok(of("module").includes("/dist/src/dashboard/host/index.js") && of("module").length > 50);
  assert.deepEqual(of("stands in").filter(name => name.endsWith("access.js")).length, 1);
  // Then that nothing of remote access was there.
  assert.deepEqual(of("module").filter(name => /\/dashboard\/remote\/|\/relay\//.test(name)), []);
  assert.deepEqual(of("door"), ["local"]);
  assert.deepEqual(of("refused").filter(what => !named.some(name => name.test(what))), []);
}

test("whatever the preload forbids throws and is written down", t => {
  const { root, env } = install(t);
  const log = join(root, "notes");
  writeFileSync(log, "");
  // Port 50009, because fetch itself refuses the low ones.
  const tries: [string, string][] = [
    ["program spawn", 'child.spawn("none")'], ["program spawnSync", 'child.spawnSync("none")'], ["program exec", 'child.exec("none")'], ["program execSync", 'child.execSync("none")'],
    ["program execFile", 'child.execFile("none")'], ["program execFileSync", 'child.execFileSync("none")'], ["program fork", 'child.fork("none")'],
    ["program spawn", "new child.ChildProcess().spawn({ file: 'none' })"], ["program spawn", 'named.spawn("none")'], ["thread none", 'new workers.Worker("none")'],
    ["connection connect", 'net.connect(9, "127.0.0.1")'], ["connection connect", 'net.connect("/none")'], ["connection connect", 'new net.Socket().connect(9)'], ["connection connect", 'tls.connect(9, "127.0.0.1")'],
    ["connection connect", 'http.get("http://127.0.0.1:50009/")'], ["connection connect", 'https.get("https://127.0.0.1:50009/")'], ["connection connect", 'await fetch("http://127.0.0.1:50009/")'],
    ["connection connect", 'await new Promise((_, no) => { new WebSocket("ws://127.0.0.1:50009/").onerror = no; })'], ["connection connect", 'await new Promise((_, no) => { new ws("ws://127.0.0.1:50009/").on("error", no); })'],
    ["udp createSocket", 'dgram.createSocket("udp4")'], ["udp bind", 'new dgram.Socket("udp4").bind()'], ["udp send", 'new dgram.Socket("udp4").send("a", 9)'],
    ["dns lookup", 'dns.lookup("a.example.com", () => {})'], ["dns resolve4", 'dns.resolve4("a.example.com", () => {})'], ["dns lookup", 'await promises.lookup("a.example.com")'],
    ["dns lookup", 'await promises.lookup("127.0.0.1")'], ["dns resolveTxt", 'await promises.resolveTxt("a.example.com")'], ["dns resolve", 'new dns.Resolver().resolve("a.example.com", () => {})'],
    ["dns resolveMx", 'await new promises.Resolver().resolveMx("a.example.com")'], ["dns reverse", 'await promises.reverse("127.0.0.1")'],
    ["listen undefined", 'net.createServer().listen(0)'], ["listen 0.0.0.0", 'net.createServer().listen(0, "0.0.0.0")'], ["listen localhost", 'net.createServer().listen({ port: 0, host: "localhost" })'], ["listen ::1", 'http.createServer().listen(0, "::1")']
  ];
  const script = join(root, "tries.mjs");
  writeFileSync(script, `
    import child from "node:child_process"; import * as named from "node:child_process"; import dgram from "node:dgram"; import dns from "node:dns"; import promises from "node:dns/promises";
    import http from "node:http"; import https from "node:https"; import net from "node:net"; import tls from "node:tls"; import workers from "node:worker_threads"; import ws from "ws";
    const open = [];
    const tries = [${tries.map(([, code]) => `async () => { ${code}; }`).join(",\n")}];
    for (const [i, go] of tries.entries()) await go().then(() => open.push(i), () => {});
    console.log(JSON.stringify(open));
    process.exit(0);`);
  const { stdout, stderr } = spawnSync(process.execPath, ["--import", preload(log), script], { cwd: root, env, encoding: "utf8", timeout: 20_000 });
  assert.deepEqual(JSON.parse(stdout || "null"), [], `${stderr}\n${tries.map(([, code], i) => `${i} ${code}`).join("\n")}`);
  const refused = notesOf(log).filter(note => note[0] === "refused").map(note => note[1]);
  assert.deepEqual(refused.map(line => line.split(" ").slice(0, 2).join(" ")), tries.map(([what]) => what));
});

test("the shipped program runs in every way without remote access", async t => {
  const place = install(t);
  const { root } = place;
  const free = 20_000 + Math.floor(Math.random() * 20_000);
  // Each option of the program, but for --help and --link, which start no service.
  const runs: [string, string[]][] = [
    ["no option", []], ["--port", ["--port", String(free)]], ["--demo", ["--demo"]],
    ["--codex with a path that is missing", ["--codex", join(root, "empty", "codex")]], ["--lan", ["--lan", "127.0.0.1"]]
  ];
  for (const [what, args] of runs) {
    const ran = await run(t, place, args);
    try { closed(ran); } catch (error) { throw Error(what, { cause: error }); }
    if (what === "--port") assert.equal(ran.port, free);
    if (what === "--lan") assert.deepEqual(ran.notes.filter(note => note[0] === "stands in").map(note => note[1]).sort(),
      ["/dist/src/dashboard/devices/credentials.js", "/dist/src/dashboard/host/access.js", "/dist/src/lan-discovery.js"]);
  }
});

test("nothing that is stored turns it on: access that was on, with its browser and its secrets", async t => {
  const place = install(t), stateDirectory = join(applicationData(process.platform, process.platform === "win32" ? { LOCALAPPDATA: join(place.env.HOME, "local") } : {}, place.env.HOME), "ar3");
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  // As the joined service leaves it when the operator had turned it on.
  const secrets = join(place.root, "secrets.json");
  const joined = (what: "make" | "again") => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [...noStore(), join(import.meta.dirname, "ar11-joined-child.js"), what, stateDirectory, secrets], { env: place.env, encoding: "utf8", timeout: 60_000 });
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout) as string[];
  };
  const listed = joined("make");
  assert.equal(listed.length, 1);
  const stored = () => {
    const db = new DatabaseSync(join(stateDirectory, "tasks.sqlite"));
    try { return ["dash_remote_self", "dash_remote_browsers", "dash_remote_log"].map(table => JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all())); } finally { db.close(); }
  };
  const before = stored(), permit = readFileSync(join(stateDirectory, "remote-access.permit"), "utf8");
  assert.match(before[0]!, /"mode":"on"/);
  // The two keys of the service, the secret of access and that of the browser, and what the computer has besides.
  assert.ok((JSON.parse(readFileSync(secrets, "utf8")) as unknown[]).length >= 4);
  for (const args of [[], ["--lan", "127.0.0.1"]]) {
    const ran = await run(t, place, args, { LOCALAPPDATA: join(place.env.HOME, "local") }, "", secrets);
    closed(ran);
    assert.deepEqual(ran.remote, [404, 404]);
    // For pairing the store is asked for the identity of the computer, and that is all.
    if (!args.length) assert.deepEqual(ran.notes.filter(([what]) => what === "store"), []);
    assert.deepEqual([stored(), readFileSync(join(stateDirectory, "remote-access.permit"), "utf8")], [before, permit]);
  }
  // It was good: the joined service comes back from the very same files.
  assert.deepEqual(joined("again"), listed);
});

test("no variable of the environment turns it on", async t => {
  const place = install(t);
  const { root } = place;
  // Every one that the sources read, and names that somebody might try.
  const values: Record<string, string> = {
    CLAUDE_CODE_SESSION_ID: "made-up", CLAUDE_PROJECT_DIR: root, CODEX_HOME: join(root, "home", "codex"), LOCALAPPDATA: join(root, "home", "local"), SystemRoot: join(root, "home", "windows"),
    AGENTRELAY_REMOTE: "1", AGENTRELAY_RELAY: "wss://agents.example.com", REMOTE: "1", RELAY: "wss://agents.example.com", RELAY_URL: "wss://agents.example.com"
  };
  const names = readEnvironment();
  assert.deepEqual(names.filter(name => !(name in values) && name !== "PATH"), []);
  closed(await run(t, place, [], values));
  closed(await run(t, place, ["--demo"], values));
});
// The names that the sources read from the environment, however they are given it.
function readEnvironment() {
  const names = new Set<string>();
  for (const file of readdirSync("src", { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts"))) {
    const text = readFileSync(join("src", file), "utf8");
    for (const [, name] of text.matchAll(/\benv\.(\w+)/g)) names.add(name!);
    for (const [, list] of text.matchAll(/\{([^{}]*)\} = (?:process\.)?env\b/g)) for (const name of list!.split(",")) names.add(name.split(/[:=]/)[0]!.trim());
    // By a name that is worked out: only the list of what a Codex program is given.
    if (/\benv\[/.test(text)) assert.equal(file, join("dashboard", "wake", "codex.ts"));
  }
  return [...names];
}

test("an added connection, an added listener or a loaded remote module fails the test above", async t => {
  const place = install(t);
  const seen: [string, (note: Note) => boolean][] = [
    ["connection", note => note[1].startsWith("connection connect")], ["listener", note => note[1] === "listen 0.0.0.0"],
    ["module", note => note[0] === "module" && note[1] === "/dist/src/dashboard/remote/index.js"]
  ];
  for (const [what, is] of seen) {
    const ran = await run(t, place, ["--demo"], {}, what);
    assert.ok(ran.up && ran.notes.some(is), what);
    assert.throws(() => closed(ran), assert.AssertionError, what);
  }
  const good = await run(t, place, ["--demo"]);
  closed(good);
  // The same notes without a service that was up prove nothing.
  assert.throws(() => closed({ ...good, up: false }), /the service was up/);
  assert.throws(() => closed({ ...good, notes: [...good.notes, ["door", "relay"]] }), assert.AssertionError);
});

test("the options of the program are those that the runs above have", () => {
  const text = readFileSync(resolve("src", "dashboard.ts"), "utf8");
  const [, options] = /parseArgs\(\{ options: \{([^]*?)\n    \} \}\)/.exec(text)!;
  assert.deepEqual([...options!.matchAll(/(\w+): \{ type/g)].map(([, name]) => name).sort(), ["codex", "demo", "help", "lan", "link", "port"]);
  assert.doesNotMatch(text, /\bremote|\brelay\b/i);
  // The one option that would join it, and the second argument that only tests give.
  assert.doesNotMatch(text, /remoteAccess|joinRemote|seams/);
  assert.equal([...text.matchAll(/\bassemble\(/g)].length, 1);
});
