import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { Chat, type ChatOptions } from "./chat.js";
import { binding } from "./host.js";
import { Problem } from "./problem.js";
import { invalid, tools } from "./tools.js";

export type ConnectorOptions = ChatOptions & { env?: Record<string, string | undefined>; workingFolder?: string };

// Characters that show nothing or turn the direction of the text can hide words
// from the user that a model still reads. Written as an escape they are the same
// JSON and can be seen.
const hidden = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;
const visible = (json: string) => json.replace(hidden, found =>
  found.split("").map(unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")).join(""));

// The MCP server of one chat. The client starts one process for each.
export async function serveConnector(transport: Transport, options: ConnectorOptions) {
  const chat = new Chat(options);
  const bind = binding(options.env, options.workingFolder);
  // Only join says that a person wants another conversation here. Any other tool
  // could come from a helper of the same conversation, with an id of its own.
  function owner({ name, _meta }: { name: string; _meta?: Record<string, unknown> }) {
    try {
      return bind({ meta: _meta, client: server.getClientVersion() });
    } catch (error) {
      if (name !== "join" || !(error instanceof Problem) || error.code !== "conversation_mismatch") throw error;
      chat.moveOn();
      throw new Problem(error.code, "The AgentRelay connector of this window belongs to an earlier conversation, and it cannot change over. That one " +
        "does not listen any more. Only a restart of the client lets this conversation join. Tell the user, and do not call join again before that.");
    }
  }
  const server = new Server({ name: "agentrelay", version: "0.1.0" }, { capabilities: { tools: {} } });
  const listed: Tool[] = Object.entries(tools).map(([name, { description, input, readOnly }]) => ({
    name, description, inputSchema: z.toJSONSchema(input, { io: "input" }) as Tool["inputSchema"], annotations: { readOnlyHint: readOnly }
  }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    let value: Record<string, unknown> | string;
    try {
      // Before anything else, so that no second conversation gets any answer.
      const who = owner(params);
      const tool = Object.hasOwn(tools, params.name) ? tools[params.name]! : undefined;
      if (!tool) throw new Problem("invalid", "There is no such tool.");
      const args = tool.input.safeParse(params.arguments ?? {});
      if (!args.success) throw invalid(args.error);
      value = await tool.run(args.data as never, { chat, who, signal });
    } catch (error) {
      // The words of an unexpected error could hold anything.
      value = error instanceof Problem ? { error: error.code, reason: error.reason }
        : { error: "failed", reason: "The connector met an unexpected problem." };
    }
    return { isError: typeof value === "object" && !!value.error,
      content: [{ type: "text", text: typeof value === "string" ? value : visible(JSON.stringify(value)) }] };
  });
  server.onclose = () => chat.close();
  await server.connect(transport);
  return { close: () => server.close() };
}
