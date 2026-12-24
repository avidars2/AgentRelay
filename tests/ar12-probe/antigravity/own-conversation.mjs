// Headless route for a conversation that a program of ours owns. Not an
// existing chat. One agy process stays open and each stdin line runs a turn.
//   node own-conversation.mjs     two turns: join, then the fixed notice
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import { root } from "../common.mjs";

const folder = join(root, "ws-agy");
const model = process.env.AGY_MODEL ?? "gemini-4-neon-low";
if (model.startsWith("-")) throw Error("AGY_MODEL must be a model name");
const child = spawn(process.env.AGY_BIN ?? join(homedir(), ".gemini/bin/agy"), ["--no-server", "--disable-slash-commands",
  "--model", model, "--mode", "plan", "--settings", join(folder, "session-settings.json"),
  "--input-format", "stream-json", "--output-format", "stream-json"], { cwd: folder, stdio: ["pipe", "pipe", "ignore"] });
const turns = ["Tools may be called in plan mode without a plan. Call join of agentrelay-probe with label agy-headless and stop.",
  "AgentRelay: a message waits. Call the inbox tool of agentrelay-probe."];
const say = () => child.stdin.write(JSON.stringify({ event: "user", message: { content: turns.shift() } }) + "\n");
createInterface({ input: child.stdout }).on("line", line => {
  const row = JSON.parse(line);
  if (row.event === "init") console.log("init", row.init?.model, row.init?.permission_mode);
  if (row.event !== "result") return;
  console.log(new Date().toISOString(), JSON.stringify({ status: row.result.status, response: row.result.response, usage: row.result.usage }));
  turns.length ? setTimeout(say, 5000) : child.stdin.end();
});
setTimeout(() => child.kill(), 120000).unref();
say();
