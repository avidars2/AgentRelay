// A second MCP server for Antigravity only. Its one tool, listen, returns when
// a message waits for the chat. The client runs it as a background task
// (tools.listen.background = "always"), so the turn ends, no model works while
// it waits, and the client itself wakes the chat with the result. The result is
// the fixed notice and never the message. The chat then calls inbox. There is no
// time limit here: an end without a message would cost a turn for nothing.
// The chat is found by the conversation id that the client puts in _meta, so
// the model passes nothing and cannot listen for another chat.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { joinedChats, notice } from "../common.mjs";

const dir = process.env.AR12_PROBE_DIR;
if (!dir) throw Error("Set AR12_PROBE_DIR");
const key = "antigravity.google/conversation_id";
const find = conversation => conversation && joinedChats(dir).filter(chat => chat.meta?.[key] === conversation).at(-1)?.id;
const log = (id, entry) => appendFileSync(join(dir, "calls.jsonl"), JSON.stringify({ t: new Date().toISOString(), id, event: "listen", ...entry }) + "\n");
const open = new Set(); // calls that still listen
const server = new Server({ name: "agentrelay-listen", version: "0.0.1" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: "listen",
  description: "Listen for messages in the background, after join. Takes no arguments. Returns only when a message waits.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false } }] }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const conversation = params._meta?.[key];
  let chat = params.name === "listen" ? find(conversation) : undefined;
  if (!chat) return { isError: true, content: [{ type: "text", text: "Call join of agentrelay-probe first" }] };
  const start = Date.now();
  log(chat, { state: "waiting" });
  const mine = { end: () => log(chat, { state: "ended" }) };
  open.add(mine);
  for (let n = 1; !existsSync(join(dir, "trigger", chat)) && !signal.aborted; n++) {
    await new Promise(done => setTimeout(done, 250));
    // The same conversation can join again from a new probe server, with a new id.
    const now = n % 4 ? chat : find(conversation) ?? chat;
    if (now !== chat) log(chat = now, { state: "waiting" });
  }
  open.delete(mine);
  const waits = existsSync(join(dir, "trigger", chat));
  log(chat, { state: signal.aborted ? "aborted" : "returned", waits, seconds: (Date.now() - start) / 1000 });
  return { content: [{ type: "text", text: waits ? notice : "Listening was stopped. No message waits." }] };
});
process.stdin.once("end", () => { for (const call of open) call.end(); process.exit(0); });
await server.connect(new StdioServerTransport());
