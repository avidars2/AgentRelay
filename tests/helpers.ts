import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { temporaryHome } from "./temp-home.js";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import type { Result } from "../src/protocol.js";
import type { Duplex } from "node:stream";
import assert from "node:assert/strict";

export function disposable(t: Pick<TestContext, "after">) {
  const dir = temporaryHome();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The installed packages. The check before a push runs the tests in a copy
// below the checkout, which has no folder of its own for them.
export function installedPackages() {
  for (let at = resolve("."); ; at = dirname(at)) {
    const found = join(at, "node_modules");
    if (existsSync(join(found, "zod"))) return found;
    if (dirname(at) === at) throw new Error("The installed packages were not found.");
  }
}

// The first arguments of node for a program that could reach the credential store of this
// computer: no-store.ts runs in it before anything else.
export function noStore(query = "") {
  return ["--import", new URL("./no-store.js" + query, import.meta.url).href];
}

// Limit cleanup to the child this test spawned. An unresponsive service
// must not keep the runner alive after a failed assertion or timeout.
export function cleanupChild(t: TestContext, child: ChildProcess) {
  t.after(async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit", { signal: AbortSignal.timeout(1500) });
    const force = setTimeout(() => child.kill("SIGKILL"), 500);
    try {
      child.kill("SIGTERM");
      await exited;
    } finally {
      clearTimeout(force);
    }
  });
}

export async function adapter(t: TestContext, home?: string) {
  const child = spawn(process.execPath, [home ? "dist/src/mcp.js" : "dist/tests/fixture.js"], {
    env: { HOME: home ?? "/nonexistent" },
    stdio: ["pipe", "pipe", "inherit", "pipe", "pipe"]
  });
  cleanupChild(t, child);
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
  const threadId = randomUUID();
  return {
    socket: (index = 3) => child.stdio[index] as Duplex,
    kill: () => child.kill(),
    async call(name: string, args: object = {}, meta: object = { threadId }): Promise<Result> {
      const reply = await rpc("tools/call", { name, arguments: args, _meta: meta });
      return JSON.parse(reply.content[0].text);
    }
  };
}
