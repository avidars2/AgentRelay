import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import type { Result } from "../src/protocol.js";
import type { Duplex } from "node:stream";
import assert from "node:assert/strict";

export function disposable(t: TestContext) {
  const dir = mkdtempSync("/private/tmp/ar1-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export async function adapter(t: TestContext, home?: string) {
  const child = spawn(process.execPath, [home ? "dist/src/mcp.js" : "dist/tests/fixture.js"], {
    env: { HOME: home ?? "/nonexistent" },
    stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"]
  });
  t.after(() => { child.kill(); });
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method: string, params: object) {
    child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const result = JSON.parse((await lines.next()).value!);
    assert.equal(result.id, id);
    assert.equal(result.error, undefined);
    return result.result;
  }
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {},
    clientInfo: { name: "fixture", version: "1" } });
  child.stdin!.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const tools = (await rpc("tools/list", {})).tools;
  assert.deepEqual(tools.map((tool: {name: string}) => tool.name).sort(),
    ["ack", "claim", "disconnect", "inbox", "reply", "status", "submit", "wait"]);
  return {
    socket: (index = 3) => child.stdio[index] as Duplex,
    kill: () => child.kill(),
    async call(name: string, args: object = {}): Promise<Result> {
      const reply = await rpc("tools/call", { name, arguments: args });
      return JSON.parse(reply.content[0].text);
    }
  };
}
