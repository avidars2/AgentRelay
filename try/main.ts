// The command for a first try of remote access on this computer alone. It is no part of the
// AgentRelay program and uses nothing of your workspace. See start.ts.
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { platformCredentialStore } from "../src/dashboard/devices/index.js";
import { practiceFolder, removePractice } from "./practice.js";
import { startTry, type Try } from "./start.js";

const usage = `Usage: node dist/try/main.js [remove] [--folder PATH]

Starts a practice workspace with made-up agents and tasks, and the relay beside
it, on this computer only. Your own AgentRelay workspace is not used.

  remove         Removes the practice folder and its entries in the credential
                 store of this computer. It lists them and asks first.
  --folder PATH  The practice folder. It must be new, empty or from an earlier
                 try. Without this it is
                 ${practiceFolder()}`;
const assets = fileURLToPath(new URL("../../dashboard/dist", import.meta.url));

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}
function readOptions() {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { folder: { type: "string" }, help: { type: "boolean", default: false } } });
    return positionals.length > 1 || positionals.some(word => word !== "remove") ? null : { ...values, remove: positionals.length === 1 };
  } catch { return null; }
}
process.umask(0o077);
const options = readOptions();
if (!options || options.folder === "") refuse(usage);
if (options.help) {
  console.log(usage);
  process.exit(0);
}
// The sign-in link must reach the operator's terminal, never a pipe or a file.
if (!process.stdout.isTTY) refuse("Run this in a terminal. The sign-in link is shown only there.");

// Under a name of its own, so nothing of a try lies among the entries of the real one, and what is
// left of it can be told apart.
const folder = options.folder ?? practiceFolder(), credentials = platformCredentialStore({ label: "practice" });
if (options.remove) {
  const answers = createInterface({ input: process.stdin });
  const sure = async () => {
    console.log("Type yes to remove it. Anything else keeps it.");
    // Without a word the terminal is gone.
    for await (const text of answers) return text.trim().toLowerCase() === "yes";
    return false;
  };
  const done = await removePractice(folder, { credentials, sure, say: text => console.log(text) }).catch(error => refuse(error instanceof Error ? error.message : "It could not be removed."));
  if (done) console.log("A passkey for “localhost” is not touched. Remove it where you saved it.");
  process.exit(done ? 0 : 1);
}

const ending = new AbortController();
const starting = startTry({
  folder, assets, credentials, ending: ending.signal, say: text => console.log(text),
  // Only the name. The page says the rest.
  log: ({ event }) => { if (["broken", "repeatedKey", "badAddress", "notStarted", "roomRefused"].includes(event)) console.log(`Remote access: ${event}`); }
});
const input = createInterface({ input: process.stdin });
let stopping = false;
// Whatever hangs, the command ends.
const lastMs = 20_000;
async function stop() {
  if (stopping) return;
  stopping = true;
  input.close();
  process.stdin.destroy();
  console.log("Stopping.");
  const timer = setTimeout(() => refuse("Something did not stop in time. The command has ended without it."), lastMs);
  ending.abort();
  // A start that was given up has ended what it had started.
  const it = await starting.catch(() => null);
  try { await it?.stop(); } catch { refuse("Something did not stop as it should."); }
  clearTimeout(timer);
  console.log("Stopped. Nothing of the try is running.");
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => { void stop(); });
input.on("line", async text => {
  const word = text.trim().toLowerCase();
  const it = await starting.catch(() => null);
  if (stopping || !word || !it) return;
  try { await obey(it, word); } catch { console.log("That did not work. Try it again, or stop with Ctrl+C."); }
});
async function obey(it: Try, word: string) {
  if (word === "relay off") { await it.relayOff(); console.log("The practice relay is off."); }
  else if (word === "relay on") {
    const how = await it.relayOn();
    if (how !== "failed") console.log(how === "on" ? "The practice relay is on." : "The practice relay is not running. It starts once remote access was turned on.");
  }
  else if (word === "link") console.log(`Open this link once:\n  ${it.launch()}`);
  else if (word === "remove") console.log("Stop this with Ctrl+C first. Then start the same command with the word remove.");
  else console.log("I know: relay off, relay on, link. Stop with Ctrl+C.");
}
const it = await starting.catch(error => {
  if (!stopping) refuse(error instanceof Error ? error.message : "The try could not start.");
  return null;
});
if (it && !stopping) console.log(`Practice workspace in ${it.folder}

This computer's own page. Open this link once:
  ${it.launch()}

In its settings for remote access, use
  Address of the page:   ${it.page}
  Address of the relay:  ${it.relayAddress}
The second browser opens ${it.page} once remote access is on.

Type "relay off" or "relay on" to pull the connection and give it back, and "link"
for a new sign-in link. Stop with Ctrl+C.`);
