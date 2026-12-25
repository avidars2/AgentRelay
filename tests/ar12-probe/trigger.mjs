// AR12.1 probe: say that "a message waits" for one chat, or show what the chats did.
//   node trigger.mjs list         the chats that joined and still run
//   node trigger.mjs <id> <n>     create trigger/<id> holding the number n
//   node trigger.mjs last <n>     the same, for the chat that joined last
//   node trigger.mjs result       each trigger and the inbox call that read it
import { appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isId, joinedChats, readLines, root, setTrigger } from "./common.mjs";

const dir = resolve(process.env.AR12_PROBE_DIR || join(root, "probe"));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const chats = () => joinedChats(dir).filter(chat => alive(chat.pid));
const plain = text => String(text ?? "-").replace(/\p{C}/gu, "?");

const [first, second] = process.argv.slice(2);
if (first === "list") {
  for (const chat of chats()) console.log(chat.id, chat.joined, plain(chat.env.CLAUDE_CODE_ENTRYPOINT), plain(chat.label), plain(chat.cwd));
} else if (first === "result") {
  const calls = readLines(join(dir, "calls.jsonl")).filter(line => line.event === "call" && line.tool === "inbox" && line.messages > 0);
  const triggers = readLines(join(dir, "triggers.jsonl"));
  triggers.forEach(({ t, id, n }, at) => {
    // A new trigger replaces an unread one, so a call after it answers the new one.
    // Older logs have no trigger number.
    const next = triggers.slice(at + 1).find(line => line.id === id)?.t;
    const call = calls.find(line => line.id === id && line.t > t && (!next || line.t < next) && (line.trigger === undefined || line.trigger === n));
    console.log(id, "trigger", n, t, call ? `inbox after ${((Date.parse(call.t) - Date.parse(t)) / 1000).toFixed(1)} s` : "NO inbox call read this message");
  });
} else {
  const id = first === "last" ? chats().at(-1)?.id : first;
  if (!isId(id) || !/^[0-9]{1,6}$/.test(second ?? "")) {
    console.error("usage: node trigger.mjs list | result | <id> <n> | last <n>");
    process.exit(1);
  }
  const t = new Date().toISOString();
  setTrigger(dir, id, second);
  appendFileSync(join(dir, "triggers.jsonl"), JSON.stringify({ t, id, n: second }) + "\n");
  console.log(`${t} trigger ${second} set for ${id}`);
}
