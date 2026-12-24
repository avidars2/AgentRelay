// Lets a message wait for one Antigravity chat that joined and listens, and
// times the chat's own inbox call. It sends nothing to the client: the client
// wakes the chat when its background listen call returns.
//   node wake.mjs <chat id> [seconds to watch, default 60]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../common.mjs";

const id = process.argv[2];
if (!/^[0-9a-f]{6}$/.test(id ?? "")) throw Error("Give the chat id from chats/<id>.json");
const dir = process.env.AR12_PROBE_DIR ?? join(root, "probe-agy");
const limit = Number(process.argv[3] ?? 60) * 1000;
const chat = JSON.parse(readFileSync(join(dir, "chats", id + ".json"), "utf8"));
if (!chat.joined) throw Error("This chat did not join");
process.kill(chat.pid, 0); // throws when the chat's server has ended
const rows = () => readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(row => row.id === id);
const calls = () => rows().filter(row => row.tool === "inbox");
const before = calls().length;
const listening = rows().filter(row => row.event === "listen").at(-1)?.state === "waiting";
const start = Date.now();
writeFileSync(join(dir, "trigger", id), String(start % 1000000));
while (calls().length === before && Date.now() - start < limit) await new Promise(done => setTimeout(done, 200));
const call = calls()[before];
console.log(JSON.stringify({ t: new Date(start).toISOString(), chat: id, conversation: chat.meta?.["antigravity.google/conversation_id"],
  listening, woken: !!call, seconds: call ? (Date.parse(call.t) - start) / 1000 : null, messages: call?.messages ?? null,
  stillWaiting: existsSync(join(dir, "trigger", id)) }));
process.exitCode = call ? 0 : 1;
