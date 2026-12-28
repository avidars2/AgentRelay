// Sets AgentRelay up on this computer and starts it. It runs before anything is installed or
// built, so it is plain JavaScript with Node's own modules, in a syntax that an older Node
// (18 or later) can load. That Node then hears which one is needed.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { constants, homedir, networkInterfaces } from "node:os";
import { delimiter, dirname, join, posix, win32 } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const usage = `Usage: node agentrelay.mjs setup [--lan [ADDRESS] | --no-lan]
       node agentrelay.mjs start [--lan [ADDRESS]] [--codex PROGRAM]

setup  Installs the packages, builds AgentRelay and writes a file that starts it.
       In a terminal it asks whether this computer should connect with another one
       of yours. --lan says yes and --no-lan says no. Without a terminal it is no.
start  Starts the dashboard. Stop it with Ctrl+C.

  --lan [ADDRESS]  Turn on pairing with other computers, on the private IPv4 address
                   of this computer. Without an address it is looked up.
  --codex PROGRAM  The Codex program that wakes idle Codex chats, as a full path or
                   as a name that is looked up in the PATH.`;

// What the program knows of this computer. The tests give it another one.
const system = {
  platform: process.platform, env: process.env, home: homedir(),
  version: process.version, execPath: process.execPath,
  checkout: dirname(fileURLToPath(import.meta.url)),
  input: process.stdin, output: process.stdout, errors: process.stderr,
  terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  list(folder) { try { return readdirSync(folder); } catch { return []; } },
  versionOf(file) {
    if (!existsSync(file)) return null;
    const { status, stdout } = spawnSync(file, ["--version"], { encoding: "utf8", timeout: 10000, windowsHide: true });
    return status === 0 ? stdout.trim() : null;
  },
  interfaces: networkInterfaces,
  route
};

// ---- Node

const fits = version => /^v24\.19\.\d+$/.test(version || "");

// Where a Node 24.19.x usually is, the newest of each place first.
export function nodePlaces(world) {
  const { platform, env, home, list } = world;
  const newest = (folder, name) => list(folder).map(entry => ({ entry, found: name.exec(entry) })).filter(item => item.found)
    .sort((a, b) => Number(b.found[1]) - Number(a.found[1])).map(item => item.entry);
  if (platform === "win32") {
    const { LOCALAPPDATA: local, APPDATA: roaming, NVM_HOME: named, ProgramFiles: programs } = env;
    const nvm = [named, roaming && win32.join(roaming, "nvm"), local && win32.join(local, "nvm")].filter(Boolean);
    const portable = local ? win32.join(local, "node-portable") : null;
    return [
      ...nvm.flatMap(folder => newest(folder, /^v24\.19\.(\d+)$/).map(entry => win32.join(folder, entry, "node.exe"))),
      ...portable ? newest(portable, /^node-v24\.19\.(\d+)-win-(?:x64|arm64)$/).map(entry => win32.join(portable, entry, "node.exe")) : [],
      ...programs ? [win32.join(programs, "nodejs", "node.exe")] : []
    ];
  }
  const nvm = posix.join(env.NVM_DIR || posix.join(home, ".nvm"), "versions", "node");
  return [
    ...newest(nvm, /^v24\.19\.(\d+)$/).map(entry => posix.join(nvm, entry, "bin", "node")),
    ...["/opt/homebrew", "/usr/local", "/home/linuxbrew/.linuxbrew"].flatMap(prefix =>
      ["node@24", "node"].map(name => `${prefix}/opt/${name}/bin/node`)),
    // The installer of nodejs.org, and the packages of a Linux.
    "/usr/local/bin/node", "/usr/bin/node"
  ];
}

// The program npm itself, which this Node can run without a shell and without npm.cmd.
function npmOf(node) {
  let real = node;
  try { real = realpathSync(node); } catch { /* The path as it is will do. */ }
  return [node, real].map(dirname).flatMap(folder => [
    join(folder, "node_modules"), join(folder, "..", "lib", "node_modules"), join(folder, "..", "libexec", "lib", "node_modules")
  ]).map(modules => join(modules, "npm", "bin", "npm-cli.js")).find(existsSync);
}

// The Node that runs this program when it fits, otherwise the first fitting one of the usual
// places. Everything after this uses the one that was found, whichever Node runs this program.
function findNode(world, needsNpm) {
  const own = fits(world.version) ? [world.execPath] : [];
  for (const node of own.concat(nodePlaces(world))) {
    if (node !== own[0] && !fits(world.versionOf(node))) continue;
    const npm = needsNpm ? npmOf(node) : undefined;
    if (needsNpm && !npm) continue;
    if (node !== own[0]) say(world, `This Node is ${world.version}. AgentRelay goes on with the one at ${node}`);
    return { node, npm };
  }
  const installer = { darwin: "node-v24.19.0.pkg", win32: "node-v24.19.0-x64.msi" }[world.platform];
  complain(world, `AgentRelay needs Node 24.19.x${needsNpm ? " with its npm" : ""}. This one is ${world.version}, and no fitting one was found in the usual places.
Get it from https://nodejs.org/dist/v24.19.0/ and run this again.${installer ? ` The file to take there is ${installer}.` : ""} This program does not install Node.`);
  return null;
}

// ---- A dashboard that runs

// Where a running dashboard listens: first the task service, and last the place that answers
// --link. src/paths.ts and src/dashboard/sessions/ipc.ts say the same, but on a first setup
// they are not built yet. tests/setup-command.test.ts holds that both give the same places,
// on macOS and Linux and on Windows.
export function endpoints({ platform, env, home }) {
  if (platform !== "win32") {
    const folder = posix.join(home, "Library/Application Support/AgentRelay/ar3");
    return [posix.join(folder, "launch", "tasks.sock"), posix.join(folder, "tasks.sock")];
  }
  if (!/^[A-Za-z]:[\\/]/.test(env.LOCALAPPDATA || "")) throw Error("Windows did not name a local folder for the data of programs (LOCALAPPDATA).");
  const folder = win32.join(env.LOCALAPPDATA, "AgentRelay", "ar3");
  return [win32.join(folder, "launch"), folder].map(directory => "\\\\.\\pipe\\agentrelay-" +
    createHash("sha256").update(win32.normalize(directory).toLowerCase()).digest("hex").slice(0, 32));
}

// Connects and closes again. Nothing is sent, so no sign-in link is made. Only "there is
// none" and "nobody listens" count as not running. Silence and any other error count as running.
function answers(address) {
  // The service refuses a longer path, so none can run there.
  if (!address.startsWith("\\\\") && Buffer.byteLength(address) > 103) return Promise.resolve(false);
  return new Promise(done => {
    const socket = connect(address);
    const end = running => { socket.destroy(); done(running); };
    socket.setTimeout(2000, () => end(true));
    socket.once("connect", () => end(true));
    socket.once("error", error => end(error.code !== "ENOENT" && error.code !== "ECONNREFUSED"));
  });
}

async function isRunning(world) {
  for (const address of endpoints(world)) if (await answers(address)) return true;
  return false;
}

// ---- The address for other computers

// What the service accepts, without this computer's own 127.0.0.1.
export const isPrivate = address => /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))(\.(\d|[1-9]\d|1\d\d|2[0-4]\d|25[0-5])){2,3}$/.test(address) &&
  address.split(".").length === 4;

const tunnel = /^(utun|tun|tap|ppp|ipsec|wg|zt|feth|gpd)\d*|vpn|wireguard|tailscale|zerotier|nordlynx|anyconnect|hamachi|\btap\b/i;

// The address from which this computer would reach the internet. Connecting a UDP socket
// sends nothing. 192.0.2.1 is reserved for documentation.
// null when there is no way out. The callback gets that error. Another address is only for a test.
export function route(target = "192.0.2.1") {
  return new Promise(done => {
    const socket = createSocket("udp4");
    const end = address => { socket.close(); done(address); };
    socket.connect(9, target, error => end(error ? null : socket.address().address));
  });
}

// One address and its interface, or the reason why a person has to choose.
export function chooseAddress(interfaces, routed) {
  const found = Object.entries(interfaces).flatMap(([name, entries]) => (entries || [])
    // Node 18 had the family as a number for a while.
    .filter(entry => (entry.family === "IPv4" || entry.family === 4) && !entry.internal && isPrivate(entry.address))
    .map(entry => ({ name, address: entry.address, tunnel: tunnel.test(name) || entry.netmask === "255.255.255.255" })));
  const [first] = found;
  if (!first) return { found, problem: "This computer has no private IPv4 address now." };
  if (found.length > 1) return { found, problem: "This computer has more than one private address." };
  // The way out leads elsewhere: a VPN has taken it over.
  if (first.tunnel || (routed && routed !== first.address)) return { found, problem: "A VPN seems to be on, so the address may be the wrong one." };
  return { found, address: first.address, name: first.name };
}

// What is wrong and the line that puts it right for good, one for each address to choose from.
// After a failed start also the way to start without the other computers.
function explain(world, node, { found, problem }, verb) {
  const setups = found.length ? found.map(({ address, name }) => `  ${address} (${name}):\n    ${lineFor(world, node, "setup", address)}`)
    : [`    ${lineFor(world, node, "setup", "")}`];
  return `${problem}
${found.length ? "The addresses below belong to this computer, not to the other one. Run the line of the one in the network that both computers use" : "Connect it to your network, then run this"}, in ${shellOf(world)}${names[world.platform] ? ". It also writes the start file" : ""}:
${setups.join("\n")}${verb === "start" ? `\nTo start for this computer only:\n    ${lineFor(world, node, "start")}` : ""}`;
}

// wanted: the address that was named, or "" to look it up.
async function lanAddress(world, wanted) {
  const choice = chooseAddress(world.interfaces(), wanted ? null : await world.route());
  if (!wanted) return choice;
  const named = choice.found.find(({ address }) => address === wanted);
  return named ? { found: choice.found, address: named.address, name: named.name }
    : { found: choice.found, problem: `${wanted} is not a private IPv4 address of this computer now.` };
}

// ---- The start file

const marker = "AgentRelay start file. Written by the setup, which replaces it. Changes here are lost.";
const names = { darwin: "Start AgentRelay.command", win32: "Start AgentRelay.cmd" };
const quoted = text => `'${text.replace(/'/g, "'\\''")}'`;
const optionFor = lan => lan === undefined ? "" : lan ? ` --lan ${lan}` : " --lan";

// A line that can be pasted from any folder. PowerShell needs the & to run a quoted path, and
// it also takes the curly single quotes as quotes. A doubled one stands for itself there.
const shellOf = ({ platform }) => platform === "win32" ? "PowerShell" : "a terminal";
export function lineFor({ platform, checkout }, node, verb, lan) {
  const windows = platform === "win32";
  const quote = windows ? text => `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'` : quoted;
  return `${windows ? "& " : ""}${quote(node)} ${quote((windows ? win32 : posix).join(checkout, "agentrelay.mjs"))} ${verb}${optionFor(lan)}`;
}

// lan: undefined for this computer only, "" to look the address up at each start, or the address.
export function startFile({ platform, node, checkout, lan }) {
  const options = optionFor(lan);
  if (platform === "win32") {
    // %% is one % in a batch file. The other characters mean nothing between double quotes
    // when delayed expansion is off, and a path of Windows has no double quote. cmd.exe reads
    // the lines after chcp 65001 as UTF-8. Only the two lines with a path need that. chcp has
    // its full path, because cmd.exe looks for a program in the folder of this file first.
    const set = (name, path) => `set "${name}=${path.replace(/%/g, "%%")}"`;
    return [
      `@rem ${marker}`,
      "@echo off",
      "setlocal EnableExtensions DisableDelayedExpansion",
      '"%SystemRoot%\\System32\\chcp.com" 65001 >nul',
      set("node", node),
      set("checkout", checkout),
      'if not exist "%node%" goto moved',
      'if not exist "%checkout%\\agentrelay.mjs" goto moved',
      `"%node%" "%checkout%\\agentrelay.mjs" start${options}`,
      'set "code=%errorlevel%"',
      'if "%code%"=="0" exit /b 0',
      "goto failed",
      ":moved",
      "echo AgentRelay or its Node is not where it was. In a terminal, in the folder of AgentRelay, run: node agentrelay.mjs setup",
      'set "code=1"',
      ":failed",
      "echo.",
      "echo AgentRelay did not start, or it ended with an error. The reason is above.",
      // One line, because cmd.exe reads the file again after a pause, and the setup may have
      // written another one by then.
      "pause & exit /b %code%",
      ""
    ].join("\r\n");
  }
  // Ctrl+C reaches this shell too. The trap keeps it here until AgentRelay has stopped.
  return `#!/bin/sh
# ${marker}
node=${quoted(node)}
checkout=${quoted(checkout)}
trap : INT
if [ -x "$node" ] && [ -f "$checkout/agentrelay.mjs" ]; then
  "$node" "$checkout/agentrelay.mjs" start${options}
  code=$?
else
  echo "AgentRelay or its Node is not where it was. In a terminal, in the folder of AgentRelay, run: node agentrelay.mjs setup"
  code=1
fi
if [ "$code" -ne 0 ]; then
  echo
  echo "AgentRelay did not start, or it ended with an error. The reason is above."
  echo "Press Enter to close this."
  read -r answer
fi
exit "$code"
`;
}

// True when something with that name is there that this program did not write.
function isForeign(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return false;
  return !stat.isFile() || !readFileSync(file, "utf8").split(/\r?\n/, 2).some(line => line.endsWith(marker));
}

// Never writes over anything: an earlier start file goes first, and "wx" fails when there is one.
function writeStart(file, text) {
  if (isForeign(file)) throw Error(`${file} was not written by this program, so it stays as it is.`);
  rmSync(file, { force: true });
  writeFileSync(file, text, { flag: "wx", mode: 0o700 });
  chmodSync(file, 0o700);
}

// ---- The two verbs

const say = (world, text) => { world.output.write(text + "\n"); };
const complain = (world, text) => { world.errors.write(text + "\n"); };

// The build steps of docs/ar12/guide.md.
const steps = [
  ["Installing the packages of the service", ["ci"]],
  ["Building the service", ["run", "build"]],
  ["Installing the packages of the page", ["--prefix", "dashboard", "ci", "--ignore-scripts"]],
  ["Building the page", ["--prefix", "dashboard", "run", "build"]]
];

const pageOf = world => join(world.checkout, "dashboard", "dist", "index.html");

function runStep(world, { node, npm }, args) {
  // The scripts that npm runs look Node up in the PATH, so this one comes first there.
  const env = { ...world.env };
  const path = Object.keys(env).find(name => name.toUpperCase() === "PATH") || "PATH";
  env[path] = [dirname(node), env[path]].filter(Boolean).join(delimiter);
  return new Promise(done => {
    const child = spawn(node, [npm, ...args], { cwd: world.checkout, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const printed = [];
    child.stdout.on("data", chunk => printed.push(chunk));
    child.stderr.on("data", chunk => printed.push(chunk));
    child.once("error", error => done({ ok: false, printed: error.message }));
    child.once("close", code => done({ ok: code === 0, printed: Buffer.concat(printed).toString("utf8") }));
  });
}

// True or false, or null after Ctrl+C.
function askToConnect(world) {
  return new Promise(done => {
    const lines = createInterface({ input: world.input, output: world.output });
    const end = answer => { done(answer); lines.close(); };
    lines.once("SIGINT", () => end(null));
    // The end of the input is no yes.
    lines.once("close", () => done(false));
    const ask = () => lines.question("Should this computer connect with another computer of yours? AgentRelay can then be reached\n" +
      "in every private network that this computer is in when it runs, also in a cafe. To start\n" +
      "without that, use start without --lan, or run setup --no-lan. [y/N] ", text => {
      const answer = text.trim().toLowerCase();
      if (answer === "y" || answer === "yes") end(true);
      else if (["", "n", "no"].includes(answer)) end(false);
      else ask();
    });
    ask();
  });
}

async function setup(world, options) {
  const found = findNode(world, true);
  if (!found) return 1;
  if (await isRunning(world)) {
    complain(world, "AgentRelay is running on this computer, and a new build could break it. Stop it with Ctrl+C in its terminal, then run this again.");
    return 1;
  }
  const file = names[world.platform] && join(world.checkout, names[world.platform]);
  if (file && isForeign(file)) {
    complain(world, `${file} was not written by this program, so it stays as it is. Move it or give it another name, then run this again.`);
    return 1;
  }
  if (options.lan !== undefined) {
    const choice = await lanAddress(world, options.lan);
    if (choice.problem) { complain(world, `Nothing was built. ${explain(world, found.node, choice, "setup")}`); return 1; }
  }

  // Without this file start refuses, so a new service never runs with an old page after a step that failed.
  rmSync(pageOf(world), { force: true });

  for (const [index, [title, args]] of steps.entries()) {
    say(world, `${index + 1} of ${steps.length}  ${title} ...`);
    const began = Date.now();
    const { ok, printed } = await runStep(world, found, args);
    if (!ok) {
      complain(world, `${printed.trimEnd()}\n\nThis step failed: npm ${args.join(" ")}\nThe reason is above. The steps after it were not run.\nAgentRelay does not start before a setup has gone through.`);
      return 1;
    }
    say(world, `        done after ${Math.round((Date.now() - began) / 1000)} s`);
  }

  let { lan } = options;
  if (lan === undefined && !options.noLan && world.terminal) {
    const answer = await askToConnect(world);
    if (answer === null) { complain(world, "\nStopped. AgentRelay is built, and no start file was written. Run this again."); return 130; }
    if (answer) {
      lan = "";
      // A start file that cannot start is no help, so there is none until this is settled.
      const choice = await lanAddress(world, lan);
      if (choice.problem) { complain(world, `\nAgentRelay is built, and one step is left. No start file was written now.\n${explain(world, found.node, choice, "setup")}`); return 1; }
    }
  }

  say(world, `\nAgentRelay is ready, ${lan === undefined ? "for this computer only" : "and pairing with other computers is on when it runs"}.`);
  if (file) {
    writeStart(file, startFile({ platform: world.platform, node: found.node, checkout: world.checkout, lan }));
    say(world, `To start it, now and later, double-click "${names[world.platform]}" in the folder of AgentRelay. Move it to the desktop if you want to find it easily. It is here:\n  ${file}`);
  } else {
    say(world, `Start it with this line:\n  ${lineFor(world, found.node, "start", lan)}`);
  }
  say(world, 'Then open the sign-in link that it shows, and add your chats in the dashboard under Agents, "Add an agent".');
  return 0;
}

async function start(world, options) {
  const found = findNode(world, false);
  if (!found) return 1;
  const dashboard = join(world.checkout, "dist", "src", "dashboard.js");
  if (![dashboard, pageOf(world), join(world.checkout, "node_modules")].every(existsSync)) {
    complain(world, `AgentRelay is not built, or its last setup did not go through. Run this first, in ${shellOf(world)}:\n    ${lineFor(world, found.node, "setup")}`);
    return 1;
  }
  const args = [dashboard];
  if (options.lan !== undefined) {
    const choice = await lanAddress(world, options.lan);
    if (choice.problem) { complain(world, explain(world, found.node, choice, "start")); return 1; }
    say(world, `Pairing with other computers is on, at ${choice.address} (${choice.name}).`);
    args.push("--lan", choice.address);
  }
  if (options.codex !== undefined) args.push("--codex", options.codex);

  // The dashboard gets the terminal itself. The sign-in link never passes through here.
  const child = spawn(found.node, args, { cwd: world.checkout, env: world.env, stdio: "inherit" });
  // Ctrl+C reaches the dashboard from the terminal. This program only waits until it has
  // stopped. A signal that was sent to this program alone is passed on, and the dashboard
  // takes a second one as the first. On Windows passing on would kill it, so there it is not done.
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const pass = signal => { if (world.platform !== "win32") child.kill(signal); };
  for (const signal of signals) process.on(signal, pass);
  try {
    return await new Promise((done, failed) => {
      child.once("error", failed);
      child.once("exit", (code, signal) => done(code === null ? 128 + (constants.signals[signal] || 0) : code));
    });
  } finally {
    for (const signal of signals) process.off(signal, pass);
  }
}

function read(verb, rest) {
  const options = {};
  while (rest.length) {
    const name = rest.shift();
    if (name === "--lan" && options.lan === undefined && !options.noLan) {
      options.lan = rest.length && !rest[0].startsWith("-") ? rest.shift() : "";
      if (options.lan && !isPrivate(options.lan)) return null;
    } else if (name === "--no-lan" && verb === "setup" && options.lan === undefined) options.noLan = true;
    else if (name === "--codex" && verb === "start" && options.codex === undefined && rest.length) options.codex = rest.shift();
    else return null;
  }
  return options;
}

export async function run(args, changes = {}) {
  const world = { ...system, ...changes };
  const [verb, ...rest] = args;
  if (args.includes("--help")) { say(world, usage); return 0; }
  const options = verb === "setup" || verb === "start" ? read(verb, rest) : null;
  if (!options) { complain(world, usage); return 1; }
  try {
    return await (verb === "setup" ? setup : start)(world, options);
  } catch (error) {
    complain(world, error instanceof Error ? error.message : "It could not go on.");
    return 1;
  }
}

function isProgram() {
  try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; }
}
if (isProgram()) process.exitCode = await run(process.argv.slice(2));
