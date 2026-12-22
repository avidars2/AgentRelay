import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { operation, type Operation, type Result } from "./protocol.js";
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
  // A paired key belongs to one conversation for this adapter's lifetime.
  // Host metadata can restrict use of the key, never grant a role.
  let owner: string | undefined;
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    const thread = params._meta?.threadId;
    const args = params.arguments ?? {};
    let value: Result;
    if (typeof thread !== "string" || !thread.trim()) {
      value = { error: "thread_required" };
    } else if (owner !== undefined && owner !== thread) {
      value = { error: "thread_mismatch" };
    } else if ("op" in args) {
      value = { error: "invalid" };
    } else {
      // Bind synchronously before the first IPC operation, including status.
      owner ??= thread;
      value = await client.call({ ...args, op: params.name }, extra.signal);
      if (params.name === "status" && !value.error) value = { ...value, threadBound: true };
    }
    return { isError: !!value.error, content: [{ type: "text", text: JSON.stringify(value) }] };
  });
  process.stdin.once("end", () => client.close());
  await server.connect(new StdioServerTransport());
}
