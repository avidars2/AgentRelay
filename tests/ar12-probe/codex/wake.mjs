// Wakes one Codex chat that joined the probe, and times its own inbox call.
//   node wake.mjs <chat id>               a message waits, then codex queue
//   node wake.mjs <chat id> --empty       codex queue, but nothing waits
//   node wake.mjs <chat id> --timeout 90  seconds to watch (default 60)
//   node wake.mjs <chat id> -- <options>  options for codex queue (--remote ...)
// The thread id comes only from the join call of that chat, recorded in
// chats/<id>.json. No other thread can be named. Never uses --resume.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { root } from "../common.mjs";

const notice = "AgentRelay: a message waits. Call the inbox tool of agentrelay-probe.";
const args = process.argv.slice(2);
const split = args.indexOf("--");
const extra = split < 0 ? [] : args.splice(split).slice(1);
const id = args[0];
if (!/^[0-9a-f]{6}$/.test(id ?? "")) throw Error("Give the chat id from chats/<id>.json");
if (extra.includes("--resume")) throw Error("--resume is not used here");
const dir = process.env.AR12_PROBE_DIR ?? join(root, "probe-codex");
const codex = process.env.CODEX_BIN ?? join(homedir(), ".vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex");
const limit = args.includes("--timeout") ? Number(args[args.indexOf("--timeout") + 1]) : 60;
const chat = JSON.parse(readFileSync(join(dir, "chats", id + ".json"), "utf8"));
const thread = chat.meta?.threadId;
if (!chat.joined || !/^[0-9a-f-]{36}$/.test(thread ?? "")) throw Error("This chat did not join, or its client gave no thread id");
process.kill(chat.pid, 0); // throws when the chat's server has ended

const calls = () => readFileSync(join(dir, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line))
  .filter(row => row.id === id && row.event === "call" && row.tool === "inbox");
const before = calls().length;
if (!args.includes("--empty")) writeFileSync(join(dir, "trigger", id), String(Date.now() % 1000000));
const start = Date.now();
const said = execFileSync(codex, ["queue", "--thread", thread, "--message", notice, ...extra], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
console.log(said.trim());
while (calls().length === before && Date.now() - start < limit * 1000) await new Promise(done => setTimeout(done, 200));
const call = calls()[before];
console.log(JSON.stringify({ t: new Date(start).toISOString(), chat: id, thread, woken: !!call,
  seconds: call ? (Date.parse(call.t) - start) / 1000 : null, messages: call?.messages ?? null,
  turnTrigger: call?.meta?.["x-codex-turn-metadata"]?.turn_trigger ?? null,
  stillWaiting: existsSync(join(dir, "trigger", id)) }));
process.exitCode = call ? 0 : 1;
