// The command for a try of remote access, on this computer alone or through a relay somewhere else. It is
// no part of the AgentRelay program and uses nothing of your workspace. See start.ts.
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { platformCredentialStore } from "../src/dashboard/devices/index.js";
import type { JoinEvent } from "../src/dashboard/remote/index.js";
import { practiceFolder, removePractice } from "./practice.js";
import { startTry, startWithoutRelay, type Try, type TryWithoutRelay } from "./start.js";

const usage = `Usage: node dist/try/main.js [own-relay | remove] [--folder PATH]

Starts a practice workspace with made-up agents and tasks, and the relay beside
it, on this computer only. Your own AgentRelay workspace is not used.

  own-relay      Starts no relay. The practice workspace is reached through a
                 relay that you run somewhere else. You type its address and
                 that of the page in the settings for remote access. There
                 localhost and numbers such as 127.0.0.1 are refused.
  remove         Removes the practice folder and its entries in the credential
                 store of this computer, whichever way it was used. It lists
                 them and asks first.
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
    const [word] = positionals;
    return positionals.length > 1 || !["own-relay", "remove", undefined].includes(word) ? null : { ...values, ownRelay: word === "own-relay", remove: word === "remove" };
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
if (!process.stdout.isTTY) refuse(options.remove ? "Run this in a terminal. It asks there before it removes anything." : "Run this in a terminal. The sign-in link is shown only there.");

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
  process.exit(done ? 0 : 1);
}

const ending = new AbortController();
const common = {
  folder, assets, credentials, ending: ending.signal,
  // Only the name. The page says the rest.
  log: ({ event }: JoinEvent) => {
    if (event === "badAddress") console.log(`The stored addresses cannot be used in this mode, so remote access stays closed.
Choose "Change addresses" in the settings for remote access. Or stop this with Ctrl+C
and start the same command with the word remove, to begin again.`);
    else if (["broken", "repeatedKey", "notStarted", "roomRefused"].includes(event)) console.log(`Remote access: ${event}`);
  }
};
const starting: Promise<Try | TryWithoutRelay> = options.ownRelay ? startWithoutRelay(common) : startTry({ ...common, say: text => console.log(text) });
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
async function obey(it: Try | TryWithoutRelay, word: string) {
  if (!("relayOn" in it)) {
    if (word === "relay off" || word === "relay on") return console.log("The relay is not a part of this program. Stop and start it where it runs. To end access here, use the settings for remote access.");
  }
  else if (word === "relay off") { await it.relayOff(); return console.log("The practice relay is off."); }
  else if (word === "relay on") {
    const how = await it.relayOn();
    if (how !== "failed") console.log(how === "on" ? "The practice relay is on." : "The practice relay is not running. It starts once remote access was turned on.");
    return;
  }
  if (word === "link") console.log(`Open this link once:\n  ${it.launch()}`);
  else if (word === "remove") console.log("Stop this with Ctrl+C first. Then start the same command with the word remove.");
  else console.log(`I know: ${"relayOn" in it ? "relay off, relay on, " : ""}link. Stop with Ctrl+C.`);
}
const it = await starting.catch(error => {
  if (!stopping) refuse(error instanceof Error ? error.message : "The try could not start.");
  return null;
});
if (it && !stopping) {
  console.log(`Practice workspace in ${it.folder}

This computer's own page. Open this link once:
  ${it.launch()}
`);
  if ("relayOn" in it) console.log(`In its settings for remote access, use
  Address of the page:   ${it.page}
  Address of the relay:  ${it.relayAddress}
The second browser opens ${it.page} once remote access is on.

Type "relay off" or "relay on" to pull the connection and give it back, and "link"
for a new sign-in link. Stop with Ctrl+C.`);
  else console.log(`No relay runs here. In its settings for remote access, type the addresses of the page
and the relay that you run somewhere else. They start with https:// and wss://.
Neither localhost nor a number such as 127.0.0.1 is taken. Your phone needs a name
that leads to what you run there.

Type "link" for a new sign-in link. Stop with Ctrl+C.`);
}
