// Optional check against a local Codex app-server binary. No turn/start,
// inherited credentials, real workspace, or live AgentRelay service.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { temporaryHome } from "./temp-home.js";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

async function fixture() {
  const marker = randomUUID();
  const server = new Server({ name: "ar1-probe", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
    { name: "probe", inputSchema: { type: "object", properties: {} } }
  ] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({
    content: [{ type: "text", text: JSON.stringify({ marker, thread: params._meta?.threadId }) }]
  }));
  await server.connect(new StdioServerTransport());
}

async function probe(binary: string) {
  const home = temporaryHome();
  const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
    cwd: home, env: { HOME: home, CODEX_HOME: home, PATH: "/usr/bin:/bin" },
    stdio: ["pipe", "pipe", "ignore"]
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
  let next = 0;
  async function rpc(method: string, params: object): Promise<unknown> {
    const id = ++next;
    child.stdin.write(JSON.stringify({ method, params, id }) + "\n");
    for (;;) {
      const line = await lines.next();
      if (line.done) throw Error("App server exited at " + method);
      const msg = JSON.parse(line.value);
      if (msg.id !== id) continue;
      if (msg.error) throw Error("App server rejected " + method);
      return msg.result;
    }
  }
  try {
    await once(child, "spawn");
    await rpc("initialize", { clientInfo: { name: "ar1-probe", version: "1" }, capabilities: { experimentalApi: true } });
    child.stdin.write('{"method":"initialized"}\n');
    const start = async () => {
      const reply = await rpc("thread/start", {
        cwd: home, ephemeral: true, sandbox: "read-only",
        config: { mcp_servers: { ar1_probe: {
          command: process.execPath, args: [fileURLToPath(import.meta.url), "--fixture"]
        } } }
      });
      return z.object({ thread: z.object({ id: z.string().min(1) }) }).parse(reply).thread.id;
    };
    const call = async (threadId: string) => {
      const reply = await rpc("mcpServer/tool/call", { threadId, server: "ar1_probe", tool: "probe", arguments: {} });
      const data = z.object({ content: z.array(z.object({ text: z.string() })) }).parse(reply);
      const { marker, thread } = z.object({ marker: z.uuid(), thread: z.unknown() })
        .parse(JSON.parse(data.content[0]!.text));
      return { marker, matches: thread === threadId };
    };
    const a = await start();
    const b = await start();
    const first = await call(a), second = await call(b);
    const again = await call(a), last = await call(b);
    const result = {
      distinctThreads: a !== b, distinctProcesses: first.marker !== second.marker,
      stable: first.marker === again.marker && second.marker === last.marker,
      metaMatches: [first, second, again, last].every(r => r.matches)
    };
    console.log(JSON.stringify(result));
    if (!Object.values(result).every(Boolean)) process.exitCode = 1;
  } finally {
    child.stdin.end();
    if (child.pid && child.exitCode === null && !child.signalCode) await once(child, "exit");
    clearTimeout(timer);
    rmSync(home, { recursive: true, force: true });
  }
}

const binary = process.argv[2];
if (binary === "--fixture") await fixture();
else if (binary && isAbsolute(binary)) await probe(binary);
else throw Error("Supply the absolute path to an installed Codex binary");
