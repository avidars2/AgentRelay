// A second MCP server for Antigravity only. Its one tool, listen, returns when
// a message waits for the chat. The client runs it as a background task
// (tools.listen.background = "always"), so the turn ends, no model works while
// it waits, and the client itself wakes the chat with the result. The result is
// the fixed notice and never the message. The chat then calls inbox.
// The chat is found by the conversation id that the client puts in _meta, so
// the model passes nothing and cannot listen for another chat.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.AR12_PROBE_DIR;
if (!dir) throw Error("Set AR12_PROBE_DIR");
const notice = "AgentRelay: a message waits. Call the inbox tool of agentrelay-probe.";
const longest = 12 * 60 * 60 * 1000;
const key = "antigravity.google/conversation_id";
const find = conversation => conversation && readdirSync(join(dir, "chats"))
  .map(name => JSON.parse(readFileSync(join(dir, "chats", name), "utf8")))
  .filter(chat => chat.joined && chat.meta?.[key] === conversation)
  .sort((a, b) => b.joined.localeCompare(a.joined))[0]?.id;
const log = (id, entry) => appendFileSync(join(dir, "calls.jsonl"), JSON.stringify({ t: new Date().toISOString(), id, event: "listen", ...entry }) + "\n");
const server = new Server({ name: "agentrelay-listen", version: "0.0.1" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: "listen",
  description: "Listen for messages in the background, after join. Takes no arguments. Returns only when a message waits.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false } }] }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const chat = params.name === "listen" ? find(params._meta?.[key]) : undefined;
  if (!chat) return { isError: true, content: [{ type: "text", text: "Call join of agentrelay-probe first" }] };
  const start = Date.now();
  log(chat, { state: "waiting" });
  while (!existsSync(join(dir, "trigger", chat)) && !signal.aborted && Date.now() - start < longest) await new Promise(done => setTimeout(done, 250));
  const waits = existsSync(join(dir, "trigger", chat));
  log(chat, { state: signal.aborted ? "aborted" : "returned", waits, seconds: (Date.now() - start) / 1000 });
  return { content: [{ type: "text", text: waits ? notice : "Nothing waits. Do nothing." }] };
});
process.stdin.once("end", () => process.exit(0));
await server.connect(new StdioServerTransport());
