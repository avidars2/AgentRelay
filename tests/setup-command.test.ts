import "./no-client.js";
import assert from "node:assert/strict";
import { spawn, spawnSync, type SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve, win32 } from "node:path";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { serveLinkRequests } from "../src/dashboard/host/relaunch.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { localAddress } from "../src/lan-peer.js";
import { applicationData } from "../src/paths.js";
import { cleanupChild, disposable } from "./helpers.js";

// Everything here runs on a copy of the program in a made-up checkout, with a made-up home,
// a stand-in for npm and one for the dashboard. The copy finds only what is beside it, so no
// real build, workspace or dashboard is in reach. No PATH is given either.
const program = resolve("agentrelay.mjs");
const { chooseAddress, endpoints, isPrivate, lineFor, nodePlaces, route, run, startFile } = await import(pathToFileURL(program).href);

// No backslash: Node itself loads no module from such a folder on macOS and Linux.
const hostile = "it's \"a\" $HOME `id` $(id) 100% %PATH% & ^ ! ; * ünï 漢字";
const startName = "Start AgentRelay.command";
const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

// The stand-in for a fitting Node: it only names its version, and is otherwise the real one.
function fakeNode(folder: string, npm = "") {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  const node = join(bin, "node");
  writeFileSync(node, `#!/bin/sh\nif [ "$1" = --version ]; then echo v24.19.7; exit; fi\nexec ${quote(process.execPath)} "$@"\n`);
  chmodSync(node, 0o755);
  if (npm) {
    const at = join(folder, "lib/node_modules/npm/bin");
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "npm-cli.js"), npm);
  }
  return node;
}

// Notes each call. The step that the file "fail" names fails.
const fakeNpm = `const fs = require("node:fs"), args = process.argv.slice(2).join(" ");
fs.appendFileSync("calls", args + "\\n");
fs.writeFileSync("path", process.env.PATH);
console.log("noise of npm");
if (fs.existsSync("fail") && fs.readFileSync("fail", "utf8") === args) { console.error("the reason"); process.exit(3); }`;

// Notes its arguments and ends with code 7, at once or after a Ctrl+C.
const fakeDashboard = `const fs = require("node:fs");
fs.writeFileSync("started", JSON.stringify(process.argv.slice(2)));
if (!fs.existsSync("stay")) process.exit(7);
let asked = 0;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {
  if (asked++) return;
  setTimeout(() => { fs.writeFileSync("stopped", signal); process.exit(7); }, 300);
});
setInterval(() => {}, 1000);
console.log("up");`;

function made(t: TestContext, folder = "checkout") {
  const root = disposable(t), home = join(root, "home"), checkout = join(root, folder);
  mkdirSync(home);
  mkdirSync(checkout);
  copyFileSync(program, join(checkout, "agentrelay.mjs"));
  const node = fakeNode(join(home, ".nvm/versions/node/v24.19.7"), fakeNpm);
  const text = (name: string) => existsSync(join(checkout, name)) ? readFileSync(join(checkout, name), "utf8") : "";
  // Another version is only pretended, so that the program looks for the stand-in.
  const old = "data:text/javascript,Object.defineProperty(process,'version',{value:'v18.20.0'})";
  const env = { HOME: home };
  return {
    root, home, checkout, node, text, env,
    calls: () => text("calls").trimEnd().split("\n").filter(Boolean),
    build() {
      for (const at of ["dist/src", "dashboard/dist", "node_modules"]) mkdirSync(join(checkout, at), { recursive: true });
      writeFileSync(join(checkout, "dashboard/dist/index.html"), "");
      writeFileSync(join(checkout, "dist/src/dashboard.js"), fakeDashboard);
    },
    command: ["--import", old, join(checkout, "agentrelay.mjs")],
    run(...args: string[]) {
      return spawnSync(process.execPath, [...this.command, ...args], { env, encoding: "utf8", timeout: 30_000 });
    },
    // In this process, for what a child cannot be given: a terminal, addresses, another system.
    async inside(args: string[], changes: object = {}) {
      const input = new PassThrough(), output = new PassThrough();
      let printed = "";
      output.on("data", chunk => { printed += chunk; });
      const code: number = await run(args, { env, home, checkout, version: "v18.20.0", input, output, errors: output, terminal: false,
        interfaces: () => ({}), route: async () => null, ...changes });
      return { code, printed };
    }
  };
}
const four = ["ci", "run build", "--prefix dashboard ci --ignore-scripts", "--prefix dashboard run build"];

test("setup goes on with a fitting Node and runs the four steps of the guide with it", t => {
  const place = made(t);
  const { status, stdout, stderr } = place.run("setup");
  assert.equal(status, 0, stderr);
  assert.deepEqual(place.calls(), four);
  assert.ok(stdout.includes(place.node));
  assert.doesNotMatch(stdout, /noise of npm|y\/N/);
  // What npm starts by name finds the same Node.
  assert.equal(place.text("path"), join(place.node, ".."));
  // Without a terminal nobody was asked, so the start file does not turn pairing on.
  assert.match(stdout, /for this computer only/);
  assert.doesNotMatch(process.platform === "darwin" ? place.text(startName) : stdout, /start --lan/);
  const guide = readFileSync("docs/ar12/guide.md", "utf8").replace(/\s+/g, " ");
  for (const step of four) assert.ok(guide.includes(`\`npm ${step}\``), step);
});

test("without a fitting Node setup and start say so and run nothing", async t => {
  const place = made(t);
  for (const verb of ["setup", "start"]) {
    const { code, printed } = await place.inside([verb], { versionOf: () => "v24.18.0" });
    assert.equal(code, 1);
    assert.match(printed, /needs Node 24\.19\.x.*v18\.20\.0[^]*https:\/\/nodejs\.org\//);
  }
  // One without its npm cannot build. Both that it can find here are stand-ins.
  const home = join(place.root, "other home"), other = fakeNode(join(home, ".nvm/versions/node/v24.19.3"));
  const bare = await place.inside(["setup"], { home, versionOf: (file: string) => file === other ? "v24.19.3" : null,
    version: "v24.19.0", execPath: fakeNode(join(place.root, "bare")) });
  assert.equal(bare.code, 1, bare.printed);
  assert.match(bare.printed, /with its npm/);
  assert.deepEqual(place.calls(), []);
});

test("the usual places of a Node, the newest first", () => {
  const folders: Record<string, string[]> = {
    "/h/.nvm/versions/node": ["v24.19.2", "v24.19.10", "v24.20.0", "v22.14.0", "system"],
    "C:\\L\\node-portable": ["node-v24.19.1-win-x64", "node-v24.19.1-win-x64.zip", "node-v24.2.0-win-x64"],
    "C:\\R\\nvm": ["v24.19.0", "v20.1.0"]
  };
  const list = (folder: string) => folders[folder] ?? [];
  const mac = nodePlaces({ platform: "darwin", env: {}, home: "/h", list });
  assert.deepEqual(mac.slice(0, 3), ["/h/.nvm/versions/node/v24.19.10/bin/node", "/h/.nvm/versions/node/v24.19.2/bin/node", "/opt/homebrew/opt/node@24/bin/node"]);
  assert.ok(mac.every((path: string) => !path.includes("v24.20") && !path.includes("v22")));
  assert.deepEqual(nodePlaces({ platform: "win32", env: { LOCALAPPDATA: "C:\\L", APPDATA: "C:\\R", ProgramFiles: "C:\\P" }, home: "C:\\h", list }),
    ["C:\\R\\nvm\\v24.19.0\\node.exe", "C:\\L\\node-portable\\node-v24.19.1-win-x64\\node.exe", "C:\\P\\nodejs\\node.exe"]);
});

test("a step that fails stops the rest, and only then its output is shown", t => {
  const place = made(t);
  writeFileSync(join(place.checkout, "fail"), "run build");
  const { status, stderr } = place.run("setup");
  assert.equal(status, 1);
  assert.deepEqual(place.calls(), four.slice(0, 2));
  assert.match(stderr, /noise of npm\nthe reason\n[^]*npm run build/);
  // The page of an earlier build is gone too, so the new service does not start with it.
  place.build();
  assert.equal(place.run("setup").status, 1);
  assert.equal(place.run("start").status, 1);
  assert.equal(place.text("started"), "");
  assert.equal(existsSync(join(place.checkout, startName)), false);
});

test("setup looks for the dashboard where the service listens", () => {
  const home = "/some/home";
  for (const platform of ["darwin", "linux"] as const) {
    const folder = join(applicationData(platform, {}, home), "ar3");
    assert.deepEqual(endpoints({ platform, env: {}, home }), [join(folder, "launch"), folder].map(at => taskEndpoint(at, { platform }).address));
  }
  for (const LOCALAPPDATA of ["C:\\Users\\Some One\\AppData\\Local", "d:/Data/Ünï"]) {
    const env = { LOCALAPPDATA, SystemRoot: "C:\\Windows" };
    const folder = win32.join(applicationData("win32", env, home), "ar3");
    assert.deepEqual(endpoints({ platform: "win32", env, home }),
      [win32.join(folder, "launch"), folder].map(at => taskEndpoint(at, { platform: "win32", env }).address));
  }
  assert.throws(() => endpoints({ platform: "win32", env: { LOCALAPPDATA: "\\\\server\\share" }, home }), /LOCALAPPDATA/);
});

test("setup refuses while a dashboard runs, asks it for no link and creates nothing", async t => {
  const place = made(t);
  const state = join(place.home, "Library/Application Support/AgentRelay/ar3");
  // Nothing runs, and setup leaves no trace of its question.
  assert.equal(place.run("setup").status, 0);
  assert.equal(existsSync(join(place.home, "Library")), false);
  const calls = place.calls().length;

  // The part of the real service that listens. It counts the links that it is asked for.
  let shown = 0;
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const service = await serveLinkRequests(state, { show: () => { shown++; }, clock: Date.now });
  const refused = await place.inside(["setup"]);
  await service.close();
  assert.equal(refused.code, 1);
  assert.match(refused.printed, /running[^]*Ctrl\+C/);
  assert.equal(shown, 0);

  // One that is still starting has only its task service. It is sent nothing either.
  let received = 0;
  const starting = createServer(socket => { socket.on("data", data => { received += data.length; }); socket.on("error", () => {}); });
  starting.listen(join(state, "tasks.sock"));
  await once(starting, "listening");
  const early = await place.inside(["setup"]);
  await new Promise(done => starting.close(done));
  assert.equal(early.code, 1);
  assert.equal(received, 0);
  assert.equal(place.calls().length, calls);
});

test("the one question, and the options that answer it", async t => {
  const place = made(t);
  const entry = { family: "IPv4", internal: false, netmask: "255.255.255.0" };
  const interfaces = () => ({ en0: [{ ...entry, address: "192.168.1.5" }] });
  const lan = async (args: string[], typed?: string) => {
    const input = new PassThrough();
    input.end(typed ?? "");
    const { code, printed } = await place.inside(["setup", ...args], { platform: "darwin", input, terminal: typed !== undefined, interfaces });
    assert.equal(code, 0, printed);
    return { asked: /Should this computer connect[^]*\[y\/N\]/.test(printed), on: / start --lan\n/.test(place.text(startName)) };
  };
  assert.deepEqual(await lan([], "y\n"), { asked: true, on: true });
  assert.deepEqual(await lan([], "perhaps\nYES\n"), { asked: true, on: true });
  for (const typed of ["\n", "n\n", "", "perhaps\n"]) assert.deepEqual(await lan([], typed), { asked: true, on: false }, typed);
  assert.deepEqual(await lan(["--lan"], "n\n"), { asked: false, on: true });
  assert.deepEqual(await lan(["--no-lan"], "y\n"), { asked: false, on: false });
  assert.deepEqual(await lan([]), { asked: false, on: false });

  // An address that was named goes into the file. One that this computer does not have is refused first.
  assert.equal((await place.inside(["setup", "--lan", "192.168.1.5"], { platform: "darwin", interfaces })).code, 0);
  assert.match(place.text(startName), / start --lan 192\.168\.1\.5\n/);
  const calls = place.calls().length;
  assert.equal((await place.inside(["setup", "--lan", "192.168.1.6"], { platform: "darwin", interfaces })).code, 1);
  assert.equal(place.calls().length, calls);
});

test("with a doubt about the address, setup ends with the one step that is left", async t => {
  const place = made(t), entry = { family: "IPv4", internal: false, netmask: "255.255.255.0" };
  const two = () => ({ en0: [{ ...entry, address: "192.168.1.5" }], bridge100: [{ ...entry, address: "192.168.64.1" }] });
  const line = (address: string) => `\n    ${quote(place.node)} ${quote(join(place.checkout, "agentrelay.mjs"))} setup --lan${address}\n`;
  const yes = () => { const input = new PassThrough(); input.end("y\n"); return { input, terminal: true, platform: "darwin" }; };
  for (const [interfaces, addresses] of [[two, [" 192.168.1.5", " 192.168.64.1"]], [() => ({}), [""]]] as const) {
    // After the question it is built, and there is no start file that cannot start.
    const before = place.calls().length;
    const asked = await place.inside(["setup"], { ...yes(), interfaces });
    assert.equal(asked.code, 1);
    assert.match(asked.printed, /one step is left\. No start file/);
    assert.equal(place.calls().length, before + 4);
    // With the option it is known before the build.
    const named = await place.inside(["setup", "--lan"], { platform: "darwin", interfaces });
    assert.equal(named.code, 1);
    assert.equal(place.calls().length, before + 4);
    // A start says the line that lasts first, and then how to go on without the other computers.
    place.build();
    const started = await place.inside(["start", "--lan"], { interfaces });
    assert.equal(started.code, 1);
    assert.ok(started.printed.indexOf(" setup --lan") < started.printed.indexOf(" start\n"));
    for (const { printed } of [asked, named, started]) {
      assert.doesNotMatch(printed, /ready|double-click|<address>/i);
      if (addresses[0]) assert.match(printed, /belong to this computer, not to the other one/);
      for (const address of addresses) assert.ok(printed.includes(line(address)), printed);
    }
    assert.equal(existsSync(join(place.checkout, startName)), false);
  }
  assert.equal(place.text("started"), "");
});

test("a line to paste holds the full paths, for the usual shell of the system", () => {
  assert.equal(lineFor({ platform: "darwin", checkout: "/it's $a" }, "/n b/node", "start"), "'/n b/node' '/it'\\''s $a/agentrelay.mjs' start");
  assert.equal(lineFor({ platform: "win32", checkout: "D:\\it's ‘a’ $b" }, "C:\\P F\\node.exe", "setup", "10.0.0.2"),
    "& 'C:\\P F\\node.exe' 'D:\\it''s ‘‘a’’ $b\\agentrelay.mjs' setup --lan 10.0.0.2");
});

test("options that do not fit show the usage and do nothing", t => {
  const place = made(t);
  for (const args of [[], ["other"], ["setup", "--lan", "--no-lan"], ["setup", "--no-lan", "--lan"], ["setup", "--codex", "codex"], ["setup", "--port", "1"],
    ["start", "--no-lan"], ["start", "--codex"], ["start", "--lan", "8.8.8.8"], ["start", "--lan", "192.168.1.5;id"], ["start", "more"]]) {
    const { status, stderr } = place.run(...args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stderr, /^Usage: /);
  }
  assert.equal(place.run("--help").status, 0);
  assert.deepEqual(place.calls(), []);
});

test("a file with the name of the start file that somebody else wrote stays", async t => {
  const place = made(t), file = join(place.checkout, startName);
  const setup = () => place.inside(["setup"], { platform: "darwin" });
  writeFileSync(file, "mine\n");
  const refused = await setup();
  assert.equal(refused.code, 1);
  assert.match(refused.printed, /was not written by this program/);
  assert.equal(readFileSync(file, "utf8"), "mine\n");
  assert.deepEqual(place.calls(), []);

  // A link is not followed, whatever it leads to.
  const other = made(t), linked = join(other.checkout, startName), target = join(other.root, "target");
  writeFileSync(target, startFile({ platform: "darwin", node: "/n", checkout: "/c" }));
  symlinkSync(target, linked);
  assert.equal((await other.inside(["setup"], { platform: "darwin" })).code, 1);
  assert.ok(lstatSync(linked).isSymbolicLink());

  // Its own file it writes again.
  const own = made(t);
  const interfaces = () => ({ en0: [{ family: "IPv4", internal: false, address: "10.1.2.3", netmask: "255.255.255.0" }] });
  assert.equal((await own.inside(["setup", "--lan"], { platform: "darwin", interfaces })).code, 0);
  assert.match(own.text(startName), /start --lan\n/);
  assert.equal((await own.inside(["setup", "--no-lan"], { platform: "darwin" })).code, 0);
  assert.doesNotMatch(own.text(startName), /start --lan/);
  assert.equal(lstatSync(join(own.checkout, startName)).mode & 0o777, 0o700);
});

test("the start file of macOS works from another folder, with any character in its paths", async t => {
  for (const folder of [hostile, "two\nlines"]) {
    const place = made(t, folder);
    place.build();
    // Its Node has such a path too, here with a backslash.
    const node = fakeNode(join(place.root, "node \\" + folder));
    const file = join(place.root, "moved.command");
    writeFileSync(file, startFile({ platform: "darwin", node, checkout: place.checkout }), { mode: 0o700 });
    const { status, stdout, stderr } = spawnSync(file, { cwd: "/", env: place.env, input: "\n", encoding: "utf8", timeout: 30_000 });
    // The code of the dashboard, after the pause that lets a person read the reason.
    assert.equal(status, 7, stderr);
    assert.match(stdout, /The reason is above\.\nPress Enter/);
    assert.equal(place.text("started"), "[]");
    assert.equal(stderr, "");
  }
});

test("the start file says so when its checkout is gone, and waits for Enter", async t => {
  const { root, env } = made(t), file = join(root, "moved.command");
  writeFileSync(file, startFile({ platform: "darwin", node: process.execPath, checkout: join(root, "gone") }), { mode: 0o700 });
  const child = spawn(file, { env, stdio: ["pipe", "pipe", "inherit"] });
  cleanupChild(t, child);
  let printed = "";
  for await (const chunk of child.stdout!) {
    printed += chunk;
    if (!printed.includes("Press Enter")) continue;
    // Long enough to end, if nothing held it.
    await wait(500);
    assert.equal(child.exitCode, null);
    child.stdin!.end("\n");
  }
  assert.match(printed, /not where it was/);
  if (child.exitCode === null) await once(child, "exit");
  assert.equal(child.exitCode, 1);
});

test("what setup leaves behind starts AgentRelay from a hostile path", t => {
  const place = made(t, hostile);
  const { status, stdout, stderr } = place.run("setup", "--no-lan");
  assert.equal(status, 0, stderr);
  place.build();
  const options = { cwd: "/", env: place.env, input: "\n", encoding: "utf8", timeout: 30_000 } as const;
  // On Linux there is only the line to type.
  const line = stdout.split("\n").find(text => text.endsWith(" start"));
  const started = process.platform === "darwin" ? spawnSync(join(place.checkout, startName), options) : spawnSync("/bin/sh", ["-c", line!], options);
  assert.equal(started.status, 7, started.stderr);
  assert.equal(place.text("started"), "[]");
});

test("the start file of Windows, by its text", () => {
  const node = "C:\\Prögram Files (x86)\\100% ^ & ! it's\\node.exe", checkout = "D:\\漢字 %PATH% `$x`; a&b^c!d!";
  const text: string = startFile({ platform: "win32", node, checkout, lan: "" });
  assert.doesNotMatch(text.replaceAll("\r\n", ""), /[\r\n\ufeff]/);
  const lines = text.split("\r\n");
  const at = (line: string) => { const index = lines.indexOf(line); assert.ok(index >= 0, line); return index; };
  // Between double quotes, with nothing but % doubled, and only after the console reads UTF-8.
  const paths = [at(`set "node=${node.replaceAll("%", "%%")}"`), at(`set "checkout=${checkout.replaceAll("%", "%%")}"`)];
  assert.ok(at("setlocal EnableExtensions DisableDelayedExpansion") < paths[0]! && at('"%SystemRoot%\\System32\\chcp.com" 65001 >nul') < paths[0]!);
  for (const [index, line] of lines.entries()) if (!paths.includes(index)) assert.match(line, /^[\x20-\x7e]*$/);
  const started = at('"%node%" "%checkout%\\agentrelay.mjs" start --lan');
  assert.equal(lines[started + 1], 'set "code=%errorlevel%"');
  // Only a good end goes past the pause.
  assert.equal(lines[started + 2], 'if "%code%"=="0" exit /b 0');
  assert.ok(at("goto failed") < at(":moved") && at(":moved") < at(":failed") && at(":failed") < at("pause & exit /b %code%"));
  // Every line is one of cmd's own commands or a full path. A name alone could be a program beside this file.
  for (const line of lines) assert.match(line, /^(@rem |@echo off$|setlocal |set "|if |goto |echo[ .]|pause |exit |:|"%(node|SystemRoot)%|$)/);
  assert.doesNotMatch(startFile({ platform: "win32", node, checkout }), /--lan/);
});

test("start needs a build, passes the exit code on and never adds --lan by itself", async t => {
  const place = made(t);
  const early = place.run("start");
  assert.equal(early.status, 1);
  assert.match(early.stderr, /agentrelay\.mjs' setup\n/);
  place.build();
  const interfaces = () => ({ en0: [{ family: "IPv4", internal: false, address: "10.1.2.3", netmask: "255.255.255.0" }] });
  const started = async (...args: string[]) => {
    const { code, printed } = await place.inside(["start", ...args], { interfaces, route: async () => "10.1.2.3" });
    assert.equal(code, 7, printed);
    return { args: JSON.parse(place.text("started")), printed };
  };
  assert.deepEqual((await started()).args, []);
  assert.deepEqual((await started("--codex", "/some/codex; id")).args, ["--codex", "/some/codex; id"]);
  const lan = await started("--lan", "--codex", "codex");
  assert.deepEqual(lan.args, ["--lan", "10.1.2.3", "--codex", "codex"]);
  assert.match(lan.printed, /10\.1\.2\.3 \(en0\)/);
  assert.deepEqual((await started("--lan", "10.1.2.3")).args, ["--lan", "10.1.2.3"]);
  // No address to choose: nothing is started.
  writeFileSync(join(place.checkout, "started"), "");
  assert.equal((await place.inside(["start", "--lan"])).code, 1);
  assert.equal((await place.inside(["start", "--lan", "10.1.2.4"], { interfaces })).code, 1);
  assert.equal(place.text("started"), "");
});

test("without a way out there is no address of it, and no VPN is suspected", async () => {
  // An address of IPv6 does not fit the socket, so this fails without any network.
  assert.equal(await route("::1"), null);
  assert.notEqual(await route(), "0.0.0.0");
});

test("the address for other computers: one is taken, none or a doubt is not", () => {
  const entry = (address: string, more = {}) => ({ family: "IPv4", internal: false, address, netmask: "255.255.255.0", ...more });
  const en0 = [{ ...entry("fe80::1"), family: "IPv6" }, entry("192.168.1.5")];
  const lo0 = [entry("127.0.0.1", { internal: true })];
  const pick = (interfaces: object, routed: string | null = null) => {
    const { address, name, problem, found } = chooseAddress(interfaces, routed);
    assert.equal(address === undefined, problem !== undefined);
    return address ? `${address} ${name}` : found.map((item: { address: string }) => item.address);
  };
  assert.equal(pick({ lo0, en0 }, "192.168.1.5"), "192.168.1.5 en0");
  assert.equal(pick({ lo0, en0 }), "192.168.1.5 en0");
  // Node 18 named the family with a number for a while.
  assert.equal(pick({ en0: [entry("10.0.0.2", { family: 4 })] }), "10.0.0.2 en0");
  assert.deepEqual(pick({ lo0, en1: [entry("203.0.113.9")], utun4: [entry("100.64.0.3")] }), []);
  assert.deepEqual(pick({ en0, bridge100: [entry("192.168.64.1")] }, "192.168.1.5"), ["192.168.1.5", "192.168.64.1"]);
  // A VPN: by its name, by its netmask, and because it has the way out.
  for (const name of ["utun3", "Tailscale", "OpenVPN TAP-Windows6", "wg0"]) assert.deepEqual(pick({ [name]: [entry("10.8.0.2")] }, "10.8.0.2"), ["10.8.0.2"], name);
  assert.deepEqual(pick({ odd0: [entry("10.8.0.2", { netmask: "255.255.255.255" })] }, "10.8.0.2"), ["10.8.0.2"]);
  assert.deepEqual(pick({ en0, utun4: [entry("100.64.0.3")] }, "100.64.0.3"), ["192.168.1.5"]);

  // The same addresses as the service, but for this computer's own.
  for (const address of ["10.0.0.1", "10.255.255.255", "192.168.0.1", "172.16.0.1", "172.31.9.9", "172.15.0.1", "172.32.0.1", "11.0.0.1", "192.169.0.1",
    "169.254.1.1", "100.64.0.1", "8.8.8.8", "10.0.0", "10.0.0.0.1", "10.0.0.256", "10.0.0.01", "192.168.1", "", "::1", "10.0.0.1 "]) assert.equal(isPrivate(address), localAddress(address), address);
  assert.equal(isPrivate("127.0.0.1"), false);
});

// A group of its own is what a terminal has for the programs in it. A signal to the group is
// what Ctrl+C does.
async function stopped(t: TestContext, place: ReturnType<typeof made>, file: string, args: string[], signal: NodeJS.Signals, group: boolean) {
  const options: SpawnOptions = { cwd: "/", env: place.env, stdio: ["pipe", "pipe", "inherit"], detached: true };
  const child = spawn(file, args, options);
  // The whole group, also when the first process of it has ended.
  t.after(() => { try { process.kill(-child.pid!, "SIGKILL"); } catch { /* Nobody is left. */ } });
  const exited = once(child, "exit", { signal: AbortSignal.timeout(20_000) });
  let printed = "";
  await new Promise<void>((done, failed) => {
    child.stdout!.on("data", chunk => { printed += chunk; if (printed.includes("up\n")) done(); });
    child.once("exit", () => failed(Error(printed)));
  });
  process.kill(group ? -child.pid! : child.pid!, signal);
  child.stdin!.end("\n");
  const [code] = await exited;
  return { code, by: place.text("stopped") };
}

test("Ctrl+C stops the dashboard, and the program waits for its exit code", async t => {
  const place = made(t);
  place.build();
  writeFileSync(join(place.checkout, "stay"), "");
  assert.deepEqual(await stopped(t, place, process.execPath, [...place.command, "start"], "SIGINT", true), { code: 7, by: "SIGINT" });
  // A signal to this program alone is passed on.
  assert.deepEqual(await stopped(t, place, process.execPath, [...place.command, "start"], "SIGTERM", false), { code: 7, by: "SIGTERM" });
  // The same through the start file, whose shell gets the Ctrl+C too.
  const file = join(place.root, "moved.command");
  writeFileSync(file, startFile({ platform: "darwin", node: place.node, checkout: place.checkout }), { mode: 0o700 });
  assert.deepEqual(await stopped(t, place, file, [], "SIGINT", true), { code: 7, by: "SIGINT" });
});
