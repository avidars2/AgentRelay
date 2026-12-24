// Wakes one Codex chat that joined the probe, and times its own inbox call.
//   node wake.mjs <chat id>               a message waits, then codex queue
//     --empty                             codex queue, but nothing waits
//     --timeout 90                        seconds to watch (default 60)
//     --remote unix:///path/of/socket     our own app server (server.sh)
// Every other option is refused. The thread id comes only from the join call of
// that chat, recorded in chats/<id>.json, so no other thread can be named.
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { count, isId, joinedChats, notice, ownEnv, readLines, root, setTrigger, stop } from "../common.mjs";

const [id, ...args] = process.argv.slice(2);
if (!isId(id)) stop("Give the chat id from chats/<id>.json first");
let empty = false, limit = 60, remote = [];
while (args.length) {
  const name = args.shift();
  if (name === "--empty") empty = true;
  else if (name === "--timeout") limit = count(args.shift() ?? "", 60);
  else if (name === "--remote" && /^unix:\/\/\/[A-Za-z0-9._\/+-]+$/.test(args[0] ?? "")) remote = ["--remote", args.shift()];
  else stop(`Refused option: ${name}\nusage: node wake.mjs <chat id> [--empty] [--timeout <seconds>] [--remote unix:///<socket>]`);
}
const dir = process.env.AR12_PROBE_DIR || join(root, "probe-codex");
const codex = process.env.CODEX_BIN || join(homedir(), ".vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex");
const chat = joinedChats(dir).find(entry => entry.id === id);
const thread = chat?.meta?.threadId;
if (!/^[0-9a-f-]{36}$/.test(thread ?? "")) stop("This chat did not join, or its client gave no thread id");
process.kill(chat.pid, 0); // throws when the chat's server has ended
const trigger = join(dir, "trigger", id);
// Its notice may still be in the queue. A second one would cost a turn of its own.
if (existsSync(trigger)) stop("Refused. A message already waits for this chat. Let the chat read its inbox first.");

const calls = () => readLines(join(dir, "calls.jsonl")).filter(row => row.id === id && row.event === "call" && row.tool === "inbox");
const before = calls().length;
if (!empty) setTrigger(dir, id, Date.now() % 1000000);
const start = Date.now();
try {
  console.log(execFileSync(codex, ["queue", "--thread", thread, "--message", notice, ...remote], { encoding: "utf8", env: ownEnv(), stdio: ["ignore", "pipe", "inherit"] }).trim());
} catch (error) {
  if (!empty) rmSync(trigger, { force: true });
  stop(`codex queue failed, so no message waits now: ${error.code ?? "exit " + error.status}`);
}
const answer = () => calls().slice(before).find(row => empty || row.messages > 0);
while (!answer() && Date.now() - start < limit * 1000) await new Promise(done => setTimeout(done, 200));
const call = answer();
// Typed text has another trigger ("user" in the terminal, "composer" in the panel).
const turnTrigger = call?.meta?.["x-codex-turn-metadata"]?.turn_trigger ?? null;
const woken = turnTrigger === "queue";
console.log(JSON.stringify({ t: new Date(start).toISOString(), chat: id, thread, woken,
  seconds: call ? (Date.parse(call.t) - start) / 1000 : null, messages: call?.messages ?? null, turnTrigger,
  stillWaiting: existsSync(trigger) }));
process.exitCode = woken ? 0 : 1;
