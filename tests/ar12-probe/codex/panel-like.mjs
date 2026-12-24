// The nearest stand-in for the VS Code panel that a program may drive: a
// private "codex app-server" on stdio, one thread, one client that only stays
// subscribed. Uses the documented app-server protocol. The probe server comes
// from ws-codex/.codex/config.toml (panel-config.mjs), not from overrides.
//   node panel-like.mjs [minutes to stay open, default 5]
// It asks the chat to join, prints the chat's events and types nothing else.
// While it stays open, run wake.mjs from another shell.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import { root } from "../common.mjs";

// AR12_DENY_MCP names your own MCP servers to turn off, comma separated.
const off = (process.env.AR12_DENY_MCP ?? "").split(",").filter(Boolean).flatMap(name => ["-c", `mcp_servers.${name}.enabled=false`]);
const codex = process.env.CODEX_BIN ?? join(homedir(), ".vscode/extensions/openai.chatgpt-26.1218.51550-darwin-arm64/bin/macos-aarch64/codex");
const cwd = join(root, "ws-codex");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|AI_AGENT)/.test(key)));
const child = spawn(codex, ["-c", "features.code_mode_host=true", "app-server", "--disable", "apps", "--disable", "plugins",
  "-c", "notify=[]", "-c", `projects={${JSON.stringify(cwd)}={trust_level="trusted"}}`, ...off],
{ cwd, env, stdio: ["pipe", "pipe", "ignore"] });
let next = 0;
const open = new Map();
const send = value => child.stdin.write(JSON.stringify(value) + "\n");
const ask = (method, params) => new Promise((done, fail) => { open.set(++next, { done, fail }); send({ id: next, method, params }); });
const say = text => console.log(new Date().toISOString(), text);
createInterface({ input: child.stdout }).on("line", line => {
  const row = JSON.parse(line);
  if (row.id !== undefined && !row.method) {
    const call = open.get(row.id); open.delete(row.id);
    return row.error ? call?.fail(Error(row.error.message)) : call?.done(row.result);
  }
  if (row.id !== undefined) return send({ id: row.id, error: { code: -32601, message: "Not supported here" } });
  if (["turn/started", "turn/completed", "thread/closed"].includes(row.method)) say(row.method);
  if (row.method === "item/completed" && ["userMessage", "agentMessage", "mcpToolCall"].includes(row.params.item.type)) {
    const { type, text, tool, content } = row.params.item;
    say(`${type} ${tool ?? text ?? content?.map(part => part.text).join(" ")}`);
  }
});
child.once("exit", code => { say(`app-server exit ${code}`); process.exit(0); });
await ask("initialize", { clientInfo: { name: "agentrelay_probe", title: "AgentRelay probe", version: "0.0.1" } });
send({ method: "initialized" });
const { thread } = await ask("thread/start", { cwd, model: process.env.CODEX_MODEL ?? "gpt-6-luna", sandbox: "read-only", approvalPolicy: "never" });
say(`thread ${thread.id}`);
await ask("turn/start", { threadId: thread.id, effort: "low", input: [{ type: "text", text: "Call the join tool of agentrelay-probe with label codex-panel-like, then stop." }] });
setTimeout(() => child.kill(), Number(process.argv[2] ?? 5) * 60000);
