// AR12.1 probe: say that "a message waits" for one chat, or show what the chats did.
//   node trigger.mjs list         the chats that joined and still run
//   node trigger.mjs <id> <n>     create trigger/<id> holding the number n
//   node trigger.mjs last <n>     the same, for the chat that joined last
//   node trigger.mjs result       each trigger and the inbox call that followed
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dir = resolve(process.env.AR12_PROBE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "../../ignored/ar12/probe"));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const chats = () => readdirSync(join(dir, "chats")).filter(name => name.endsWith(".json"))
  .map(name => JSON.parse(readFileSync(join(dir, "chats", name), "utf8")))
  .filter(chat => chat.joined && alive(chat.pid)).sort((a, b) => a.joined.localeCompare(b.joined));
const lines = name => existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];

const [first, second] = process.argv.slice(2);
if (first === "list") {
  for (const chat of chats()) console.log(chat.id, chat.joined, chat.env.CLAUDE_CODE_ENTRYPOINT ?? "-", chat.label ?? "-", chat.cwd);
} else if (first === "result") {
  const calls = lines("calls.jsonl").filter(line => line.event === "call" && line.tool === "inbox");
  for (const { t, id, n } of lines("triggers.jsonl")) {
    const call = calls.find(line => line.id === id && line.t > t && line.messages > 0);
    console.log(id, "trigger", n, t, call ? `inbox after ${((Date.parse(call.t) - Date.parse(t)) / 1000).toFixed(1)} s` : "NO inbox call with a message");
  }
} else {
  const id = first === "last" ? chats().at(-1)?.id : first;
  if (!/^[0-9a-f]{6}$/.test(id ?? "") || !/^[0-9]{1,6}$/.test(second ?? "")) {
    console.error("usage: node trigger.mjs list | result | <id> <n> | last <n>");
    process.exit(1);
  }
  mkdirSync(join(dir, "trigger"), { recursive: true, mode: 0o700 });
  const t = new Date().toISOString();
  const draft = join(dir, `.trigger-${id}`);
  writeFileSync(draft, second);
  renameSync(draft, join(dir, "trigger", id));
  appendFileSync(join(dir, "triggers.jsonl"), JSON.stringify({ t, id, n: second }) + "\n");
  console.log(`${t} trigger ${second} set for ${id}`);
}
