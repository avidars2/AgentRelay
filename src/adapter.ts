import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { operation, type Operation } from "./protocol.js";
import type { Client } from "./client.js";

const descriptions: Record<Operation["op"], string> = {
  status: "Register and check this adapter's fingerprint, pairing and scoped counters.",
  submit: "Game only. Request the Unreal HEAD with a fresh lowercase UUID v4. Reuse that ID only for retries.",
  inbox: "Get the oldest outstanding delivery or inspect a specific exchange by request ID.",
  wait: "Wait up to 45000 ms for an inbox delivery, optionally by request ID.",
  ack: "Acknowledge a request (Unreal) or its result (game). Always use the request ID.",
  claim: "Unreal only. Read Git once only on execute=true after acknowledging. Never retry an uncertain effect.",
  reply: "Unreal claimant only. Return the observed full lowercase Git object ID.",
  disconnect: "Close this adapter's relay connection and pause. Next call reconnects with the same key."
};

export async function serveMcp(client: Client) {
  const server = new Server({ name: "agentrelay", version: "0.1.0" }, { capabilities: { tools: {} } });
  const tools: Tool[] = operation.options.map(schema => {
    const name = schema.shape.op.value;
    const inputSchema = z.toJSONSchema((schema as z.ZodObject).omit({ op: true })) as Tool["inputSchema"];
    return { name, description: descriptions[name], inputSchema };
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    const args = params.arguments ?? {};
    const value = "op" in args ? { error: "invalid" } :
      await client.call({ ...args, op: params.name }, extra.signal);
    return { isError: !!value.error, content: [{ type: "text", text: JSON.stringify(value) }] };
  });
  process.stdin.once("end", () => client.close());
  await server.connect(new StdioServerTransport());
}
