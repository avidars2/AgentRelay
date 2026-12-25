// Lets a message wait for one Antigravity chat that joined and listens, and
// times the chat's own inbox call. It sends nothing to the client: the client
// wakes the chat when its background listen call returns.
//   node wake.mjs <chat id> [seconds to watch, default 60]
// Do not type in the chat while it runs. The log cannot tell a typed look at
// the inbox from a wake.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { count, isId, joinedChats, readLines, root, setTrigger, stop } from "../common.mjs";

const id = process.argv[2];
if (!isId(id)) stop("Give the chat id from chats/<id>.json");
const limit = count(process.argv[3], 60) * 1000;
const dir = process.env.AR12_PROBE_DIR || join(root, "probe-agy");
const chat = joinedChats(dir).find(entry => entry.id === id);
if (!chat) stop("This chat did not join");
process.kill(chat.pid, 0); // throws when the chat's server has ended
const rows = () => readLines(join(dir, "calls.jsonl")).filter(row => row.id === id);
const calls = () => rows().filter(row => row.tool === "inbox");
const before = calls().length;
const listening = rows().filter(row => row.event === "listen").at(-1)?.state === "waiting";
const start = Date.now();
setTrigger(dir, id, start % 1000000);
const answer = () => calls().slice(before).find(row => row.messages > 0);
while (!answer() && Date.now() - start < limit) await new Promise(done => setTimeout(done, 200));
const call = answer();
const woken = listening && !!call; // a chat that did not listen was not woken by this
console.log(JSON.stringify({ t: new Date(start).toISOString(), chat: id, conversation: chat.meta?.["antigravity.google/conversation_id"],
  listening, woken, seconds: call ? (Date.parse(call.t) - start) / 1000 : null, messages: call?.messages ?? null,
  stillWaiting: existsSync(join(dir, "trigger", id)) }));
process.exitCode = woken ? 0 : 1;
