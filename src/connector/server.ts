import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { Chat, type ChatOptions } from "./chat.js";
import { binding } from "./host.js";
import { Problem } from "./problem.js";
import { invalid, tools } from "./tools.js";

export type ConnectorOptions = ChatOptions & { env?: Record<string, string | undefined>; workingFolder?: string };

// The MCP server of one chat. The client starts one process for each.
export async function serveConnector(transport: Transport, options: ConnectorOptions) {
  const chat = new Chat(options);
  const bind = binding(options.env, options.workingFolder);
  const server = new Server({ name: "agentrelay", version: "0.1.0" }, { capabilities: { tools: {} } });
  const listed: Tool[] = Object.entries(tools).map(([name, { description, input, readOnly }]) => ({
    name, description, inputSchema: z.toJSONSchema(input, { io: "input" }) as Tool["inputSchema"], annotations: { readOnlyHint: readOnly }
  }));
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    let value: Record<string, unknown> | string;
    try {
      // Before anything else, so that no second conversation gets any answer.
      const about = bind({ meta: params._meta, client: server.getClientVersion() });
      const tool = Object.hasOwn(tools, params.name) ? tools[params.name]! : undefined;
      if (!tool) throw new Problem("invalid", "There is no such tool.");
      const args = tool.input.safeParse(params.arguments ?? {});
      if (!args.success) throw invalid(args.error);
      value = await tool.run(args.data as never, { chat, about, signal });
    } catch (error) {
      // The words of an unexpected error could hold anything.
      value = error instanceof Problem ? { error: error.code, reason: error.reason }
        : { error: "failed", reason: "The connector met an unexpected problem." };
    }
    return { isError: typeof value === "object" && !!value.error,
      content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] };
  });
  server.onclose = () => chat.close();
  await server.connect(transport);
  return { close: () => server.close() };
}
