import { mkdtempSync, rmSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assemble } from "./dashboard/assembly.js";
import { platformCredentialStore } from "./dashboard/devices/index.js";
import { createHost, defaults } from "./dashboard/host/index.js";
import { createPlaceholderProviders } from "./dashboard/host/placeholders.js";
import { linkRequests, requestLink } from "./dashboard/host/relaunch.js";
import { runsFrom, startLine } from "./dashboard/program.js";
import { badName, codexNamed } from "./dashboard/wake/programs.js";
import { discover } from "./lan-discovery.js";
import { taskDirectory } from "./task-socket.js";

// The live launch of the operator dashboard. Explicit: nothing else starts
// it and it opens no browser. It never reads stdin. Stop it with a signal.
const command = startLine() + (process.platform === "win32" ? "" : " --");
const usage = `Usage: ${command} [--port NUMBER] [--lan ADDRESS] [--codex PROGRAM]
       ${command} --link
       ${command} --demo [--port NUMBER]

Starts the AgentRelay service of this computer and its dashboard. The page is
served on this computer only.

  --port NUMBER  Use this port instead of a free one. A page that another program
                 served on the same port before can leave a service worker in the
                 browser, and that could read the sign-in link. Use a port that
                 only AgentRelay uses, or leave this out.
  --lan ADDRESS  Turn on pairing with other machines, on this private IPv4 address
                 of this computer. Uses the credential store of this computer.
                 Without it you can still remove trust and forget machines.
  --codex PROGRAM  The Codex program that wakes idle Codex chats, as a full
                 path, or as a name that is looked up in the PATH. Without it "codex" is looked up in the PATH, then
                 in the Codex extension of VS Code. The page shows which one is
                 used. Each wake-up uses the Codex sign-in of this computer.
  --link         Ask the dashboard that already runs for a new sign-in link. It is
                 printed in the terminal where the dashboard was started, never
                 here. An earlier link that was not used stops working. Browsers
                 that are signed in stay signed in.
  --demo         Start with placeholder data only. No real workspace is used.`;
const assets = fileURLToPath(new URL("../../dashboard/dist", import.meta.url));

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}
const messageOf = (error: unknown) => error instanceof Error ? error.message : "The dashboard could not start.";

function readOptions() {
  try {
    const { values } = parseArgs({ options: {
      demo: { type: "boolean", default: false }, link: { type: "boolean", default: false },
      help: { type: "boolean", default: false }, port: { type: "string" }, lan: { type: "string" }, codex: { type: "string" }
    } });
    const { demo, link, port, lan, codex } = values;
    // Another path would be looked up from the home folder, where it runs.
    if (codex !== undefined && !isAbsolute(codex) && !/^[^/\\]+$/.test(codex)) return null;
    if ((demo && (link || lan !== undefined || codex !== undefined)) ||
      (link && (port !== undefined || lan !== undefined || codex !== undefined))) return null;
    return { ...values, port: Number(port ?? 0) };
  } catch { return null; }
}

function thisMachine() {
  const names: Partial<Record<NodeJS.Platform, "macOS" | "Windows" | "Linux">> =
    { darwin: "macOS", win32: "Windows", linux: "Linux" };
  const name = hostname().replace(/\.local$/, "").replace(/\p{C}/gu, "").slice(0, 64);
  return { name: name || "This computer", platform: names[process.platform] ?? null };
}

// Placeholders keep nothing, so the demo locks a directory of its own.
async function startDemo(port: number) {
  const stateDirectory = mkdtempSync(join(tmpdir(), "agentrelay-demo-"));
  const remove = () => rmSync(stateDirectory, { recursive: true, force: true });
  try {
    const host = await createHost({ ...createPlaceholderProviders(Date.now), clock: Date.now, port, stateDirectory, assets });
    return { launch: host.launch, stop: () => host.stop().finally(remove) };
  } catch (error) {
    remove();
    throw error;
  }
}

const show = (link: string) =>
  console.log(`Open this link once, within ${defaults.launchMs / 60_000} minutes:\n  ${link}`);

// The store of the platform is not even looked for before the operator removes trust
// in a machine or forgets one.
const unpairing = { delete: (name: string) => platformCredentialStore().delete(name) };
const startLive = (port: number, lan: string | undefined, codex?: string) => assemble({
  stateDirectory: taskDirectory, name: "AgentRelay", machine: thisMachine(), assets, port, codex: codexNamed(codex), runsFrom: runsFrom(),
  ...(lan === undefined ? { unpairing } : { pairing: { address: lan, credentials: platformCredentialStore(), discover } }),
  showLink(link) {
    console.log("A new sign-in link was asked for with --link. The last unused one no longer works.");
    show(link);
  }
}).then(app => {
  const noEnd = app.sessions.noEnd();
  if (!noEnd.available) console.error(noEnd.reason);
  return app;
});

process.umask(0o077);
const options = readOptions();
if (!options) refuse(usage);
if (options.help) {
  console.log(usage);
  process.exit(0);
}
const wrong = options.codex === undefined ? null : badName(options.codex);
if (wrong) refuse(wrong);
if (options.link) {
  const shown = await requestLink(taskDirectory).catch(error => refuse(messageOf(error)));
  if (!shown) refuse(`A new link was printed less than ${linkRequests.everyMs / 1000} seconds ago. Use that one, or try again soon.`);
  console.log("A new link was printed in the terminal where the dashboard is running");
  process.exit(0);
}
// The sign-in link must reach the operator's terminal, never a pipe or a file.
if (!process.stdout.isTTY) refuse("Run this in a terminal. The sign-in link is shown only there.");

const starting = options.demo ? startDemo(options.port) : startLive(options.port, options.lan, options.codex);
// npm passes on a Ctrl+C that the terminal already delivered. A repeated
// signal must not end the process before everything has stopped. One that
// comes during the start waits for it.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    starting.then(service => service.stop()).catch(error => refuse(messageOf(error)));
  });
}
const service = await starting.catch(error => refuse(messageOf(error)));
if (!stopping) {
  if (options.demo) console.log("AgentRelay dashboard with placeholder data. No real workspace is connected.");
  show(service.launch());
  console.log("Stop with Ctrl+C.");
}
